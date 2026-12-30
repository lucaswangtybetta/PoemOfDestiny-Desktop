import { z } from 'zod';
import { CARD_AVATAR_RESPONSE_BUDGET, CARD_LIBRARY_PAGE_SIZE } from '../../core/card-library.js';
import { withHelperScriptIds } from '../../core/helper-scripts.js';
import { resolveStoryKey } from '../../core/story-log.js';
import { clearTurnHandoff } from '../../core/story-turn-handoff.js';
import { toTavernRegex } from '../../core/tavern-helper-compat.js';
import { createDefaultState } from '../../core/types.js';
import { embeddedWorldInfoIndex, helperContentHash, isHtmlBeautifyRegex } from './asset-metadata.js';
import { DEFAULT_SESSION_ID, getActiveStoryKey, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<
  ActionContext,
  'registerAppAction' | 'storage' | 'buildBootstrapPayload' | 'syncAppResourceMetadata' | 'syncSessionToStoryKey'
>;

export function registerCardActions(deps: Dependencies) {
  const {
    registerAppAction,
    storage,
    buildBootstrapPayload,
    syncAppResourceMetadata,
    syncSessionToStoryKey,
  } = deps;

  registerAppAction(
    'story_app_card_avatars',
    {
      title: 'Get Character Card Thumbnails',
      description: 'Fetch bounded thumbnails for the character cards visible on the current library page.',
      inputSchema: { ids: z.array(z.string().max(256)).max(CARD_LIBRARY_PAGE_SIZE) },
      _meta: APP_ONLY_META,
    },
    ({ ids }) => {
      const avatars: Array<{ id: string; dataUrl: string }> = [];
      let remainingBudget = CARD_AVATAR_RESPONSE_BUDGET;
      for (const id of new Set(ids)) {
        const card = storage.getCard(id);
        const dataUrl = card?.avatarDataUrl;
        if (card?.id !== id || !dataUrl || dataUrl.length > remainingBudget ||
            !/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(dataUrl)) continue;
        avatars.push({ id, dataUrl });
        remainingBudget -= dataUrl.length;
      }
      return { content: [], structuredContent: { avatars } };
    },
  );

  registerAppAction(
    'story_app_card_favorites',
    {
      title: 'Read or Update Character Card Favorites',
      description: 'Read the favorites shelf, or set the favorite flag for one character card.',
      inputSchema: { change: z.object({ id: z.string().max(256), favorite: z.boolean() }).optional() },
      _meta: APP_ONLY_META,
    },
    ({ change }) => ({
      content: [],
      structuredContent: {
        favoriteIds: change
          ? storage.setCardFavorite(change.id, change.favorite)
          : storage.listCardFavoriteIds(),
      },
    }),
  );

  registerAppAction(
    'story_app_get_card_frontend',
    {
      title: 'Get Active Card Frontend Assets',
      description: 'Fetch the active card HTML status-bar regexes, tavern_helper scripts, worldbook snapshots, and custom extensions for the side-pane TavernHelper shim.',
      inputSchema: {
        cardId: z.string().optional(),
        skipScriptIds: z.array(z.string()).optional(),
        skipScriptHashes: z.record(z.string(), z.string()).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ cardId, skipScriptIds, skipScriptHashes }) => {
      const config = storage.getConfig();
      const explicitCardId = cardId !== undefined;
      const id = explicitCardId ? cardId : config.activeCardId;
      const card = id ? storage.getCard(id) : null;
      const activePreset = config.activePresetId ? storage.getPreset(config.activePresetId) : null;
      const globalHelpers = storage.getGlobalHelperScripts();
      const allPresets = storage.listPresets();
      const globalRegexes = storage.getGlobalRegexScripts().map((r, i) => toTavernRegex(r, i));
      if (!card && (explicitCardId || Boolean(id) || (!activePreset && globalHelpers.length === 0))) {
        return {
          content: [{ type: 'text', text: explicitCardId ? `card not found: ${cardId}` : 'no active card' }],
          structuredContent: {
            htmlTemplates: [],
            helperScripts: [],
            customExtensions: {},
            worldbookNames: [],
            charWorldbookName: null,
            presetNames: allPresets.map((p) => p.name),
            activePresetName: null,
            activePresetData: null,
            globalRegexes,
            presetRegexes: [],
            charRegexes: [],
          },
        };
      }
      const htmlTemplates = (card?.regexScripts ?? [])
        .filter((r) => !r.disabled && isHtmlBeautifyRegex(r.replaceString))
        .map((r) => ({
          name: r.scriptName,
          findRegex: r.findRegex,
          html: r.replaceString
            // A standalone preview has no regex match to supply the retained prose ($1).
            .replace(/^\s*(?:\$(?:\d+|&)\s*)+(?=```|<!doctype\b|<html\b)/i, '')
            .replace(/^\s*```(?:html)?\s*/i, '')
            .replace(/\s*```\s*$/i, ''),
        }));

      const skipSet = new Set(Array.isArray(skipScriptIds) ? skipScriptIds : []);
      const hasHashMap = skipScriptHashes !== undefined;
      const helperScripts = withHelperScriptIds([
        ...globalHelpers.map((s) => ({ ...s, source: 'global' as const })),
        ...(activePreset?.tavernHelperScripts ?? []).map((s) => ({ ...s, source: 'preset' as const })),
        ...(card?.tavernHelperScripts ?? []).map((s) => ({ ...s, source: 'card' as const })),
      ])
        .filter((script) => script.enabled)
        .map((script) => {
          const contentHash = helperContentHash(script.content);
          const shouldOmit = hasHashMap
            ? skipScriptHashes[script.id] === contentHash
            : skipSet.has(script.id);
          return shouldOmit
            ? { ...script, content: '', omittedContent: true, contentHash }
            : { ...script, contentHash };
        });

      // Send only lightweight worldbook names at bootstrap; full entries are fetched on-demand via
      // `story_app_get_worldbook` so huge worldbooks are never truncated or bloat startup payloads.
      const worldbookNames: string[] = [];
      if (card?.embeddedLorebook?.name) {
        worldbookNames.push(card.embeddedLorebook.name);
      }
      const globalWorldbookNames: string[] = [];
      for (const lbId of config.activeLorebookIds) {
        const lb = storage.getLorebook(lbId);
        if (lb?.name) {
          if (!globalWorldbookNames.includes(lb.name)) globalWorldbookNames.push(lb.name);
          if (!worldbookNames.includes(lb.name)) worldbookNames.push(lb.name);
        }
      }
      const activeSlotFe = config.activeChatSlots?.[card?.id || 'default'] || 'default';
      const storyKeyFe = resolveStoryKey(card?.id || 'default', activeSlotFe);
      const chatBookIdFe = config.chatLorebookIdsByStoryKey?.[storyKeyFe];
      const chatWorldbookName = chatBookIdFe
        ? (storage.listLorebooks().find((b) => b.id === chatBookIdFe || b.name === chatBookIdFe)?.name ?? null)
        : null;
      if (chatWorldbookName && !worldbookNames.includes(chatWorldbookName)) {
        worldbookNames.push(chatWorldbookName);
      }
      for (const lb of storage.listLorebooks()) {
        if (lb.name && !worldbookNames.includes(lb.name)) {
          worldbookNames.push(lb.name);
        }
      }

      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          cardId: card?.id ?? '',
          cardName: card?.name ?? 'Character',
          presetId: activePreset?.id ?? null,
          htmlTemplates,
          helperScripts,
          customExtensions: card?.customExtensions ?? {},
          worldbookNames,
          globalWorldbookNames,
          chatWorldbookName,
          lorebookSettings: config.lorebookSettings ?? {},
          charWorldbookName: card?.embeddedLorebook?.name ?? null,
          presetNames: allPresets.map((p) => p.name),
          activePresetName: activePreset?.name ?? null,
          activePresetData: null,
          globalRegexes,
          presetRegexes: (activePreset?.regexScripts ?? []).map((r, i) => toTavernRegex(r, i)),
          charRegexes: (card?.regexScripts ?? []).map((r, i) => toTavernRegex(r, i)),
          charData: card ? {
            name: card.name,
            avatar: card.avatar,
            description: card.description,
            personality: card.personality,
            scenario: card.scenario,
            first_mes: card.firstMessage,
            tags: card.tags,
          } : undefined,
        },
      };
    },
  );

  registerAppAction(
    'story_app_toggle_card_regex',
    {
      title: 'Toggle Character Card Regex Script',
      description: 'Enable or disable a regex script inside a character card.',
      inputSchema: {
        cardId: z.string(),
        index: z.number().int().nonnegative(),
        disabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ cardId, index, disabled }) => {
      const card = storage.getCard(cardId);
      if (!card) throw new Error(`Card not found: ${cardId}`);
      if (!card.regexScripts || index < 0 || index >= card.regexScripts.length) {
        throw new Error(`Card regex index out of range: ${index}`);
      }
      const nextRegexes = card.regexScripts.map((r, i) => (i === index ? { ...r, disabled } : r));
      storage.saveCard({ ...card, regexScripts: nextRegexes });
      return {
        content: [{ type: 'text', text: 'card regex toggled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_toggle_card_helper',
    {
      title: 'Toggle Character Card Helper Script',
      description: 'Enable or disable a helper script inside a character card.',
      inputSchema: {
        cardId: z.string(),
        index: z.number().int().nonnegative(),
        enabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ cardId, index, enabled }) => {
      const card = storage.getCard(cardId);
      if (!card) throw new Error(`Card not found: ${cardId}`);
      if (!card.tavernHelperScripts || index < 0 || index >= card.tavernHelperScripts.length) {
        throw new Error(`Card helper script index out of range: ${index}`);
      }
      const nextHelpers = card.tavernHelperScripts.map((s, i) => (i === index ? { ...s, enabled } : s));
      storage.saveCard({ ...card, tavernHelperScripts: nextHelpers });
      return {
        content: [{ type: 'text', text: 'card helper script toggled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_toggle_card_lore_entry',
    {
      title: 'Toggle Embedded Card Lorebook Entry',
      description: 'Enable or disable a single entry inside a character card embedded lorebook.',
      inputSchema: {
        cardId: z.string(),
        uid: z.string().optional(),
        entryKey: z.string().optional(),
        enabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ cardId, uid, entryKey, enabled }) => {
      const card = storage.getCard(cardId);
      if (!card || !card.embeddedLorebook) throw new Error(`Embedded lorebook not found for card: ${cardId}`);
      if (entryKey === undefined && uid === undefined) throw new Error('请提供条目键或 UID');
      const book = card.embeddedLorebook;
      if (entryKey !== undefined && card.id !== cardId) throw new Error('找不到角色卡');
      const entry = entryKey === undefined
        ? book.entries.find(e => e.uid === uid)
        : book.entries[embeddedWorldInfoIndex(book, entryKey)];
      if (entry) {
        entry.enabled = enabled;
        storage.saveCard(card);
      }
      return {
        content: [{ type: 'text', text: 'embedded lore entry toggled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_delete_asset',
    {
      title: 'Delete Tavern Asset',
      description: 'Delete a card, preset, or lorebook by id.',
      inputSchema: {
        kind: z.enum(['card', 'preset', 'lorebook']),
        id: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ kind, id }) => {
      const prevCardId = storage.getConfig().activeCardId;
      if (kind === 'card') {
        storage.deleteCard(id);
        if (prevCardId === id) {
          const session = storage.getSession(DEFAULT_SESSION_ID);
          session.statData = {};
          session.state = createDefaultState();
          session.latestOptions = [];
          session.storyContextEpoch = (session.storyContextEpoch ?? 0) + 1;
          clearTurnHandoff(session);
          storage.saveSession(session);
        }
      }
      if (kind === 'preset') storage.deletePreset(id);
      if (kind === 'lorebook') storage.deleteLorebook(id);
      syncAppResourceMetadata();
      return {
        content: [{ type: 'text', text: 'deleted' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_switch_character_by_name',
    {
      title: 'Switch Active Character Card by Name',
      description: 'Supports /go <charName> slash command from helper scripts.',
      inputSchema: {
        name: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name }) => {
      const needle = name.trim().toLowerCase();
      if (!needle) {
        return { content: [{ type: 'text', text: 'empty character name' }], structuredContent: { ok: false, error: '角色名称不能为空' } };
      }
      const cards = storage.listCards();
      const matched =
        cards.find((c) => c.id.toLowerCase() === needle || c.name.toLowerCase() === needle) ??
        cards.find((c) => c.name.toLowerCase().includes(needle));
      if (!matched) {
        return { content: [{ type: 'text', text: `character not found: ${name}` }], structuredContent: { ok: false, error: `找不到角色卡: ${name}` } };
      }
      const nextConfig = storage.saveConfig({ activeCardId: matched.id });
      syncSessionToStoryKey(nextConfig, getActiveStoryKey(nextConfig));
      return {
        content: [{ type: 'text', text: `switched to ${matched.name}` }],
        structuredContent: { ok: true, cardId: matched.id, cardName: matched.name },
      };
    },
  );

  registerAppAction(
    'story_app_merge_card_attributes',
    {
      title: 'Merge Character Card Attributes',
      description: 'Backends SillyTavern /api/characters/merge-attributes for active character cards.',
      inputSchema: {
        cardId: z.string().optional(),
        patch: z.record(z.string(), z.unknown()),
      },
      _meta: APP_ONLY_META,
    },
    async ({ cardId, patch }) => {
      const cfg = storage.getConfig();
      const targetId = cardId || cfg.activeCardId;
      if (!targetId) return { isError: true, content: [{ type: 'text', text: '当前未选中角色卡' }] };
      const card = storage.getCard(targetId);
      if (!card) return { isError: true, content: [{ type: 'text', text: `找不到角色卡: ${targetId}` }] };
      const nextCard = { ...card };
      const dataObj = (patch.data && typeof patch.data === 'object' ? patch.data : patch) as Record<string, unknown>;
      if (typeof dataObj.description === 'string') nextCard.description = dataObj.description;
      if (typeof dataObj.personality === 'string') nextCard.personality = dataObj.personality;
      if (typeof dataObj.scenario === 'string') nextCard.scenario = dataObj.scenario;
      if (typeof dataObj.first_mes === 'string') nextCard.firstMessage = dataObj.first_mes;
      if (Array.isArray(dataObj.alternate_greetings)) nextCard.alternateGreetings = dataObj.alternate_greetings.map(String);
      if (dataObj.extensions && typeof dataObj.extensions === 'object' && !Array.isArray(dataObj.extensions)) {
        const extPatch = dataObj.extensions as Record<string, unknown>;
        const filtered = Object.fromEntries(
          Object.entries(extPatch).filter(([k]) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && k !== 'regex_scripts' && k !== 'tavern_helper'),
        );
        nextCard.customExtensions = { ...(nextCard.customExtensions ?? {}), ...filtered };
      }
      storage.saveCard(nextCard);
      return {
        content: [{ type: 'text', text: `merged attributes on ${nextCard.name}` }],
        structuredContent: { ok: true, cardId: nextCard.id },
      };
    },
  );
}
