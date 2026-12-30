// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artPrompt, defaultBuilderInstruction, defaultInstruction, type FloorArtDetail } from '../src/core/floor-art.js';
import { StoryLogStore } from '../src/core/story-log.js';
import { TavernStorage } from '../src/core/storage.js';
import { createAppActionRegistry } from '../src/agy/mcp/registry.js';
import { registerIllustrationActions } from '../src/agy/mcp/illustration.js';
import { artConfig, settingsSchema, writeJson } from '../src/agy/illustration/settings.js';
import { illustrationSource, modelEndpoint, parsePlans, builderMessages, plannerMessages, buildDesigns, planIllustrations } from '../src/agy/illustration/planner.js';
import { parseDesigns, resolveWardrobe } from '../src/agy/illustration/wardrobe.js';
import { locatePlan, anchorEnd } from '../src/core/art-placement.js';
import { illustrationParts } from '../src/ui/illustration/placement.js';
import { artError, withComfyDefaults } from '../src/ui/illustration/client.js';
import type { ChatArtStatus, Wardrobe } from '../src/core/art-wardrobe.js';
import type { ImageLibrary, PortraitRoster } from '../src/core/art-gallery.js';
import { appearanceTemplate } from '../src/core/hero-appearance.js';
import * as renderer from '../src/agy/illustration/paint.js';
import { FloorArtStore } from '../src/agy/illustration/store.js';

const passage = [
  '<recorder_thinking>private <gametxt>private</gametxt><tp>旧</tp></recorder_thinking>',
  '<recorder_body><tp>清晨 @ 码头 | 晴</tp><gametxt>海风吹过。',
  '<lilith name="米娅" mood="乐">看，白帆！</lilith><thoughts>private</thoughts>',
  '<!-- private --><script>private</script></gametxt></recorder_body>',
  '<recorder_after_format><gametxt>private</gametxt></recorder_after_format>',
  '<UpdateVariable><JSONPatch>private</JSONPatch></UpdateVariable><summary>private</summary>',
].join('\n');
const xml = '<think>private</think><images><image><font>海港</font>image###harbor, sunrise###</image>' +
  '<image><font>白帆</font>image###white sails, wind###</image></images>';
const scope = { cardId: 'demo', chatSlot: 'default' };
const archive = '<角色设计>\n<人物>\n中文名称：米娅\n英文名称：Mia\n角色特征：auburn hair\n五官外貌：amber eyes\n五官外貌背面：braid\n上半身SFW：shoulders\n下半身SFW：long legs\n</人物>\n' +
  '<服装>\n中文名称：斗篷\n英文名称：Cloak\n归属人：米娅\n上半身：blue cloak\n上半身背面：hood\n下半身：boots\n</服装>\n</角色设计>';
const lookup = (name: string, angle: string, upperBody: string, lowerBody: string) =>
  '$' + JSON.stringify({ name, angle, upperBody, lowerBody }) + '$';
const facing = lookup('Mia', 'from front', 'sfw', 'hidden') + ', ' + lookup('斗篷', '', 'visible', 'hidden');
const back = lookup('米娅', 'from behind', 'sfw', 'sfw') + ', ' + lookup('Cloak', '', 'visible', 'visible');
const placed = '<images><image>paragraph: 1\nregex: 海风吹过。\n<font>海风</font>image###wind, ' + facing + '###</image>' +
  '<image>paragraph: 2\nregex: 看，白帆！\n<font>帆影</font>image###ocean, ' + back + '###</image></images>';
function respond(text: string) {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ choices: [{ message: { content: text } }] }));
}
const tempRoot = fs.realpathSync(os.tmpdir());
let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(tempRoot, 'tavern-art-'));
  vi.stubEnv('TAVERN_ART_ROOT', tmp);
  writeJson(path.join(tmp, 'data', 'app_meta.json'), { settings: { imageGen: {
    channel: 'comfyui', comfyui: { workflow: 'moss', prefix: 'other preset', suffix: '',
      moss: { prefix: 'watercolor', suffix: 'no text', negative: 'no artifacts' } },
    plannerProvider: { baseUrl: 'https://planner.invalid', model: 'demo', apiKey: 'test-planner-secret' },
    novelai: { apiKey: 'test-nai-secret', model: 'nai-diffusion-4-5-full', positivePrefix: 'sky', seed: 0 },
    history: ['private'],
  } } });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('test network disabled')));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (path.dirname(fs.realpathSync(tmp)) === tempRoot) fs.rmSync(tmp, { force: true, recursive: true });
});

describe('floor illustration source and tags', () => {
  it('uses public prose and scene only, including a speaker but no hidden examples or variables', () => {
    const source = illustrationSource(passage);
    expect(source.story).toBe('海风吹过。\n米娅：看，白帆！');
    expect(source.scene).toBe('清晨 · 码头 · 晴');
    expect(source.sourceHash).toBe(illustrationSource(passage.replaceAll('private', 'other')).sourceHash);
    expect(source.sourceHash).not.toBe(illustrationSource(passage.replace('白帆', '晚霞')).sourceHash);
    expect(illustrationSource('船影。<think>private').story).toBe('船影。');
    expect(illustrationSource('<style>private</style>船影。<br>云朵。<summary>private</summary>').story)
      .toBe('船影。\n云朵。');
  });
  it('supports the original image### protocol, JSON and plain manual models, rejecting unusable output', () => {
    expect(parsePlans(xml, 1)).toEqual([{ title: '海港', tags: 'harbor, sunrise' }]);
    expect(parsePlans(xml, 4)).toHaveLength(2);
    expect(parsePlans('{"images":[{"tags":["white sails","sky"]}]}', 1)[0].tags).toBe('white sails, sky');
    expect(parsePlans('blue sea, sunset', 1)[0].tags).toBe('blue sea, sunset');
    expect(() => parsePlans('<think>ignore, text</think>', 1)).toThrow(/插图/);
    expect(() => parsePlans('image###<script>private</script>###', 1)).toThrow(/插图/);
  });
  it('builds compatible endpoints and keeps the style separate from the editable tags', () => {
    expect(modelEndpoint('https://planner.invalid/', 'models')).toBe('https://planner.invalid/v1/models');
    expect(modelEndpoint('https://planner.invalid/v1/chat/completions', 'models')).toBe('https://planner.invalid/v1/models');
    const { settings } = artConfig(tmp).profile;
    expect(settings.comfyui.illustration).toBeUndefined();
    expect(artPrompt(settings, 'comfyui', 'white sails')).toEqual({
      prompt: 'watercolor, white sails\nno text', negative: 'no artifacts',
    });
    expect(artPrompt(settings, 'novelai', 'sky, sun').prompt).toBe('sky, sun, location, very aesthetic, masterpiece, no text');
    settings.comfyui.suffix = '<lora:old:1>';
    expect(artPrompt(settings, 'comfyui', 'sails, harbor').prompt).not.toMatch(/lora/i);
  });
});

describe('default illustration sequences', () => {
  it('shows neutral configuration errors even when an older service supplied them', () => {
    const messages = [
      '旧预设的生图参数不兼容，请检查模型。',
      '旧预设的「正文」缺少有效的占位区，请检查配置。',
      '旧预设「取景」编排不完整，请检查条目。',
      '未找到旧预设生图模块或 Python 依赖。',
      '无法启动绘图服务，请检查 Python 与旧预设目录。',
    ];
    for (const message of messages) {
      expect(artError(message)).not.toContain('旧预设');
      expect(artError(new Error(message))).toBe(artError(message));
    }
    expect(artError('请核对模型密钥。')).toBe('请核对模型密钥。');
  });

  it('uses built-in instructions on a fresh install and keeps custom drafts separate', () => {
    vi.stubEnv('TAVERN_ART_ROOT', path.join(tmp, 'empty'));
    const { profile } = artConfig(tmp);
    expect(profile.sequences).toEqual({ prompt: 0, builder: 0 });
    expect(profile.keys).toEqual({ planner: 'none', novelai: 'none' });
    expect(profile.settings.comfyui).toEqual(profile.comfyDefaults);
    expect(profile.comfyDefaults.prefix).toMatch(/^komorebeams, A finely detailed Japanese anime.*gothic vampire fashion design\.$/);
    expect(profile.comfyDefaults.suffix).toBe('no text');
    expect(profile.comfyDefaults.negative).toMatch(/^3D, realistic, realistic meca,.*watermark, jpeg artifact$/);
    const plan = profile.settings.planner;
    expect(plan.source).toBe('default');
    plan.instruction = 'Custom framing';
    plan.builderInstruction = 'Custom archive';
    const messages = () => [
      plannerMessages(plan, '灯火。', '', '')[0].content,
      builderMessages(plan, '灯火。', '', [])[0].content,
    ];
    const builtin = messages();
    expect(builtin[0]).toContain(defaultInstruction);
    expect(builtin[1]).toContain(defaultBuilderInstruction);
    expect(builtin.join('')).not.toContain('Custom');
    plan.source = 'custom';
    const custom = messages();
    expect(custom[0]).toContain(plan.instruction);
    expect(custom[1]).toContain(plan.builderInstruction);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('migrates a legacy painter and planner without selecting a workflow or changing saved credentials and text', () => {
    const file = path.join(tmp, 'floor-images', 'settings.json');
    const { settings } = artConfig(tmp).profile;
    settings.comfyui.prefix = 'custom style';
    settings.planner.instruction = 'keep this draft';
    const legacy = { ...settings, painter: 'krea', comfyui: undefined, krea: { ...settings.comfyui, useLora: true, detail: true },
      planner: { ...settings.planner, source: 'previous-preset' } };
    const overrides = { planner: 'test-local-key', novelai: '' };
    writeJson(file, { settings: legacy, overrides });
    const saved = fs.readFileSync(file, 'utf8');
    const restored = artConfig(tmp);
    expect(restored.profile.settings).toEqual(settings);
    expect(restored.keys).toEqual(overrides);
    expect(restored.profile.keys).toEqual({ planner: 'tavern', novelai: 'none' });
    expect(fs.readFileSync(file, 'utf8')).toBe(saved);
    expect(settingsSchema.safeParse(legacy).success).toBe(false);
    artConfig(tmp, { settings: restored.profile.settings, keys: {} });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ settings, overrides, comfyPromptVersion: 1 });
    settings.planner.source = 'custom';
    artConfig(tmp, { settings, keys: {} });
    expect(artConfig(tmp).profile.settings).toEqual(settings);
    expect(artConfig(tmp, 'reset').profile.settings.planner.source).toBe('default');
  });

  function install() {
    const file = path.join(tmp, 'data', 'app_meta.json');
    const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    Object.assign(meta.settings.imageGen, {
      builderLexiconEntries: [
        { id: 'b4', title: '构建04', role: 'system', content: '<历史前文>old-story</历史前文>\n<已设计的角色>old-names<已设计的角色>' },
        { id: 'b1', title: '构建01', role: 'system', content: 'unchanged\n上半身NSFW背面：\n下半身NSFW：\n' },
        { id: 'end', title: '构建13', role: 'assistant', content: 'original tail' },
      ],
      builderPlanningEntries: ['b1', 'b4', 'end'].map(entryId => ({ entryId })),
      lexiconEntries: [
        { id: 'p14', title: '提示词获取14', role: 'system', content: '<剧情原文>old-story<剧情原文>' },
        { id: 'p5', title: '提示词获取05', role: 'user', content: '当前可用**绘图**特定角色列表：\n*****\nold-names\n*****\noriginal style' },
      ],
      planningEntries: ['p5', 'p14'].map(entryId => ({ entryId })),
    });
    writeJson(file, meta);
    return file;
  }
  it('uses the original roles, order, literal prose and roster format without persisting substitutions', async () => {
    const file = install();
    const old = fs.readFileSync(file, 'utf8');
    const { profile, keys } = artConfig(tmp);
    expect(profile.sequences).toEqual({ builder: 3, prompt: 2 });
    const cfg = profile.settings.planner;
    expect(cfg.source).toBe('default');
    const { wardrobe } = new FloorArtStore(tmp);
    wardrobe.archive(scope, parseDesigns(archive), 1);
    const { cards } = wardrobe.list(scope);
    const story = '风吹过。$1 $& 看，白帆！';
    expect(builderMessages(cfg, story, '', cards)).toEqual([
      { role: 'system', content: 'unchanged\n上半身NSFW背面：\n下半身NSFW：\n' },
      { role: 'system', content: '<历史前文>\n' + story + '\n</历史前文>\n<已设计的角色>\n米娅|Mia\n\n<已设计的角色>' },
      { role: 'assistant', content: 'original tail' },
    ]);
    const prompt = plannerMessages(cfg, story, '', '', cards);
    expect(prompt).toEqual([
      { role: 'user', content: '当前可用**绘图**特定角色列表：\n*****\n米娅 | Mia\n*****\noriginal style' },
      { role: 'system', content: '<剧情原文>\n' + story + '\n\n<剧情原文>' },
    ]);
    const { call } = setup();
    const preview = [await call('sequence', { mode: 'prompt' }), await call('sequence', { mode: 'builder' })];
    expect(JSON.stringify(preview)).toContain('当前楼层正文');
    expect(JSON.stringify(preview)).not.toMatch(/old-story|old-names|private|secret|Mia|amber eyes/);
    expect(JSON.stringify(builderMessages(cfg, story, '', []))).not.toMatch(/old-story|old-names/);
    expect(JSON.stringify(plannerMessages(cfg, story, '', '', cards.map(c => ({ ...c, enabled: false }))))).not.toMatch(/old-story|old-names|Mia/);
    respond(archive);
    await buildDesigns(cfg, keys.planner, story, '', cards);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toMatchObject({
      messages: builderMessages(cfg, story, '', cards), temperature: 1, top_p: 1, max_tokens: 30000, stream: false,
    });
    respond(placed.replace('海风吹过。', '风吹过。').replace(/paragraph: \d\n/g, ''));
    expect(await planIllustrations(cfg, keys.planner, story, '', '', cards)).toHaveLength(2);
    expect(fs.readFileSync(file, 'utf8')).toBe(old);
  });
  it('never silently substitutes a shorter prompt or reuses a stale floor when markers disappear', () => {
    const file = install();
    const cfg = artConfig(tmp).profile.settings.planner;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.settings.imageGen.builderLexiconEntries[0].content = 'old-story';
    data.settings.imageGen.planningEntries.pop();
    writeJson(file, data);
    expect(() => builderMessages(cfg, '新故事', '', [])).toThrow(/占位/);
    expect(() => plannerMessages(cfg, '新故事', '', '', [])).toThrow(/编排/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('character mode selection', () => {
  it('preserves all 13 original fields and resolves front/back, upper/lower and hidden independently', () => {
    const { wardrobe } = new FloorArtStore(tmp);
    const extra = ['上半身SFW背面：su-back', '下半身SFW背面：sl-back',
      '上半身NSFW：nu', '下半身nsfw：nl', '上半身 NSFW 背面：nu-back', '下半身NSFW背面：nl-back'];
    wardrobe.archive(scope, parseDesigns(archive), 1);
    wardrobe.archive(scope, parseDesigns(archive.replace('</人物>', extra.join('\n') + '\n</人物>')), 2);
    const { cards, revision } = wardrobe.list(scope);
    expect(Object.keys(cards[0].fields)).toHaveLength(13);
    const resolve = (angle: string, top: string, bottom: string) => resolveWardrobe(lookup('Mia', angle, top, bottom), cards);
    expect(resolve('from front', 'NSFW', 'sfw')).toBe('auburn hair, amber eyes, nu, long legs');
    expect(resolve('from front', 'sfw', 'nsfw')).toBe('auburn hair, amber eyes, shoulders, nl');
    expect(resolve('from behind', 'sfw', 'NSFW')).toBe('auburn hair, braid, su-back, nl-back');
    expect(resolve('from behind', 'nsfw', 'sfw')).toBe('auburn hair, braid, nu-back, sl-back');
    expect(resolve('from behind', 'hidden', 'nsfw')).toBe('auburn hair, braid, nl-back');
    expect(resolve('from front', 'off', 'hidden')).toBe('auburn hair, amber eyes');
    expect(resolve('from front', 'visible', '')).toBe('auburn hair, amber eyes');
    const modified = wardrobe.edit(scope, revision, { ...cards[0], fields: {
      ...cards[0].fields, upperNsfwBack: '', lowerNsfw: '', lowerNsfwBack: '',
    } });
    expect(resolveWardrobe(lookup('米娅', 'from behind', 'nsfw', 'nsfw'), modified.cards)).toBe('auburn hair, braid, nu');
    expect(resolveWardrobe(lookup('斗篷', 'from front', 'hidden', 'visible'), modified.cards)).toBe('boots');
    expect(parseDesigns('{"characters":[{"zhName":"米娅","上半身":"su","lowerNsfw":"nl"}]}')[0].fields)
      .toEqual({ zhName: '米娅', upperSfw: 'su', lowerNsfw: 'nl' });
  });
});

describe('local image preferences and per-floor storage', () => {
  it('uses the complete original defaults with an already running reader and preserves its saved edits', () => {
    vi.stubEnv('TAVERN_ART_ROOT', path.join(tmp, 'empty'));
    const { profile } = artConfig(tmp);
    const previous = structuredClone(profile);
    Reflect.deleteProperty(previous, 'comfyDefaults');
    previous.settings.comfyui = { prefix: 'high quality illustration', suffix: 'no text',
      negative: 'low quality, watermark, text, deformed hands' };
    expect(withComfyDefaults(previous)).toEqual(profile);
    previous.inherited = false;
    expect(withComfyDefaults(previous).settings).toEqual(previous.settings);
    previous.inherited = true;
    previous.settings.comfyui.suffix = 'custom ending';
    expect(withComfyDefaults(previous).settings.comfyui.suffix).toBe('custom ending');
    expect(withComfyDefaults(profile)).toBe(profile);
  });
  it('repairs only the old placeholder trio while preserving workflows, overrides and edited styles', () => {
    const file = path.join(tmp, 'floor-images', 'settings.json');
    const { settings, comfyDefaults } = artConfig(tmp).profile;
    const selected = { path: 'custom.json', revision: 'a'.repeat(64), output: '44', positive: '1.text',
      negative: '2.text', merge: 'append' as const, seed: 'fixed' as const };
    const overrides = { planner: 'local-test', novelai: '' };
    settings.comfyui = { prefix: 'high quality illustration', suffix: 'no text',
      negative: 'low quality, watermark, text, deformed hands', illustration: selected, avatar: selected };
    writeJson(file, { settings, overrides });
    const initial = fs.readFileSync(file, 'utf8');
    const upgraded = artConfig(tmp);
    expect(upgraded.profile.settings.comfyui).toEqual({ ...comfyDefaults, illustration: selected, avatar: selected });
    expect(upgraded.keys).toEqual(overrides);
    expect(fs.readFileSync(file, 'utf8')).toBe(initial);
    // Saving that exact trio intentionally after this fix must remain possible.
    artConfig(tmp, { settings, keys: {} });
    expect(artConfig(tmp).profile.settings.comfyui).toEqual(settings.comfyui);
    settings.comfyui.negative = 'my own text';
    writeJson(file, { settings, overrides });
    expect(artConfig(tmp).profile.settings.comfyui).toEqual(settings.comfyui);
    expect(artConfig(tmp, 'reset').profile.settings.comfyui).toEqual(comfyDefaults);
  });
  it('honors explicit empty values and reads the configured style without leaking local provider settings', () => {
    writeJson(path.join(tmp, 'data', 'app_meta.json'), { settings: { imageGen: {
      comfyui: { workflow: 'krea', prefix: 'precise lines', suffix: '', negative: '', apiKey: 'private',
        moss: { prefix: 'other style', suffix: 'different', negative: 'unused' } },
    } } });
    const { profile } = artConfig(tmp);
    expect(profile.comfyDefaults).toEqual({ prefix: 'precise lines', suffix: '', negative: '' });
    expect(profile.settings.comfyui).toEqual(profile.comfyDefaults);
    expect(JSON.stringify(profile)).not.toMatch(/private|other style/);
  });
  it('borrows only the configured settings and never serializes inherited credentials', () => {
    const { profile } = artConfig(tmp);
    expect(profile.keys).toEqual({ planner: 'default', novelai: 'default' });
    expect(JSON.stringify(profile)).not.toMatch(/secret|private/);
    expect(profile.settings.novelai.seed).toBe(0);
    const settings = profile.settings;
    settings.planner.baseUrl = 'http://127.0.0.1:23456';
    const changed = artConfig(tmp, { settings, keys: {} });
    expect(changed.keys.planner).toBe('');
    expect(changed.profile.keys.novelai).toBe('default');
    expect(fs.readFileSync(path.join(tmp, 'floor-images', 'settings.json'), 'utf8')).not.toMatch(/secret/);
    artConfig(tmp, { settings, keys: { planner: 'local-test', novelai: '' } });
    expect(artConfig(tmp).keys).toEqual({ planner: 'local-test', novelai: '' });
    const different = structuredClone(settings);
    different.planner.baseUrl = 'https://other.invalid';
    expect(artConfig(tmp, { settings: different, keys: {} }).keys.planner).toBe('');
    expect(artConfig(tmp, 'reset').profile).toMatchObject({ inherited: true, keys: profile.keys });
  });
  it('checks local workflow addresses and ranges before accepting settings', () => {
    const { settings } = artConfig(tmp).profile;
    for (const comfyUrl of ['https://example.org', 'http://localhost/a', 'http://u:p@127.0.0.1']) {
      expect(settingsSchema.safeParse({ ...settings, comfyUrl }).success).toBe(false);
    }
    expect(settingsSchema.safeParse({ ...settings, novelai: { ...settings.novelai, width: 21 } }).success).toBe(false);
  });
  it('keeps the same floor independent across cards, slots, openings and rerolls', async () => {
    const store = new FloorArtStore(tmp);
    respond(xml);
    store.plan(scope, 't:one', { ...illustrationSource(passage), settings: artConfig(tmp).profile.settings, key: '',
      index: 1, checkSource() {} });
    await vi.waitFor(() => expect(new FloorArtStore(tmp).record(scope, 't:one').plans).toHaveLength(2));
    for (const other of [{ ...scope, cardId: 'other' }, { ...scope, chatSlot: 'slot_2' }]) {
      expect(store.list(other, ['t:one'])).toEqual({});
    }
    expect(store.list(scope, ['g:0', 't:two'])).toEqual({});
    expect(() => store.asset(scope, 't:one', 'missing', true)).toThrow();
  });
});

function setup() {
  const storage = new TavernStorage(tmp);
  const storyLog = new StoryLogStore(tmp);
  storage.saveCard({
    id: 'demo', name: 'demo', firstMessage: '开场白', description: '', personality: '', scenario: '', tags: [],
    messageExample: '', systemPrompt: '', postHistoryInstructions: '', creatorNotes: '', importedAt: new Date().toISOString(),
  });
  storage.saveConfig({ activeCardId: 'demo' });
  const turn = storyLog.appendTurn('demo', { narrative: 'old', displayNarrative: passage, userMessage: 'private' });
  const { registerAppAction, appActions } = createAppActionRegistry();
  registerIllustrationActions({ registerAppAction, storyLog, storage });
  const action = appActions.get('story_app_floor_art')!;
  const call = async (op: string, data: Record<string, unknown> = {}) => {
    const args = action.getSchema().parse({ request: { ...scope, ref: 't:' + turn.turnId, op, ...data } });
    const result = await action.handler(args, { signal: new AbortController().signal });
    if (result.isError) throw new Error(result.content[0].text);
    return result.structuredContent!.result;
  };
  return { call, storage, turn, storyLog };
}

describe('anchored art in reader floors', () => {
  it('splits after the right quoted sentence and preserves card widget identity', () => {
    const plan = { title: '白帆', tags: 'sail, sun', anchor: '白帆。', paragraph: 1 };
    const located = locatePlan(plan, ['白帆。', '白帆。海风吹过。'], 0, 1)!;
    const slot = { id: 'demo', title: located.title, anchor: located.anchor!, paragraph: located.paragraph!, excerpt: located.excerpt! };
    const widget = { kind: 'widget' as const, html: '<div>next</div>' };
    const parts = illustrationParts([{ kind: 'text', content: '白帆。\n白帆。海风吹过。' }, widget], [slot]);
    expect(parts).toMatchObject([{ seg: { content: '白帆。\n白帆。' } }, { slot }, { seg: { content: '海风吹过。' } }, { seg: widget, idx: 1 }]);
    expect(anchorEnd('岸边的风吹起白帆。', '岸边.*白帆。')).toBeGreaterThan(0);
    expect(anchorEnd('白帆。', '(a+)+$')).toBe(-1);
    expect(locatePlan({ ...plan, paragraph: 9, anchor: '不存在的文字' }, ['白帆。'], 0, 1)).toBeNull();
  });
  it('retains inline markup and places controls outside of a decorated card', () => {
    const slot = { id: 'demo', title: '白帆', anchor: '看，白帆！', paragraph: 1, excerpt: '米娅：看，白帆！' };
    const widget = { kind: 'widget' as const, html: '<div>米娅：看，白帆！</div>' };
    const first = { kind: 'text' as const, content: '海风吹过。' };
    expect(illustrationParts([first, widget], [slot])).toMatchObject([{ seg: first }, { seg: widget }, { slot }]);
    const rich = { kind: 'text' as const, content: '“看，白帆！”\n她笑了。' };
    expect(illustrationParts([rich], [slot])).toMatchObject([{ seg: { content: '“看，白帆！”' } }, { slot }, { seg: { content: '\n她笑了。' } }]);
    expect(illustrationParts([rich], [slot], true)).toMatchObject([{ seg: rich }, { slot }]);
  });
});

describe('wardrobe', () => {
  it('deduplicates the same character, respects manual changes, direction and clothing ownership', () => {
    const { wardrobe } = new FloorArtStore(tmp);
    const designs = parseDesigns(archive);
    expect(wardrobe.archive(scope, designs, 3)).toMatchObject({ characters: 1, outfits: 1 });
    const book = wardrobe.list(scope);
    expect(book.cards).toHaveLength(2);
    expect(resolveWardrobe(facing, book.cards)).toBe('auburn hair, amber eyes, shoulders, blue cloak');
    expect(resolveWardrobe(back, book.cards)).toBe('auburn hair, braid, shoulders, long legs, hood, blue cloak, boots');
    const updated = wardrobe.edit(scope, book.revision, { ...book.cards[0], fields: { ...book.cards[0].fields, traits: 'red hair' } });
    expect(() => wardrobe.edit(scope, book.revision, { remove: book.cards[0].id })).toThrow(/已更新/);
    expect(wardrobe.archive(scope, designs, 4).names).toEqual([]);
    expect(wardrobe.list(scope).cards[0].fields.traits).toBe('red hair');
    wardrobe.archive(scope, parseDesigns('{"outfits":[{"zhName":"斗篷","ownerName":"另一个人","upper":"green coat"}]}'), 5);
    expect(wardrobe.list(scope).cards).toHaveLength(3);
    expect(resolveWardrobe(facing, wardrobe.list(scope).cards.reverse())).not.toContain('green coat');
    expect(resolveWardrobe(back, updated.cards)).toContain('red hair');
    expect(parseDesigns('<角色设计></角色设计>')).toEqual([]);
    expect(() => parseDesigns('bad reply')).toThrow(/角色设计/);
  });
  it('can place the scene before archiving, then resolves names and bilingual owners on the next click', () => {
    const { wardrobe } = new FloorArtStore(tmp);
    expect(resolveWardrobe(facing, [])).toBe('Mia, 斗篷');
    wardrobe.archive(scope, parseDesigns(archive), 0);
    wardrobe.archive(scope, parseDesigns(archive.replace('归属人：米娅', '归属人：Mia')), 1);
    const book = wardrobe.list(scope);
    expect(book.cards).toHaveLength(2);
    expect(resolveWardrobe(facing.replace('"name":"斗篷"', '"name":"斗篷","owner":"Mia"'), book.cards))
      .toBe('auburn hair, amber eyes, shoulders, blue cloak');
  });
  it('limits automatic profiles to their save and only shares manually selected ones', () => {
    const { wardrobe } = new FloorArtStore(tmp);
    wardrobe.archive(scope, parseDesigns(archive), 2);
    const other = { ...scope, chatSlot: 'other' };
    expect(wardrobe.list(other).cards).toEqual([]);
    const book = wardrobe.list(scope);
    const updated = wardrobe.edit(scope, book.revision, { ...book.cards[0], global: true });
    expect(wardrobe.list(other).cards).toEqual([updated.cards[0]]);
    const disabled = wardrobe.edit(scope, updated.revision, { ...updated.cards[0], enabled: false });
    expect(() => resolveWardrobe(facing, disabled.cards)).toThrow(/可用/);
    expect(wardrobe.edit(scope, disabled.revision, { remove: disabled.cards[0].id }).cards).toHaveLength(1);
    expect(wardrobe.list(other).cards).toEqual([]);
  });
});

describe('inline character sheet archives', () => {
  const card = (name: string, hair: string) =>
    '<char_info>\n姓名：' + name + '\n外貌特质: |\n  ' + hair +
    '\n  琥珀眼睛\n衣物装饰：蓝色斗篷\n背景故事：private\n</char_info>';
  function sheets(content: string) {
    const { storyLog, call, turn, storage } = setup();
    const edit = (body: string) => storyLog.replaceTurns('demo', [{ ...turn, displayNarrative: body }]);
    edit('<recorder_thinking>' + card('米娅', 'private') + card('假人', 'private') + '</recorder_thinking>' +
      '<gametxt>private\n' + content + '</gametxt>');
    const sheet = (name = '米娅') => ({ ref: 't:' + turn.turnId, name });
    const list = async (...names: string[]) => call('sheetCharacters', { sheets: names.map(sheet) }) as Promise<ChatArtStatus[]>;
    const status = async () => (await list('米娅'))[0];
    const build = async (row: ChatArtStatus) => call('buildCharacter', { sheet: sheet(), name: row.name, revision: row.revision });
    const book = async () => call('wardrobe') as Promise<Wardrobe>;
    return { storyLog, call, storage, edit, list, status, build, book, sheet };
  }

  it('uses only the selected visible sheet before MVU registration and rebuilds in place without touching the floor', async () => {
    const { storyLog, storage, list, status, build, book } = sheets(card('米娅', '栗色短发') + '\n' + card('米娅娜', '银白长发'));
    const original = storyLog.readTurns('demo');
    const [first, other, hidden] = await list('米娅', '米娅娜', '假人');
    expect(first.archive).toBeUndefined();
    expect(other.name).toBe('米娅娜');
    expect(hidden).toMatchObject({ conflict: true, revision: '' });
    expect(fetch).not.toHaveBeenCalled();
    const gate = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(gate.promise);
    await build(first);
    expect((await status()).busy).toBe(true);
    await expect(build(first)).rejects.toThrow(/正在生图建档/);
    const sent = JSON.stringify(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).messages);
    expect(sent).toContain('栗色短发 琥珀眼睛');
    expect(sent).toContain('蓝色斗篷');
    expect(sent).not.toMatch(/private|米娅娜|银白长发|假人/);
    gate.resolve(Response.json({ choices: [{ message: { content: archive } }] }));
    await vi.waitFor(async () => expect((await status()).archive).toBe('local'));
    expect((await list('米娅娜'))[0].archive).toBeUndefined();
    const saved = await book();
    expect(saved.cards).toHaveLength(2);
    await expect(build(first)).rejects.toThrow(/已更新/);
    respond(archive.replaceAll('米娅', '陌生人').replaceAll('Mia', 'Other'));
    await build(await status());
    await vi.waitFor(async () => expect((await status()).error).toMatch(/匹配/));
    expect((await status()).archive).toBe('local');
    expect(await book()).toEqual(saved);
    respond(archive.replace('auburn hair', 'silver hair'));
    await build(await status());
    await vi.waitFor(async () => expect((await status()).updated).toBe(true));
    const rebuilt = await book();
    expect(rebuilt.cards.map(row => row.id)).toEqual(saved.cards.map(row => row.id));
    expect(rebuilt.cards[0].fields.traits).toBe('silver hair');
    expect(storage.getSession('default').statData?.关系列表).toBeUndefined();
    expect(storyLog.readTurns('demo')).toEqual(original);
  });

  it('rejects ambiguous, mismatched and stale requests, even when the card changes during generation', async () => {
    const { edit, call, status, build, book, sheet, storage } = sheets(card('米娅', '红发') + card('米娅', '银发'));
    expect(await status()).toMatchObject({ conflict: true, error: expect.stringMatching(/同名/) });
    edit(card('米娅', '红发'));
    const first = await status();
    storage.saveSession({ ...storage.getSession('default'), statData: { 关系列表: { 别人: { 外貌: '银发' } } } });
    await expect(call('buildCharacter', { name: '别人', revision: first.revision, sheet: sheet() })).rejects.toThrow(/找不到/);
    await expect(call('buildCharacter', { name: first.name, revision: first.revision,
      sheet: { ...sheet(), ref: 't:missing' } })).rejects.toThrow(/撤回/);
    edit(card('米娅', '金发'));
    await expect(build(first)).rejects.toThrow(/已更新/);
    expect(fetch).not.toHaveBeenCalled();
    const gate = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(gate.promise);
    await build(await status());
    edit(card('米娅', '最新短发'));
    gate.resolve(Response.json({ choices: [{ message: { content: archive } }] }));
    await vi.waitFor(async () => expect((await status()).error).toMatch(/资料有变动/));
    expect((await book()).cards).toHaveLength(0);
  });

  it('rebuilds from the selected appearance across floors and keeps one archive', async () => {
    const { storyLog, call, status, sheet, build, book } = sheets(card('米娅', '红发'));
    const later = storyLog.appendTurn('demo', {
      userMessage: 'private', narrative: '<gametxt>\n<char_info>\n  姓名: "米娅"\n  外貌特质: 银发\n  衣物装饰: 外套\n</char_info>\n</gametxt>',
    });
    const other = { ...sheet(), ref: 't:' + later.turnId };
    const readOther = async () => (await call('sheetCharacters', { sheets: [other] }) as ChatArtStatus[])[0];
    respond(archive);
    await build(await status());
    await vi.waitFor(async () => expect((await readOther()).archive).toBe('local'));
    const before = await book();
    const newer = await readOther();
    expect(newer.revision).not.toBe((await status()).revision);
    respond(archive.replace('auburn hair', 'silver hair'));
    await call('buildCharacter', { name: newer.name, revision: newer.revision, sheet: other });
    await vi.waitFor(async () => expect((await readOther()).updated).toBe(true));
    const sent = String(vi.mocked(fetch).mock.calls[1][1]?.body);
    expect(sent).toContain('银发');
    expect(sent).not.toContain('红发');
    const after = await book();
    expect(after.cards.map(row => row.id)).toEqual(before.cards.map(row => row.id));
    expect(after.cards[0].fields.traits).toBe('silver hair');
    expect((await status()).archive).toBe('local');
  });

  it('shares the correct relationship archive across aliases and protects hero data', async () => {
    const { storage, call, status, sheet, list } = sheets(card('米娅', '新衣服') + card('旅人', '银发'));
    storage.saveSession({ ...storage.getSession('default'), statData: { 主角: { 姓名: '旅人' },
      关系列表: { '米娅·风语': { 别名: '米娅', 外貌: '旧衣服' } } } });
    expect((await list('旅人'))[0]).toMatchObject({ conflict: true, error: expect.stringMatching(/主角/) });
    const row = await status();
    expect(row.name).toBe('米娅·风语');
    respond(archive.replaceAll('米娅', '米娅·风语'));
    await call('buildCharacter', { name: row.name, revision: row.revision, sheet: sheet() });
    await vi.waitFor(async () => expect((await status()).archive).toBe('local'));
    expect((await call('chatCharacters') as ChatArtStatus[])[0].archive).toBe('local');
    const sent = String(vi.mocked(fetch).mock.calls[0][1]?.body);
    expect(sent).toContain('新衣服');
    expect(sent).not.toContain('旧衣服');
  });
});

describe('current-chat illustration profiles', () => {
  function session() {
    const context = setup();
    const { storage, call } = context;
    const setRow = (look: string) => {
      storage.saveSession({ ...storage.getSession('default'), statData: {
        关系列表: {
          米娅: { 种族: '人类', 职业: ['向导'], 身份: ['行者'], 年龄: 25, 英文名: 'Mia', 外貌: look, 着装: '蓝色斗篷',
            装备: { 铜环: { 位置: '手指', 描述: '黄铜戒指', 效果: 'private' } }, 心里话: 'private', 背包: { 隐藏: 'private' } },
          米娅娜: { 外貌: '另一个人的帽子', 着装: '礼服' },
          访客: {}, $meta: { description: 'private' },
        }, 任务列表: { private: true },
      } });
    };
    setRow('红发琥珀眼');
    const list = async () => await call('chatCharacters') as ChatArtStatus[];
    const status = async (name = '米娅') => (await list()).find(item => item.name === name)!;
    const build = async (name = '米娅') => call('buildCharacter', { name, revision: (await status(name)).revision });
    const book = async () => await call('wardrobe') as Wardrobe;
    return { ...context, list, status, build, book, setRow };
  }

  it('archives the hero separately, renders a front portrait from an existing design and deletes only its source', async () => {
    const { call, storage, list, book, build, turn, storyLog } = session();
    const current = storage.getSession('default');
    storage.saveConfig({ activeCardId: 'demo', userName: 'Guide', userPersona: 'private 玩家备注' });
    const statData = { ...current.statData, 主角: { 种族: '人类', 背包: 'private' } };
    storage.saveSession({ ...current, statData });
    const roster = async () => (await call('portraitRoster') as PortraitRoster).people;
    const hero = async () => (await roster()).find(r => r.player)!;
    const partner = async () => (await roster()).find(r => r.name === '米娅')!;
    const actor = (row: ChatArtStatus) => ({ name: row.name, revision: row.revision, player: !!row.player });
    expect(await hero()).toMatchObject({ name: 'Guide', player: true });
    expect((await list()).some(row => row.player)).toBe(false);
    const before = actor(await hero());
    await expect(call('renderAvatar', before)).rejects.toThrow(/基础资料/);
    await expect(call('buildCharacter', before)).rejects.toThrow(/基础资料/);
    await expect(call('buildCharacter', { ...before, player: false })).rejects.toThrow(/找不到/);
    const fields = { ...appearanceTemplate(), eyes: '灰色眼睛', nose: '挺拔的鼻梁', lips: '嘴角微翘' };
    const saved = await call('saveHeroProfile', { ...before, fields }) as ChatArtStatus;
    expect(saved.base).toEqual({ saved: true, built: false, fields });
    expect(saved.revision).not.toBe(before.revision);
    expect(fetch).not.toHaveBeenCalled();
    await expect(call('renderAvatar', actor(saved))).rejects.toThrow(/建立生图档案/);
    await expect(call('buildCharacter', before)).rejects.toThrow(/已更新/);
    respond('<角色设计>\n<人物>\n英文名称：Guide\n角色特征：grey eyes\n</人物>\n</角色设计>');
    await call('buildCharacter', actor(saved));
    await vi.waitFor(async () => expect((await hero()).archive).toBe('local'));
    expect((await hero()).base?.built).toBe(true);
    const sent = String(vi.mocked(fetch).mock.calls[0][1]?.body);
    expect(sent).toContain('灰色眼睛');
    expect(sent).toContain('挺拔的鼻梁');
    expect(sent).toContain('嘴角微翘');
    expect(sent).not.toMatch(/private|米娅娜|海风吹过/);
    await expect(call('renderAvatar', before)).rejects.toThrow(/已更新/);
    respond(archive);
    await build();
    await vi.waitFor(async () => expect((await partner()).archive).toBe('local'));
    const wardrobe = await book();
    const gate = Promise.withResolvers<void>();
    const paint = vi.spyOn(renderer, 'paint').mockImplementation(async (_settings, model, _key, tags, base) => {
      await gate.promise;
      fs.writeFileSync(base + '.png', 'photo');
      fs.writeFileSync(base + '.thumb.jpg', 'thumb');
      return { model, seed: '3', ext: 'png', width: 512, height: 768, prompt: tags, negative: '' };
    });
    const selected = actor(await partner());
    await call('renderAvatar', selected);
    expect((await partner()).portrait?.state).toBe('painting');
    await expect(call('renderAvatar', selected)).rejects.toThrow(/生成头像/);
    await expect(build()).rejects.toThrow(/生成头像/);
    await call('renderAvatar', actor(await hero()));
    await expect(call('saveHeroProfile', { ...actor(await hero()), fields })).rejects.toThrow(/正在生成主角头像/);
    expect((await hero()).portrait?.state).toBe('queued');
    expect(paint).toHaveBeenCalledTimes(1);
    const tags = paint.mock.calls[0][3];
    expect(tags).toContain('head and shoulders portrait');
    expect(tags).toContain('auburn hair, amber eyes, shoulders, blue cloak');
    expect(tags).not.toMatch(/long legs|braid|hood|boots|grey eyes|private/);
    gate.resolve();
    await vi.waitFor(async () => expect((await hero()).portrait?.result?.id).toBeTruthy());
    expect(paint.mock.calls[1][3]).toContain('grey eyes');
    expect(fetch).toHaveBeenCalledTimes(2);
    const image = (await partner()).portrait!.result!;
    expect(await call('libraryAsset', { ...image, thumb: true })).toMatchObject({ url: 'data:image/jpeg;base64,dGh1bWI=' });
    const { items, revision, asOf } = await call('imageLibrary') as ImageLibrary;
    expect(items.map(row => row.portrait).sort()).toEqual(['Guide', '米娅']);
    expect((await call('open') as FloorArtDetail).record.images).toHaveLength(0);
    const removal = { revision, asOf, choice: { rule: 'selected', ids: [image.id] } };
    await expect(call('deleteImages', { ...removal, chatSlot: 'wrong' })).rejects.toThrow(/已切换/);
    expect(await call('deleteImages', removal)).toMatchObject({ items: [{ portrait: 'Guide' }] });
    expect((await partner()).portrait?.result).toBeUndefined();
    expect(await book()).toEqual(wardrobe);
    expect(storage.getSession('default').statData).toEqual(statData);
    expect(storyLog.readTurns('demo')).toEqual([turn]);
  });

  it('prefills individual features and keeps explicit saves independent from the sheet, persona, chats and other players', async () => {
    const { call, storage, book } = session();
    const config = { activeCardId: 'demo', userName: 'Guide', userPersona: 'private' };
    storage.saveConfig(config);
    const current = storage.getSession('default');
    const statData = { ...current.statData, 主角: {
      种族: '精灵', 性别: '女性', 年龄: 28, 外貌: { 眼型: '细长的眼睛', 瞳色: '翠绿', 耳朵: '长耳' },
    } };
    storage.saveSession({ ...current, statData });
    const hero = async (slot = 'default') => (await call('portraitRoster', { chatSlot: slot }) as PortraitRoster).people.find(r => r.player)!;
    const first = await hero();
    expect(first.base).toMatchObject({ saved: false, built: false, fields: { race: '精灵', gender: '女性',
      eyes: '细长的眼睛', iris: '翠绿', age: '28', ears: '长耳' } });
    expect(Object.values(first.base!.fields)).toHaveLength(18);
    expect(Object.values(first.base!.fields).every(value => value.trim())).toBe(true);
    const fields = { ...first.base!.fields, eyes: '微垂圆眼', nose: '窄鼻翼', lips: '淡粉唇色', marks: '' };
    const request = { name: first.name, revision: first.revision, fields };
    await expect(call('saveHeroProfile', { ...request, fields: { ...fields, nose: ' ' } })).rejects.toThrow(/鼻子/);
    await expect(call('saveHeroProfile', { ...request, fields: { ...fields, eyes: '眼'.repeat(121) } })).rejects.toThrow(/眼睛/);
    await expect(call('saveHeroProfile', { ...request, fields: { ...fields, lips: '<tag>' } })).rejects.toThrow(/嘴唇/);
    await expect(call('saveHeroProfile', { ...request, name: '米娅' })).rejects.toThrow(/找不到/);
    expect((await hero()).base?.saved).toBe(false);
    await call('saveHeroProfile', request);
    expect((await hero()).base).toEqual({ saved: true, built: false, fields });
    await expect(call('saveHeroProfile', request)).rejects.toThrow(/已在其他页面更新/);
    expect((await book()).cards).toHaveLength(0);
    expect(storage.getConfig().userPersona).toBe('private');
    expect(storage.getSession('default').statData).toEqual(statData);
    storage.saveConfig({ ...config, userName: 'Another' });
    expect((await hero()).base?.saved).toBe(false);
    storage.saveConfig({ ...config, activeChatSlots: { demo: 'second' } });
    expect((await hero('second')).base?.saved).toBe(false);
    await expect(call('saveHeroProfile', request)).rejects.toThrow(/已切换/);
    storage.saveConfig({ ...config, activeChatSlots: { demo: 'default' } });
    expect((await hero()).base!.fields).toEqual(fields);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks a stale portrait after an edit and preserves the old design until a new build succeeds', async () => {
    const { storage, call, book } = session();
    storage.saveConfig({ activeCardId: 'demo', userName: '小雨' });
    storage.saveSession({ ...storage.getSession('default'), statData: {} });
    const hero = async () => (await call('portraitRoster') as PortraitRoster).people.find(r => r.player)!;
    const actor = async () => ({ player: true, name: '小雨', revision: (await hero()).revision });
    const save = async (eyes: string) => call('saveHeroProfile', { ...await actor(), fields: { ...appearanceTemplate(), eyes } });
    const design = (face: string) => '<角色设计>\n<人物>\n中文名称：小雨\n五官外貌：' + face + '\n</人物>\n</角色设计>';
    await save('杏眼');
    respond(design('almond eyes'));
    await call('buildCharacter', await actor());
    await vi.waitFor(async () => expect((await hero()).base?.built).toBe(true));
    const first = await book();
    await save('杏眼');
    expect((await hero()).base?.built).toBe(true);
    await save('圆眼');
    expect((await hero()).base).toMatchObject({ saved: true, built: false, fields: { eyes: '圆眼' } });
    await expect(call('renderAvatar', await actor())).rejects.toThrow(/重新进行生图建档/);
    const waiting = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(waiting.promise);
    await call('buildCharacter', await actor());
    await expect(save('杏眼')).rejects.toThrow(/正在生图建档/);
    waiting.resolve(Response.json({ choices: [{ message: { content: design('').replace('五官外貌：', '下半身SFW：boots') } }] }));
    await vi.waitFor(async () => expect((await hero()).error).toMatch(/正面外貌/));
    expect(await book()).toEqual(first);
    expect((await hero()).base?.built).toBe(false);
    respond(design('round eyes'));
    await call('buildCharacter', await actor());
    await vi.waitFor(async () => expect((await hero()).base?.built).toBe(true));
    expect((await book()).cards).toMatchObject([{ id: first.cards[0].id, fields: { faceFront: 'round eyes' } }]);
    const registry = createAppActionRegistry();
    registerIllustrationActions({ registerAppAction: registry.registerAppAction, storyLog: new StoryLogStore(tmp), storage: new TavernStorage(tmp) });
    const action = registry.appActions.get('story_app_floor_art')!;
    const result = await action.handler(action.getSchema().parse({ request: { ...scope, op: 'portraitRoster' } }),
      { signal: new AbortController().signal });
    const restored = result.structuredContent!.result as PortraitRoster;
    expect(restored.people.find(r => r.player)?.base).toMatchObject({ saved: true, built: true, fields: { eyes: '圆眼' } });
  });

  it('renders with the outfit from this hero build, not an older version of their clothes', async () => {
    const { call, storage } = session();
    storage.saveConfig({ activeCardId: 'demo', userName: '小雨' });
    const hero = async () => (await call('portraitRoster') as PortraitRoster).people.find(r => r.player)!;
    const actor = async () => ({ player: true, name: '小雨', revision: (await hero()).revision });
    for (const [clothes, tag] of [['斗篷', 'blue cloak'], ['外套', 'green jacket']]) {
      await call('saveHeroProfile', { ...await actor(), fields: { ...appearanceTemplate(), clothes } });
      respond('<角色设计>\n<人物>\n中文名称：小雨\n五官外貌：green eyes\n</人物>\n' +
        '<服装>\n归属人：小雨\n中文名称：' + clothes + '\n上半身：' + tag + '\n</服装>\n</角色设计>');
      await call('buildCharacter', await actor());
      await vi.waitFor(async () => expect((await hero()).base?.built).toBe(true));
    }
    const paint = vi.spyOn(renderer, 'paint').mockRejectedValue(new Error('offline'));
    await call('renderAvatar', await actor());
    expect(paint.mock.calls[0][3]).toContain('green jacket');
    expect(paint.mock.calls[0][3]).not.toContain('blue cloak');
  });

  it('matches a floor archive, refreshes only the chosen row, and reuses its original references without changing the floor', async () => {
    const { call, build, status, list, book, turn, storyLog, storage } = session();
    const original = storage.getSession('default').statData;
    expect((await list()).map(row => row.name)).toEqual(['米娅', '米娅娜', '访客']);
    respond(archive);
    await call('build');
    await vi.waitFor(async () => expect((await status()).archive).toBe('local'));
    expect((await status('米娅娜')).archive).toBeUndefined();
    const before = await book();
    const response = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(response.promise);
    await build();
    expect((await status()).busy).toBe(true);
    await expect(build()).rejects.toThrow(/正在生图建档/);
    const sent = JSON.stringify(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)).messages);
    expect(sent).toContain('红发琥珀眼');
    expect(sent).toContain('蓝色斗篷');
    expect(sent).toContain('黄铜戒指');
    expect(sent).toContain('向导');
    expect(sent).toContain('上半身NSFW背面');
    expect(sent).not.toMatch(/private|另一个人的帽子|米娅娜|海风吹过|auburn hair/);
    const updated = archive.replace('auburn hair', 'silver hair').replace('blue cloak', 'new blue cloak')
      .replace('归属人：米娅', '归属人：Mia').replace('五官外貌背面：braid', '')
      .replace('</角色设计>', '<人物>中文名称：米娅娜\n角色特征：other</人物>\n<服装>归属人：米娅娜\n中文名称：错衣\n上半身：wrong</服装>\n</角色设计>');
    response.resolve(Response.json({ choices: [{ message: { content: updated } }] }));
    await vi.waitFor(async () => expect((await status()).updated).toBe(true));
    const after = await book();
    expect(after.cards.map(c => c.id)).toEqual(before.cards.map(c => c.id));
    expect(after.cards.every(c => c.fromLibrary && c.fromFloor === undefined)).toBe(true);
    expect(resolveWardrobe(back, after.cards)).toBe('silver hair, braid, shoulders, long legs, hood, new blue cloak, boots');
    expect(storyLog.readTurns('demo')).toEqual([turn]);
    expect(storage.getSession('default').statData).toEqual(original);
  });

  it('uses an existing English name and preserves manual changes, disabled state and independent saves', async () => {
    const { call, status, book, build, storage } = session();
    await call('saveCard', { revision: (await book()).revision,
      card: { kind: 'character', enabled: true, global: true, fields: { enName: 'ＭＩＡ', traits: 'old' } } });
    expect((await status()).archive).toBe('shared');
    respond(archive);
    await build();
    await vi.waitFor(async () => expect((await status()).archive).toBe('local'));
    const local = await book();
    expect(local.cards).toHaveLength(2);
    expect(local.cards[0].fields.traits).toBe('auburn hair');
    const elsewhere = new FloorArtStore(storage.rootDir).wardrobe.list({ ...scope, chatSlot: 'other' });
    expect(elsewhere.cards).toHaveLength(1);
    expect(elsewhere.cards[0].fields.traits).toBe('old');
    const stale = await status();
    await call('saveCard', { revision: local.revision, card: { ...local.cards[0], enabled: false } });
    await expect(call('buildCharacter', { name: '米娅', revision: stale.revision })).rejects.toThrow(/已更新/);
    respond(archive.replace('auburn hair', 'brown hair'));
    await build();
    await vi.waitFor(async () => expect((await book()).cards[0].fields.traits).toBe('brown hair'));
    expect((await status()).archive).toBe('disabled');
    expect((await book()).cards[0].id).toBe(local.cards[0].id);
  });

  it('saves the selected name from a bilingual row, keeps outfit owners separate, and rejects alias collisions', async () => {
    const { book, build, status, call } = session();
    respond('{"characters":[{"zhName":"米娅娜","enName":"Mia","traits":"wrong"}]}');
    await build();
    await vi.waitFor(async () => expect((await status()).error).toMatch(/不符/));
    expect((await book()).cards).toHaveLength(0);
    respond(archive.replace('中文名称：米娅\n', '').replace('归属人：米娅', '归属人：Mia'));
    await build();
    await vi.waitFor(async () => expect((await status()).archive).toBe('local'));
    expect((await book()).cards[0].fields.zhName).toBe('米娅');
    respond(archive.replaceAll('米娅', '米娅娜').replace('Mia', 'Miana').replace('blue cloak', 'red cloak'));
    await build('米娅娜');
    await vi.waitFor(async () => expect((await status('米娅娜')).archive).toBe('local'));
    const saved = await book();
    expect(saved.cards).toHaveLength(4);
    expect(resolveWardrobe(facing, saved.cards)).toContain('blue cloak');
    expect(resolveWardrobe(facing.replace('Mia', 'Miana'), saved.cards)).toContain('red cloak');
    const waiting = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(waiting.promise);
    await build();
    expect((await book()).building).toBe(true);
    const actor = saved.cards[0];
    await call('saveCard', { revision: saved.revision, card: { ...actor, fields: { ...actor.fields, traits: 'manual' } } });
    waiting.resolve(Response.json({ choices: [{ message: { content: archive } }] }));
    await vi.waitFor(async () => expect((await book()).building).toBe(false));
    expect((await status()).error).toMatch(/变动/);
    expect((await book()).cards[0].fields.traits).toBe('manual');
  });

  it('refuses missing rows and mismatched or empty model results, and discards late writes after table changes or a slot switch', async () => {
    const { call, build, status, book, setRow, storage } = session();
    await expect(call('buildCharacter', { name: '米', revision: (await status()).revision })).rejects.toThrow(/找不到/);
    await expect(build('访客')).rejects.toThrow(/补充/);
    expect(fetch).not.toHaveBeenCalled();
    for (const wrong of [archive.replaceAll('米娅', '别的人').replaceAll('Mia', 'Other'),
      '{"characters":[{"zhName":"米娅"}]}', '<角色设计></角色设计>']) {
      respond(wrong);
      await build();
      await vi.waitFor(async () => expect((await status()).error).toBeTruthy());
      expect((await book()).cards).toEqual([]);
    }
    const waiting = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(waiting.promise);
    await build();
    setRow('新外观');
    waiting.resolve(Response.json({ choices: [{ message: { content: archive } }] }));
    await vi.waitFor(async () => expect((await status()).busy).toBeFalsy());
    expect((await book()).cards).toEqual([]);
    const delayed = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(delayed.promise);
    await build();
    storage.saveConfig({ activeChatSlots: { demo: 'other' } });
    delayed.resolve(Response.json({ choices: [{ message: { content: archive } }] }));
    await new Promise<void>(resolve => setImmediate(resolve));
    await expect(book()).rejects.toThrow(/存档/);
    storage.saveConfig({ activeChatSlots: {} });
    expect((await status()).error).toMatch(/存档/);
    expect((await book()).cards).toEqual([]);
  });
});

describe('reader actions', () => {
  it('accepts one complete floor batch, rejects stale retries and repairs only missing images', async () => {
    const {call,turn} = setup();
    const ref = 't:' + turn.turnId;
    const state = async () => (await call('open') as FloorArtDetail).summary!;
    const paint = vi.spyOn(renderer,'paint').mockImplementation(async (_settings, painter, _key, tags) => ({
      model:painter, seed:'7', ext:'png', width:1440, height:2048, prompt:tags, negative:'',
    }));
    const first = Promise.withResolvers<never>();
    paint.mockReturnValueOnce(first.promise);
    await expect(call('renderAll',{expectedVersion:0,redraw:false})).rejects.toThrow(/提示词/);
    respond(xml);
    await call('plan');
    await vi.waitFor(async()=>expect(await state()).toMatchObject({plans:2,batchRender:true}));
    const expectedVersion=(await state()).version;
    await expect(call('renderAll',{expectedVersion,redraw:true})).rejects.toThrow(/缺图/);
    await Promise.all([call('renderAll',{expectedVersion,redraw:false}),call('renderAll',{expectedVersion,redraw:false})]);
    expect((await state()).slots!.map(s=>s.state)).toEqual(['painting','queued']);
    expect(paint).toHaveBeenCalledTimes(1);
    first.reject(new Error('第一张暂时失败'));
    await vi.waitFor(async()=>expect((await state()).images).toBe(1));
    const partial=await state();
    expect(partial.slots![0].error).toContain('失败');
    expect(paint).toHaveBeenCalledTimes(2);
    await expect(call('renderAll',{expectedVersion,redraw:false})).rejects.toThrow(/已更新/);
    await call('renderAll',{expectedVersion:partial.version,redraw:false});
    await vi.waitFor(async()=>expect((await state()).images).toBe(2));
    const full=await state();
    expect(full.slots![1].latest).toBe(partial.slots![1].latest);
    await call('renderAll',{expectedVersion:full.version,redraw:false});
    expect(paint).toHaveBeenCalledTimes(3);
    await call('renderAll',{expectedVersion:full.version,redraw:true});
    await vi.waitFor(async()=>expect((await state()).images).toBe(4));
    expect(paint).toHaveBeenCalledTimes(5);
  });

  it('uses two separate planning actions and sends the selected inline scene directly to the configured renderer', async () => {
    const { call, storyLog, storage, turn } = setup();
    const ref = 't:' + turn.turnId;
    expect(await call('open', { ref: 'g:0' })).toMatchObject({ story: '开场白' });
    respond(archive);
    await call('build');
    await vi.waitFor(async () => expect(await call('wardrobe')).toMatchObject({ cards: [{ kind: 'character' }, { kind: 'outfit' }] }));
    const book = await call('wardrobe') as Wardrobe;
    const actor = book.cards[0];
    const painted = vi.spyOn(renderer, 'paint').mockImplementation(async (_settings, painter, _key, tags) => ({
      model: painter, seed: '3', ext: 'png', width: 1024, height: 1536, prompt: tags, negative: '',
    }));
    respond(placed);
    await call('plan');
    await vi.waitFor(async () => expect(await call('list', { refs: [ref] })).toMatchObject({ [ref]: { plans: 2 } }));
    expect(painted).not.toHaveBeenCalled();
    const sent = vi.mocked(fetch).mock.calls.map(([, options]) => JSON.parse(String(options?.body)).messages);
    expect(sent[0][0].content).toContain('<角色设计>');
    expect(sent[1][0].content).toContain('regex:');
    expect(JSON.parse(sent[1][1].content).可用角色及服装).toContain('米娅 | Mia');
    expect(JSON.stringify(sent)).not.toMatch(/private|secret|amber eyes/);
    const view = await call('open') as FloorArtDetail;
    const slots = view.summary!.slots!;
    expect(slots[0].anchor).toBe('海风吹过。');
    expect(slots[1].paragraph).toBe(1);
    expect(JSON.stringify(slots)).not.toContain('upperBody');
    await call('saveCard', { revision: book.revision, card: { ...actor, fields: { ...actor.fields, traits: 'new hair' } } });
    await call('render', { planId: slots[1].id });
    await vi.waitFor(async () => expect(await call('gallery')).toMatchObject([{ title: '帆影' }]));
    expect(painted).toHaveBeenCalledTimes(1);
    expect(painted.mock.calls[0][1]).toBe('comfyui');
    expect(painted.mock.calls[0][3]).toBe('ocean, new hair, braid, shoulders, long legs, hood, blue cloak, boots');
    respond(placed);
    await call('plan');
    await vi.waitFor(async () => {
      const summary = (await call('open') as FloorArtDetail).summary!;
      expect(summary.job).toBeUndefined();
      expect(summary.slots![1]).toMatchObject({ id: slots[1].id, latest: expect.any(String) });
    });
    expect(storyLog.readTurns('demo')).toEqual([turn]);
    await expect(call('plan', { expectedVersion: 0 })).rejects.toThrow(/已更新/);
    await expect(call('render', { planId: 'gone' })).rejects.toThrow(/位置/);
    await expect(call('open', { ref: 't:gone' })).rejects.toThrow(/撤回/);
    storage.saveConfig({ activeChatSlots: { demo: 'slot_123' } });
    await expect(call('wardrobe')).rejects.toThrow(/存档/);
    await expect(call('open')).rejects.toThrow(/存档/);
  });
  it('isolates failures, never leaks API keys, and never overwrites earlier plans on errors', async () => {
    const { call, turn } = setup();
    const ref = 't:' + turn.turnId;
    const response = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(response.promise);
    expect(await call('plan')).toMatchObject({ [ref]: { job: 'planning' } });
    await expect(call('build')).rejects.toThrow(/已有任务/);
    const payload = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(JSON.parse(payload.messages[1].content)).toEqual({ 剧情原文: '海风吹过。\n米娅：看，白帆！', 场景: '清晨 · 码头 · 晴', 构图要求: '' });
    expect(JSON.stringify(payload)).not.toMatch(/private|secret/);
    response.resolve(Response.json({ choices: [{ message: { content: xml } }] }));
    await vi.waitFor(async () => expect(await call('open')).toMatchObject({ record: { plans: parsePlans(xml, 2) } }));
    const result = await call('open') as FloorArtDetail;
    vi.mocked(fetch).mockResolvedValueOnce(new Response('test-planner-secret', { status: 401 }));
    await call('plan');
    await vi.waitFor(async () => expect(await call('open')).toMatchObject({ summary: { error: expect.stringContaining('401') } }));
    const next = await call('open') as FloorArtDetail;
    expect(next.record.plans).toEqual(result.record.plans);
    expect(JSON.stringify(next)).not.toMatch(/secret|private/);
  });
  it('discards a result arriving after its source changed', async () => {
    const { call, storyLog, turn } = setup();
    const response = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(response.promise);
    await call('build');
    storyLog.replaceTurns('demo', [{ ...turn, displayNarrative: '新正文。' }]);
    response.resolve(Response.json({ choices: [{ message: { content: archive } }] }));
    await vi.waitFor(async () => expect(await call('open')).toMatchObject({ summary: { error: expect.stringContaining('正文已更新') } }));
    expect((await call('wardrobe') as Wardrobe).cards).toEqual([]);
  });
});
