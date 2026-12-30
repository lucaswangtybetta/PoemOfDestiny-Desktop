import { z } from 'zod';
import { mergeReplacedCharacterCard } from '../../core/card-library.js';
import { addCardMediaOrigins, parseCharacterCardJson, parseCharacterCardPng } from '../../core/card-parser.js';
import { parseLorebookJson } from '../../core/lorebook-engine.js';
import { parsePresetJson } from '../../core/preset-parser.js';
import { parseSillyTavernChatJsonl } from '../../core/st-chat-importer.js';
import { resolveStoryKey } from '../../core/story-log.js';
import type { CharacterCard, TavernConfig } from '../../core/types.js';
import { clearAllLeases } from '../../core/writer-lease.js';
import { DEFAULT_SESSION_ID, getActiveStoryKey, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';
import { assertJsonTextByteLimit, parseJsonText, type ConsumeUpload } from './uploads.js';

type Dependencies = Pick<
  ActionContext,
  'registerAppAction' | 'storage' | 'storyLog' | 'buildBootstrapPayload' | 'importBootstrapPayload' | 'syncSessionToStoryKey' | 'ensureEjsReadyForActiveOpening'
>;

export function registerImportActions(deps: Dependencies, consumeUploadPayload: ConsumeUpload) {
  const {
    registerAppAction,
    storage,
    storyLog,
    buildBootstrapPayload,
    importBootstrapPayload,
    syncSessionToStoryKey,
    ensureEjsReadyForActiveOpening,
  } = deps;

  registerAppAction(
    'story_app_import_card',
    {
      title: 'Import Character Card',
      description: 'Import or in-place replace a Character Card PNG or JSON character card (supports direct JSON, base64, or chunked uploadId).',
      inputSchema: {
        filename: z.string(),
        contentBase64: z.string().optional(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        avatarDataUrl: z.string().optional(),
        isPng: z.boolean().optional(),
        setActive: z.boolean().optional(),
        replaceCardId: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ filename, contentBase64, jsonText, uploadId, avatarDataUrl, isPng, setActive, replaceCardId }) => {
      const trimmedReplaceId = replaceCardId?.trim();
      const existingCard = trimmedReplaceId ? storage.getCard(trimmedReplaceId) : null;
      if (trimmedReplaceId && !existingCard) {
        throw new Error(`Character card not found: ${trimmedReplaceId}`);
      }

      const fallbackName = filename.replace(/\.(png|json)$/i, '');
      let card: CharacterCard;
      if (uploadId || jsonText !== undefined) {
        const resolvedJson = uploadId ? consumeUploadPayload(uploadId) : jsonText!;
        card = parseCharacterCardJson(parseJsonText(resolvedJson), {
          fallbackName,
          avatarDataUrl,
        });
      } else if (contentBase64) {
        const buf = Buffer.from(contentBase64, 'base64');
        card = isPng
          ? parseCharacterCardPng(buf, fallbackName)
          : parseCharacterCardJson(parseJsonText(buf.toString('utf8')), { fallbackName, avatarDataUrl });
      } else {
        throw new Error('Missing card payload (expected jsonText, uploadId, or contentBase64)');
      }

      if (existingCard) {
        card = mergeReplacedCharacterCard(existingCard, card);
      }

      storage.saveCard(card);
      if (existingCard) {
        const cfg = storage.getConfig();
        if (cfg.activeCardId === card.id) {
          const shared = storage.getSession(DEFAULT_SESSION_ID);
          clearAllLeases(shared);
          storage.saveSession(shared);
          syncSessionToStoryKey(cfg, getActiveStoryKey(cfg));
        }
      } else if (setActive !== false) {
        const cfg = storage.saveConfig({ activeCardId: card.id });
        syncSessionToStoryKey(cfg, getActiveStoryKey(cfg));
      }
      await ensureEjsReadyForActiveOpening();
      return {
        content: [{ type: 'text', text: existingCard ? `Updated card ${card.name}` : `Imported card ${card.name}` }],
        structuredContent: importBootstrapPayload(card),
      };
    },
  );

  registerAppAction(
    'story_app_import_preset',
    {
      title: 'Import Community Preset',
      description: 'Import a Character Card Chat Completion Preset JSON.',
      inputSchema: {
        filename: z.string(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        setActive: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ filename, jsonText, uploadId, setActive }) => {
      const resolvedJson = uploadId ? consumeUploadPayload(uploadId) : jsonText;
      if (!resolvedJson) throw new Error('Missing preset payload');
      const raw = parseJsonText(resolvedJson);
      const name = filename.replace(/\.json$/i, '');
      const preset = parsePresetJson(raw, { name });
      storage.savePreset(preset);
      if (setActive !== false) {
        storage.saveConfig({ activePresetId: preset.id });
      }
      return {
        content: [{ type: 'text', text: `Imported preset ${preset.name}` }],
        structuredContent: importBootstrapPayload(preset),
      };
    },
  );

  registerAppAction(
    'story_app_import_lorebook',
    {
      title: 'Import World Info Lorebook',
      description: 'Import a Character Card World Info JSON.',
      inputSchema: {
        filename: z.string(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        activate: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ filename, jsonText, uploadId, activate }) => {
      const resolvedJson = uploadId ? consumeUploadPayload(uploadId) : jsonText;
      if (!resolvedJson) throw new Error('Missing lorebook payload');
      const raw = parseJsonText(resolvedJson);
      const name = filename.replace(/\.json$/i, '');
      const book = parseLorebookJson(raw, name);
      storage.saveLorebook(book);
      const origins = new Set<string>();
      addCardMediaOrigins(book, undefined, origins);
      if (activate !== false) {
        const cfg = storage.getConfig();
        if (!cfg.activeLorebookIds.includes(book.id)) {
          storage.saveConfig({ activeLorebookIds: [...cfg.activeLorebookIds, book.id] });
        }
      }
      return {
        content: [{ type: 'text', text: `Imported lorebook ${book.name}` }],
        structuredContent: importBootstrapPayload({ resourceOrigins: Array.from(origins) }),
      };
    },
  );

  registerAppAction(
    'story_app_import_chat_history',
    {
      title: 'Import SillyTavern Chat History',
      description:
        'Import a SillyTavern .jsonl chat export into the active character card (reuses current empty slot or creates a new playthrough slot so existing chats are never overwritten).',
      inputSchema: {
        filename: z.string(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        cardId: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ filename, jsonText, uploadId, cardId }) => {
      const config = storage.getConfig();
      const targetCardId = cardId || config.activeCardId;
      if (!targetCardId) {
        throw new Error('No active character card. Please select or import a character card first.');
      }
      const card = storage.getCard(targetCardId);
      if (!card) {
        throw new Error(`Card not found: ${targetCardId}`);
      }
      const rawText = uploadId
        ? consumeUploadPayload(uploadId)
        : jsonText !== undefined
          ? assertJsonTextByteLimit(jsonText)
          : undefined;
      if (!rawText) {
        throw new Error('Missing chat history payload (expected jsonText or uploadId).');
      }

      const greetings = [card.firstMessage, ...(card.alternateGreetings ?? [])];
      const parsed = parseSillyTavernChatJsonl(rawText, { greetings, fallbackUserName: config.userName || 'User' });

      const currentSlotId = config.activeChatSlots?.[targetCardId] || 'default';
      const currentStoryKey = resolveStoryKey(targetCardId, currentSlotId);
      const currentCount = storyLog.countTurns(currentStoryKey);
      const hasPendingSwipe = Boolean(storyLog.pendingSwipe(currentStoryKey, currentCount === 0 ? [] : storyLog.readTurns(currentStoryKey)));

      let slotId = currentSlotId;
      let storyKey = currentStoryKey;
      if (currentCount > 0 || hasPendingSwipe) {
        const created = storyLog.createSlot(targetCardId);
        slotId = created.slotId;
        storyKey = created.storyKey;
      }

      storyLog.replaceTurns(storyKey, parsed.turns.map(turn => ({
        ...turn, userName: turn.userName || parsed.userName || config.userName || 'User',
      })), parsed.replyChoices);
      // Reset old TableDB snapshots on this replaced slot so unrelated snapshots never contaminate imported history
      storage.deleteStoryTableDatabase(storyKey);

      const nextPatch: Partial<TavernConfig> = {
        activeCardId: targetCardId,
        activeChatSlots: {
          ...(config.activeChatSlots ?? {}),
          [targetCardId]: slotId,
        },
      };
      if (parsed.greetingIndex !== undefined) {
        nextPatch.activeGreetingIndices = {
          ...(config.activeGreetingIndices ?? {}),
          [storyKey]: parsed.greetingIndex,
        };
      }

      const nextConfig = storage.saveConfig(nextPatch);
      syncSessionToStoryKey(nextConfig, storyKey);
      if (parsed.chatVariables && Object.keys(parsed.chatVariables).length > 0) {
        const session = storage.getSession(DEFAULT_SESSION_ID);
        const buckets = session.scopedVariables ?? {};
        const chatByStoryKey = { ...(buckets.chatByStoryKey ?? {}) };
        chatByStoryKey[storyKey] = { ...(chatByStoryKey[storyKey] ?? {}), ...parsed.chatVariables };
        session.scopedVariables = { ...buckets, chatByStoryKey };
        storage.saveSession(session);
      }

      const summaryBits = [
        `Imported ${parsed.turns.length} turns from ${filename}`,
        parsed.greetingIndex !== undefined ? `greeting #${parsed.greetingIndex}` : null,
        parsed.statDataTurnCount > 0 ? `${parsed.statDataTurnCount} MVU snapshots` : null,
      ].filter(Boolean);

      return {
        content: [{ type: 'text', text: summaryBits.join(' · ') }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );
}
