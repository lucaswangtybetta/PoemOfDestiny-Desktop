import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildSandboxedSrcDoc, type SandboxWorldbookEntry } from '../src/ui/sandbox-shim.js';

const viewerUrl = 'https://assets.example/dist/char_info_viewer_runtime/index.js?v=1';
const sheet = {
  uid: 'wb-1', name: '小林', comment: '小林', keys: ['小林'], enabled: true,
  content: '---\n姓名: 小林\n种族: 人类\n职业: 医师\n等级: 2\n技能:\n  - 标签: [智力][自身]',
};

async function makeFrame(entries: SandboxWorldbookEntry[] = [sheet]) {
  const doc = buildSandboxedSrcDoc('', {
    widgetId: 'book', charName: 'Test', userName: 'User', statData: {},
    worldbooks: [{ name: 'current', entries }], chatWorldbookName: 'current', charWorldbookName: 'main',
    worldbookNames: ['main', 'global', 'current', 'other-save'], globalWorldbookNames: ['global'],
  });
  const messages: Array<Record<string, unknown>> = [];
  const events = new EventTarget();
  const parent = {
    postMessage(msg: Record<string, unknown>) {
      messages.push(msg);
      if (msg.type !== 'tavern:helperControl') return;
      const { name } = msg.payload as { name?: string | null };
      const data = {
        type: 'tavern:helperControlResult', widgetId: 'book', requestId: msg.requestId,
        ok: true, data: { chatWorldbookName: name === undefined ? 'default' : name },
      };
      events.dispatchEvent(Object.assign(new Event('message'), { data, source: parent }));
    },
  };
  const frame = vm.createContext({
    parent, document: Object.assign(new EventTarget(), { readyState: 'loading', body: null }),
    addEventListener: events.addEventListener.bind(events),
    console, setTimeout, clearTimeout, URL, Headers, Request, Response,
  });
  frame.window = frame;
  const script = doc.slice(doc.indexOf('<script>') + '<script>'.length, doc.indexOf('</script>'));
  vm.runInContext(script, frame);
  // Register a module owner without fetching code. The VM has no import callback.
  await frame.__tavernImportModule(viewerUrl, 'viewer').catch(() => {});
  const viewer = (code: string) => vm.runInContext(code, frame, { filename: viewerUrl });
  return { frame, viewer, messages, writes: () => messages.filter(m => m.type === 'tavern:worldbookReplace') };
}

describe('character library worldbooks', () => {
  it('keeps unrelated books out of the current library without limiting the general book selector', async () => {
    const { frame, viewer } = await makeFrame();
    expect(viewer("getCharWorldbookNames('current')")).toEqual({ primary: 'main', additional: [] });
    expect(viewer("getChatWorldbookName('current')")).toBe('current');
    expect(viewer('getGlobalWorldbookNames()')).toEqual(['global']);
    expect(frame.getWorldbookNames()).toContain('other-save');
    expect(frame.getCharWorldbookNames().additional).toContain('other-save');
  });

  it('indexes imported sheets only for the viewer and preserves authored tags and ordinary lore', async () => {
    const tagged = { ...sheet, uid: 2, name: '[DLC][角色]小林' };
    const entries = [
      sheet, tagged, { ...sheet, uid: 3, name: '队伍索引' },
      { ...sheet, uid: 4, content: '---\n姓名: 小林\n备注: 出席' },
      { ...sheet, uid: 5, content: '---\n姓名: 小林\n---\n等级: 3' },
      { ...sheet, uid: 6, content: '---\r\n姓名： "小林"\r\n生命层级: 一', enabled: false },
      { ...sheet, uid: 7, content: '---\n姓名: 小林\n种族: 人类\n身份: 旅客' },
    ];
    const { frame, viewer, writes } = await makeFrame(entries);
    const visible = await viewer("getWorldbook('current')");
    expect(visible[0]).toEqual({ ...sheet, name: '[DLC][角色]小林（人类，医师）' });
    expect(visible.slice(1, 5)).toEqual(entries.slice(1, 5));
    expect(visible[5]).toMatchObject({ name: '[DLC][角色]小林', enabled: false });
    expect(visible[6].name).toBe('[DLC][角色]小林（人类，旅客）');
    expect(await frame.getWorldbook('current')).toEqual(entries);
    expect(writes()).toHaveLength(0);
  });

  it('keeps the original UID, title, keys and content on toggles and direct round trips', async () => {
    const { frame, viewer, writes } = await makeFrame();
    const result = await viewer("updateWorldbookWith('current', async rows => rows.map(r => ({...r, enabled: false})))");
    expect(result[0]).toMatchObject({ name: '[DLC][角色]小林（人类，医师）', enabled: false });
    expect(writes()[0].entries).toMatchObject([{ ...sheet, enabled: false }]);
    frame.returned = result;
    await viewer("replaceWorldbook('current', returned)");
    expect(writes()).toHaveLength(1);
    expect(await frame.getWorldbook('current')).toMatchObject([{ ...sheet, enabled: false }]);
  });

  it('retains an imported role when the profile editor prepends visual settings', async () => {
    const { frame, viewer, writes } = await makeFrame();
    for (const version of ['v1', 'v2']) {
      const content = '<%# char-info-ejs-builder:start:' + version + ' %>\n<%_ settings _%>\n' +
        '<%# char-info-ejs-builder:end:' + version + ' %>\n' + sheet.content;
      frame.content = content;
      const updated = await viewer("updateWorldbookWith('current', rows => rows.map(r => ({...r, content})))");
      expect(updated[0].name).toBe('[DLC][角色]小林（人类，医师）');
      expect(await viewer("getWorldbook('current')")).toEqual(updated);
      expect(writes().at(-1)?.entries).toMatchObject([{ ...sheet, content }]);
    }
  });

  it('shows new imports on the next read without changing the import receipt or existing entries', async () => {
    const { frame, viewer, writes } = await makeFrame([]);
    frame.input = sheet;
    const receipt = await viewer("createWorldbookEntries('current', [input])");
    expect(receipt.new_entries).toMatchObject([sheet]);
    expect(writes()[0].entries).toMatchObject([sheet]);
    expect((await viewer("getWorldbook('current')"))[0].name).toMatch(/^\[DLC\]\[角色\]/);
    expect(await frame.getWorldbook('current')).toMatchObject([sheet]);
  });

  it('uses current as the chat selector and keeps explicit legacy book names working', async () => {
    const { frame, messages } = await makeFrame();
    expect(await frame.getOrCreateChatWorldbook('current', ' 新聊天 ')).toBe('新聊天');
    expect(await frame.getOrCreateChatWorldbook('current')).toBe('default');
    expect(await frame.getOrCreateChatWorldbook('旧调用')).toBe('旧调用');
    expect(await frame.rebindChatWorldbook('current', '已存在')).toBe('已存在');
    expect(await frame.rebindChatWorldbook('current', null)).toBeNull();
    expect(await frame.rebindChatWorldbook('current')).toBe('current');
    expect(messages.filter(m => m.type === 'tavern:helperControl').map(m => m.payload))
      .toEqual(['新聊天', undefined, '旧调用', '已存在', null, 'current'].map(name => ({ name })));
  });
});
