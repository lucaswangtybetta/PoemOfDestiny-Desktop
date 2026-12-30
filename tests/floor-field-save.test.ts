import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { routeAppToolCalls } from './helpers/mcp-client.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoryLogStore } from '../src/core/story-log.js';
import { TavernStorage } from '../src/core/storage.js';

describe('editing one saved section of a floor', () => {
  const tmp = fs.realpathSync(os.tmpdir());
  const dataDir = fs.mkdtempSync(path.join(tmp, 'tavern-section-test-'));
  const client = new Client({ name: 'offline-floor-test', version: '1' });
  let plugin: typeof import('../src/agy/mcp-server.js');
  let cardId: string;
  let fixture = 0;

  async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result.content).slice(0, 200)).toBeFalsy();
    return result.structuredContent as Record<string, any>;
  }

  beforeAll(async () => {
    vi.stubEnv('TAVERN_DATA_DIR', dataDir);
    plugin = await import('../src/agy/mcp-server.js');
    const [host, app] = InMemoryTransport.createLinkedPair();
    await Promise.all([plugin.server.connect(host), client.connect(app)]);
    routeAppToolCalls(client);
  });

  beforeEach(async () => {
    fixture++;
    const imported = await call('story_app_import_card', {
      filename: 'floor' + fixture + '.json',
      setActive: true,
      jsonText: JSON.stringify({ name: 'Folio fixture ' + fixture, first_mes: 'Opening' }),
    });
    cardId = imported.config.activeCardId;
    await call('story_commit_turn', {
      narrative: '桥头。<update>_.set("银币",35);_.set("背包",[]);</update>',
    });
    await call('story_commit_turn', { narrative });
  });
  afterAll(async () => {
    await client.close();
    await plugin?.server.close();
    vi.unstubAllEnvs();
    if (path.dirname(fs.realpathSync(dataDir)) === tmp) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const notes =
    '<recorder_thinking>地图上标出一座桥。示例 <summary>摘录</summary> 和 <tp>旧</tp></recorder_thinking>';
  const place = '<tp>周一 07:30 @ 灰鸥桥 | 晴</tp>';
  const update =
    '<UpdateVariable>\n<Analysis>钟响</Analysis>\n<JSONPatch>[\n' +
    '{"op":"replace","path":"/世界/时间","value":"周一 08:00"},\n' +
    '{"op":"replace","path":"/世界/地点","value":"北门"},\n' +
    '{"op":"add","path":"/背包/-","value":"钥匙"}\n]</JSONPatch>\n_.add("银币", -3);\n</UpdateVariable>';
  const summary = '<summary>\n找到白鸥。\n</summary>';
  const narrative = [notes, place, '<gametxt>08:00 经过桥头。</gametxt>', update, summary].join('\n');
  const read = () => new StoryLogStore(dataDir).readTurns(cardId, true);
  const boot = () => call('story_app_bootstrap', {});
  const name = 'story_app_edit_floor_field';
  const request = (floor: any, revision: string, kind: string, original: string, raw: string) => ({
    turnId: floor.turnId,
    kind,
    ordinal: 0,
    original,
    raw,
    expected: { cardId, chatSlot: 'default', index: floor.index, revision },
  });
  const change = async (turn: any, kind: string, original: string, raw: string) =>
    call(name, request(turn, (await boot()).storyRevision, kind, original, raw));

  it('writes the intended field to disk, prompts, snapshots and live state exactly once', async () => {
    const old = read().at(-1)!;
    const floor = old;
    const newer = update.replace('08:00', '08:45');
    const result = await change(floor, 'status', update, newer);
    expect(result.statData).toMatchObject({ 世界: { 时间: '周一 08:45' }, 银币: 32, 背包: ['钥匙'] });
    expect(read().at(-1)).toMatchObject({
      narrative: old.narrative,
      displayNarrative: narrative.replace(update, newer),
      statData: { 世界: { 时间: '周一 08:45' }, 银币: 32, 背包: ['钥匙'] },
    });
    expect(read().at(-1)?.mvuCommands?.[0].full_match).toContain('08:45');
    expect(
      (await call('story_app_get_turn_stat_data', { cardId, chatSlot: 'default', turnId: floor.turnId }))
        .statData.世界.时间,
    ).toBe('周一 08:45');
    const newMemo = summary.replace('找到白鸥。', '还没开门。');
    await change(floor, 'memory', summary, newMemo);
    await change(floor, 'reasoning', notes, notes.replace('一座桥', '一座石桥'));
    await change(floor, 'scene', place, place.replace('07:30', '07:15'));
    const fromDisk = read().at(-1)!;
    for (const text of [fromDisk.narrative, fromDisk.displayNarrative]) {
      expect(text).toContain(newMemo);
      expect(text).toContain('一座石桥');
      expect(text).toContain('<summary>摘录</summary>');
      expect(text).toContain('07:15');
      expect(text).toContain('08:00 经过桥头。');
    }
    expect(fromDisk.memorySummary).toBe('还没开门。');
    expect(fromDisk.statData?.世界).toMatchObject({ 时间: '周一 08:45' });
    expect((await boot()).storyTurns.at(-1)).toMatchObject({
      memorySummary: '还没开门。',
      displayNarrative: fromDisk.displayNarrative,
    });
  });

  it('persists a new contact between other patches and edits it without duplicating an append', async () => {
    const entry = { present: false, level: 2, bag: { map: { count: 1 } } };
    const ops = [
      { op: 'replace', path: '/clock', value: '08:15' },
      { op: 'insert', path: '/contacts/Guide', value: entry },
      { op: 'insert', path: '/背包/-', value: '地图' },
      { op: 'replace', path: '/news', value: 'A ship arrived.' },
    ];
    const raw = '<UpdateVariable><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    await call('story_commit_turn', { narrative: 'At the dock.' + raw });
    const floor = read().at(-1)!;
    const expected = { clock: '08:15', contacts: { Guide: entry }, 背包: ['钥匙', '地图'], news: ops[3].value };
    expect(floor.statData).toMatchObject(expected);
    expect((await boot()).statData).toMatchObject(expected);
    expect(floor.mvuCommands?.map((c) => JSON.parse(c.full_match))).toEqual(ops);
    const edit = raw.replace('"level":2', '"level":3');
    const result = await change(floor, 'status', raw, edit);
    const revised = { ...expected, contacts: { Guide: { ...entry, level: 3 } } };
    expect(result.statData).toMatchObject(revised);
    expect(read().at(-1)?.statData).toMatchObject(revised);
    expect(read().at(-2)?.statData).not.toHaveProperty('contacts');
  });

  it('edits just gametxt, retains the command log and summary, and refreshes stored context', async () => {
    const old = read().at(-1)!;
    const before = new TavernStorage(dataDir).getSession('default');
    const from = '08:00 经过桥头。';
    const text = '08:00 经过河岸。\n\n<guide>往这边走。</guide>';
    const result = await change(old, 'body', from, text);
    expect(result.saved).toBe(true);
    expect(read().at(-1)).toEqual({
      ...old,
      narrative: old.narrative.replace(from, text),
      displayNarrative: old.displayNarrative!.replace(from, text),
    });
    expect(result.editedFloor.displayNarrative).toBe(read().at(-1)?.displayNarrative);
    const after = new TavernStorage(dataDir).getSession('default');
    expect(after.statData).toEqual(before.statData);
    expect(after.storyContextEpoch).toBe((before.storyContextEpoch ?? 0) + 1);
    expect((await boot()).storyTurns.at(-1)?.narrative).toContain(text);
  });

  it('targets an old floor without rolling back newer state, including plain summary fields', async () => {
    const target = read().at(-1)!;
    const oldBlock = update;
    await call('story_commit_turn', {
      narrative:
        '集市。<update>_.set("世界.时间", "周一 09:00");</update><memory_summary>市场</memory_summary>',
    });
    const latest = read().at(-1)!;
    const out = await change(target, 'status', oldBlock, oldBlock.replace('08:00', '08:55'));
    expect(out.statData.世界.时间).toBe('周一 09:00');
    expect(read().at(-2)?.statData?.世界).toMatchObject({ 时间: '周一 08:55' });
    expect(read().at(-1)).toEqual(latest);
    await change(latest, 'memory', '市场', '市集北门。');
    expect(read().at(-1)).toEqual({ ...latest, memorySummary: '市集北门。' });
  });

  it('refuses mismatched sections, malformed data, old revisions and stale slots without partial changes', async () => {
    const prior = read(),
      t = prior.at(-1)!;
    const src = update;
    const base = await boot();
    const edit = request(t, base.storyRevision, 'status', src, src.replace('08:00', '10:00'));
    for (const patch of [
      { raw: src.replace('08:00"', '08:00') },
      { raw: src.replace('replace', 'repalce') },
      { raw: src + '<summary>追加</summary>' },
      { raw: src.replace('/世界/时间', '/世界/_只读') },
      { raw: src.replace('_.add("银币", -3);', '_.add("银币", );') },
      { kind: 'reasoning' },
      { ordinal: 1 },
      { original: src + ' ' },
      { turnId: '别的候选' },
      { expected: { ...edit.expected, revision: '过期' } },
      { expected: { ...edit.expected, chatSlot: '另一个档' } },
    ]) {
      const result = await client.callTool({ name, arguments: { ...edit, ...patch } });
      expect(result.isError, JSON.stringify(patch).slice(0, 80)).toBe(true);
    }
    expect(read()).toEqual(prior);
    const current = await boot();
    expect(current.storyRevision).toBe(base.storyRevision);
    expect(current.statData).toEqual(base.statData);
  });

  it('keeps the floor and current state together on a failed session write', async () => {
    const prior = read();
    const state = await boot();
    const edit = request(
      prior.at(-1),
      state.storyRevision,
      'status',
      update,
      update.replace('08:00', '08:39'),
    );
    const spy = vi.spyOn(TavernStorage.prototype, 'saveSession').mockImplementationOnce(() => {
      throw new Error('模拟保存失败');
    });
    try {
      const failed = await client.callTool({ name, arguments: edit });
      expect(failed.isError).toBe(true);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(read()).toEqual(prior);
    expect((await boot()).statData).toEqual(state.statData);
  });

  it('blocks an older editor when the same source is still present but another field changed', async () => {
    const floor = read().at(-1)!;
    const old = request(floor, (await boot()).storyRevision, 'memory', summary, '覆盖之前的存档');
    await change(floor, 'status', update, update.replace('08:00', '08:32'));
    const result = await client.callTool({ name, arguments: old });
    expect(result.isError).toBe(true);
    expect(read().at(-1)?.memorySummary).toBe('找到白鸥。');
    expect((await boot()).statData.世界.时间).toBe('周一 08:32');
  });
});
