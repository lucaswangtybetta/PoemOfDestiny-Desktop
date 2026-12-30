// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { z } from 'zod';
import { APP_ONLY_META } from './registry.js';
import { savedSheets, type SheetRef } from '../../core/character-sheet.js';
import { DEFAULT_SESSION_ID, getActiveStoryKey, type ActionContext } from './context.js';
import { artConfig, comfyUrl, keyInput, outputId, settingsSchema, workflowPath } from '../illustration/settings.js';
import { illustrationSource, visibleArtText } from '../illustration/planner.js';
import { artModels } from '../illustration/model-catalog.js';
import { FloorArtStore } from '../illustration/store.js';
import { ArtLibrary } from '../illustration/gallery.js';
import { sequence } from '../illustration/sequences.js';
import { discoverComfy } from '../illustration/comfy/discover.js';
import { listWorkflows } from '../illustration/comfy/client.js';
import { inspectWorkflow } from '../illustration/comfy/workflow.js';

const ref = z.string().max(300).regex(/^(?:t:.+|g:\d+)$/);
const scope = { cardId: z.string().min(1), chatSlot: z.string().min(1) };
const floor = { ...scope, ref };
const archiveEdit = {
  ...scope, revision: z.string().length(64),
};
const card = z.object({
  id: z.string().uuid().optional(), kind: z.enum(['character', 'outfit']),
  fields: z.record(z.string(), z.string().max(1200)), enabled: z.boolean(), global: z.boolean(),
});
const snapshot = { ...floor, expectedVersion: z.number().int().nonnegative().optional() };
const actor = { ...archiveEdit, name: z.string().trim().min(1).max(96), player: z.boolean().default(false) };
const sheet = z.object({ ref, name: actor.name });
const removeChoice = z.discriminatedUnion('rule', [
  z.object({ rule: z.literal('selected'), ids: z.array(z.string().uuid()).min(1).max(1000) }),
  z.object({ rule: z.literal('before24h') }),
  z.object({ rule: z.literal('keep10') }),
]);
const request = z.discriminatedUnion('op', [
  z.object({ op: z.literal('settings') }),
  z.object({ op: z.literal('sequence'), mode: z.enum(['prompt', 'builder']) }),
  z.object({ op: z.literal('save'), settings: settingsSchema, keys: keyInput }),
  z.object({ op: z.literal('reset') }),
  z.object({ op: z.literal('comfyDiscover'), url: comfyUrl.optional() }),
  z.object({ op: z.literal('comfyList'), url: comfyUrl, discover: z.boolean().default(false) }),
  z.object({ op: z.literal('comfyInspect'), url: comfyUrl, path: workflowPath, output: outputId.optional() }),
  z.object({ op: z.literal('models'), settings: settingsSchema, keys: keyInput }),
  z.object({ op: z.literal('catalog'), name: z.enum(['planner', 'novelai']),
    baseUrl: settingsSchema.shape.planner.shape.baseUrl, key: keyInput.shape.planner }),
  z.object({ op: z.literal('list'), ...scope, refs: z.array(ref).max(250) }),
  z.object({ op: z.literal('open'), ...floor }),
  z.object({ op: z.literal('asset'), ...floor, id: z.string().uuid(), thumb: z.boolean() }),
  z.object({ op: z.literal('plan'), ...snapshot }),
  z.object({ op: z.literal('build'), ...snapshot }),
  z.object({ op: z.literal('render'), ...floor, planId: z.string().min(1).max(80) }),
  z.object({ op: z.literal('renderAll'), ...floor, expectedVersion: z.number().int().nonnegative(), redraw: z.boolean() }),
  z.object({ op: z.literal('gallery'), ...floor }),
  z.object({ op: z.literal('wardrobe'), ...scope }),
  z.object({ op: z.literal('chatCharacters'), ...scope }),
  z.object({ op: z.literal('sheetCharacters'), ...scope, sheets: z.array(sheet).min(1).max(100) }),
  z.object({ op: z.literal('buildCharacter'), ...actor, sheet: sheet.optional() }),
  z.object({ op: z.literal('portraitRoster'), ...scope }),
  z.object({ op: z.literal('saveHeroProfile'), ...archiveEdit, name: actor.name, fields: z.record(z.string(), z.string().max(1200)) }),
  z.object({ op: z.literal('renderAvatar'), ...actor }),
  z.object({ op: z.literal('imageLibrary'), ...scope }),
  z.object({ op: z.literal('libraryAsset'), ...scope, group: z.string().regex(/^[0-9a-f]{64}$/), id: z.string().uuid(), thumb: z.boolean() }),
  z.object({ op: z.literal('deleteImages'), ...archiveEdit, asOf: z.number().int().positive(), choice: removeChoice }),
  z.object({ op: z.literal('saveCard'), ...archiveEdit, card }),
  z.object({ op: z.literal('removeCard'), ...archiveEdit, id: z.string().uuid() }),
]);

export function registerIllustrationActions({ registerAppAction, storage, storyLog }:
    Pick<ActionContext, 'registerAppAction' | 'storage' | 'storyLog'>) {
  const root = storage.rootDir;
  const store = new FloorArtStore(root);
  const library = new ArtLibrary(root);
  const { characters } = store;

  async function handle(input: z.infer<typeof request>) {
    if (input.op === 'sequence') return sequence(input.mode);
    if (input.op === 'settings') return artConfig(root).profile;
    if (input.op === 'reset') return artConfig(root, 'reset').profile;
    if (input.op === 'save') return artConfig(root, input).profile;
    if (input.op === 'comfyDiscover') return discoverComfy(input.url);
    if (input.op === 'comfyList') return listWorkflows(input.url, input.discover);
    if (input.op === 'comfyInspect') return inspectWorkflow(input.url, input.path, input.output);
    if (input.op === 'models' || input.op === 'catalog') {
      const { profile, keys } = artConfig(root);
      const name = input.op === 'models' ? 'planner' : input.name;
      const base = input.op === 'models' ? input.settings.planner.baseUrl : input.baseUrl;
      const supplied = input.op === 'models' ? input.keys.planner : input.key;
      const same = base.replace(/\/+$/, '') === profile.settings[name].baseUrl.replace(/\/+$/, '');
      return artModels(name, base, supplied ?? (same ? keys[name] : ''));
    }

    const { cardId, chatSlot } = input;
    const active = () => {
      const config = storage.getConfig();
      if (config.activeCardId !== cardId || (config.activeChatSlots?.[cardId] || 'default') !== chatSlot) {
        throw new Error('已切换角色卡或存档，请重新打开。');
      }
      return config;
    };
    const config = active();
    const target = { cardId, chatSlot };
    if (input.op === 'imageLibrary') return library.list(target);
    if (input.op === 'libraryAsset') return library.asset(target, input, input.thumb);
    if (input.op === 'deleteImages') return library.remove(target, input.choice, input.revision, input.asOf);
    const storyKey = getActiveStoryKey(config);
    // A batch may contain multiple characters from one floor and multiple
    // floors from the same story. The cache lives only for that single read.
    function floors() {
      let turns: Map<string, ReturnType<typeof storyLog.readTurns>[number]> | undefined;
      return (id: string) => {
        if (id.startsWith('g:')) {
          const index = storage.getConfig().activeGreetingIndices?.[storyKey] ?? 0;
          const card = storage.getCard(cardId);
          const text = card && index === Number(id.slice(2)) ? [card.firstMessage, ...(card.alternateGreetings ?? [])][index] : undefined;
          if (card && text !== undefined) return { index: 0, text: text
            .replace(/\{\{char\}\}|<char>/gi, card.name)
            .replace(/\{\{user\}\}|<user>/gi, config.userName || 'User') };
        } else {
          turns ??= new Map(storyLog.readTurns(storyKey).map(turn => [turn.turnId, turn]));
          const turn = turns.get(id.slice(2));
          if (turn && !turn.userOnly) return { index: turn.index, text: turn.displayNarrative ?? turn.narrative };
        }
        throw new Error('本楼已被切换或撤回，请重新选择。');
      };
    }
    if (input.op === 'chatCharacters' || input.op === 'sheetCharacters' || input.op === 'buildCharacter' ||
        input.op === 'portraitRoster' || input.op === 'renderAvatar' || input.op === 'saveHeroProfile') {
      const table = () => {
        const now = active();
        return { stat: storage.getSession(DEFAULT_SESSION_ID).statData ?? {},
          player: { name: now.userName || '主角' } };
      };
      function sheetReader() {
        const base = table();
        const floor = floors();
        const cache = new Map<string, ReturnType<typeof savedSheets>>();
        return ({ ref, name }: SheetRef) => {
          let rows = cache.get(ref);
          if (!rows) cache.set(ref, rows = savedSheets(visibleArtText(floor(ref).text)));
          const data = rows.get(name);
          if (data === null) throw new Error('本楼有同名角色卡，请先核对姓名。');
          if (!data) throw new Error('当前楼层找不到这张角色卡，请刷新后重试。');
          return { ...base, sheet: { name, data } };
        };
      }
      if (input.op === 'sheetCharacters') {
        const lookup = sheetReader();
        const cards = store.wardrobe.list(target).cards;
        return input.sheets.map(item => {
          try { return characters.list(target, () => lookup(item), cards)[0]; }
          catch (e) {
            return { name: item.name, conflict: true, revision: '',
              error: e instanceof Error && !('code' in e) ? e.message : '读取角色档案失败，请刷新后重试。' };
          }
        });
      }
      const selected = input.op === 'buildCharacter' && input.sheet;
      // Always resolve the saved sheet again after the model returns. Edits,
      // deletion, or a save switch during generation must cancel the write.
      const read = () => selected ? sheetReader()(selected) : table();
      if (input.op === 'saveHeroProfile') {
        if (store.portraitStatus(target, { name: input.name, player: true })?.state)
          throw new Error('正在生成主角头像，请完成后再保存。');
        characters.saveHero(target, input.name, input.revision, input.fields, read);
        return characters.list(target, read).find(row => row.player);
      }
      if (input.op === 'buildCharacter') {
        const { profile, keys } = artConfig(root);
        if (store.portraitStatus(target, input)?.state) throw new Error('该角色正在生成头像，请稍候。');
        characters.build(target, input.name, input.revision, read, profile.settings.planner, keys.planner, input.player);
      }
      if (input.op === 'chatCharacters' || input.op === 'buildCharacter')
        return characters.list(target, read).filter(row => !row.player);
      const { profile: { settings }, keys } = artConfig(root);
      if (input.op === 'renderAvatar') {
        store.paintPortrait(target, input.name, input.player, settings,
          settings.painter === 'novelai' ? keys.novelai : '',
          () => characters.portraitTags(target, input.name, input.player, input.revision, read));
      }
      const people = characters.list(target, read).map(row => ({ ...row, portrait: store.portraitStatus(target, row) }));
      return { people, painter: settings.painter };
    }
    if (input.op === 'list') return store.list(target, input.refs);
    if (input.op === 'wardrobe') return { ...store.wardrobe.list(target), building: characters.building(target) };
    if (input.op === 'saveCard') return store.wardrobe.edit(target, input.revision, input.card);
    if (input.op === 'removeCard') return store.wardrobe.edit(target, input.revision, { remove: input.id });
    const id = input.ref;
    if (input.op === 'asset') return store.asset(target, id, input.id, input.thumb);
    if (input.op === 'gallery') return store.record(target, id).images.map(({ id, title, width, height, seed, painter, model, created }) =>
      ({ id, title, width, height, seed, painter, model, created }));
    function readFloor() {
      const { index, text } = floors()(id);
      return { index, ...illustrationSource(text) };
    }
    const source = readFloor();
    const { profile, keys } = artConfig(root);
    if (input.op === 'open') return { ...source, record: store.record(target, id), profile, summary: store.list(target, [id])[id] };
    if (input.op !== 'render' && input.op !== 'renderAll' && input.expectedVersion !== undefined && (store.list(target, [id])[id]?.version ?? 0) !== input.expectedVersion) {
      throw new Error('本楼的插图已更新，请重新读取后再操作。');
    }
    const request = { ...source, settings: profile.settings,
      key: input.op === 'render' || input.op === 'renderAll' ? (profile.settings.painter === 'novelai' ? keys.novelai : '') : keys.planner,
      checkSource() {
        if (source.sourceHash !== readFloor().sourceHash) throw new Error('楼层正文已更新，请重新获取生图提示词。');
      },
    };
    if (input.op === 'plan') store.plan(target, id, request);
    else if (input.op === 'build') store.build(target, id, request);
    else if (input.op === 'renderAll') store.paintAll(target, id, input.expectedVersion, input.redraw, request);
    else store.paint(target, id, input.planId, request);
    return store.list(target, [id]);
  }

  registerAppAction('story_app_floor_art', {
    title: '本机酒馆 · 楼层生图', _meta: APP_ONLY_META, inputSchema: { request },
  }, async ({ request }) => {
    try { return { content: [], structuredContent: { result: await handle(request) } }; }
    catch (error) {
      const text = error instanceof Error && !('code' in error) && !(error instanceof z.ZodError)
        ? error.message : '生图请求失败，请检查参数或存储目录。';
      return { isError: true, content: [{ type: 'text' as const, text }] };
    }
  });
  return store;
}
