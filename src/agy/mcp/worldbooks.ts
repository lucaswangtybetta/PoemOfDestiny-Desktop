import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { parseLorebookJson } from '../../core/lorebook-engine.js';
import type { Lorebook } from '../../core/types.js';
import {
  applyNativeWorldInfo,
  applyNativeWorldInfoEntry,
  nativeWorldInfo,
  nativeWorldInfoEntry,
  worldInfoEntryKey,
  worldInfoRevision,
} from '../../core/world-info.js';
import { embeddedWorldInfoIndex, getEntryDisplayIndex } from './asset-metadata.js';
import { getActiveStoryKey, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';
import { parseJsonText, type ConsumeUpload } from './uploads.js';
import { normalizeSandboxEntryToLorebookEntry, serializeWorldbookEntryForSandbox } from './worldbook-codec.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage' | 'buildBootstrapPayload' | 'syncAppResourceMetadata'>;

export function registerWorldbookActions(deps: Dependencies, consumeUploadPayload: ConsumeUpload) {
  const { registerAppAction, storage, buildBootstrapPayload, syncAppResourceMetadata } = deps;

  function findBoundWorldbook(name: string, expectedCardId?: string) {
    const cardId = storage.getConfig().activeCardId;
    if (expectedCardId !== undefined && (cardId ?? '') !== expectedCardId) throw new Error('角色已切换，请重新读取世界书');
    const card = cardId ? storage.getCard(cardId) : null;
    const embedded = card?.embeddedLorebook;
    if (card && embedded && [embedded.name, embedded.id, card.customExtensions?.world].includes(name)) {
      return { book: embedded, save(book: Lorebook) { card.embeddedLorebook = book; storage.saveCard(card); } };
    }
    const book = storage.listLorebooks().find(item => item.name === name || item.id === name);
    return book ? { book, save(next: Lorebook) { storage.saveLorebook(next); } } : null;
  }

  const worldbookSelectorSchema = {
    bookId: z.string().optional(),
    bookName: z.string().optional(),
    cardId: z.string().optional(),
    embeddedCardId: z.string().optional(),
    entryKey: z.string().optional(),
  };

  function resolveEmbeddedWorldInfoTarget({
    embeddedCardId, entryKey, bookId, bookName, cardId,
  }: z.infer<z.ZodObject<typeof worldbookSelectorSchema>>) {
    if (embeddedCardId === undefined && entryKey === undefined) return null;
    if (!embeddedCardId || entryKey === undefined) throw new Error('请提供内嵌世界书的角色 ID 和条目键');
    if (bookId !== undefined || bookName !== undefined || cardId !== undefined) {
      throw new Error('内嵌世界书条目须使用独立的条目定位字段');
    }
    if (storage.getConfig().activeCardId !== embeddedCardId) throw new Error('角色已切换，请重新读取世界书');
    const card = storage.getCard(embeddedCardId);
    if (card?.id !== embeddedCardId || !card.embeddedLorebook) throw new Error('找不到角色的内嵌世界书');
    const book = card.embeddedLorebook;
    const index = embeddedWorldInfoIndex(book, entryKey);
    return { card, book, index, entry: book.entries[index] };
  }

  function serializeEmbeddedWorldInfo(embeddedCardId: string, entry: Lorebook['entries'][number]) {
    const json = JSON.stringify(nativeWorldInfoEntry(entry));
    // Include the owner in the revision so identical entries on other cards cannot reuse it.
    return { json, revision: worldInfoRevision(JSON.stringify([embeddedCardId, json])) };
  }

  function resolveWorldInfoTarget({ bookId, bookName, cardId }: { bookId?: string; bookName?: string; cardId?: string }) {
    if (bookId !== undefined) {
      if (!bookId.trim()) throw new Error('世界书 ID 不能为空');
      const book = storage.getLorebook(bookId);
      return book?.id === bookId ? { book, save(next: Lorebook) { storage.saveLorebook(next); } } : null;
    }
    if (!bookName?.trim()) throw new Error('请提供世界书 ID 或名称');
    return findBoundWorldbook(bookName, cardId);
  }

  type WorldbookFormat = 'helper' | 'native';
  const worldbookPageCache = new WeakMap<
    Lorebook['entries'],
    Partial<Record<WorldbookFormat, { json: string; revision: string }>>
  >();

  function getSerializedWorldbook(book: Lorebook, format: WorldbookFormat) {
    let perFormat = worldbookPageCache.get(book.entries);
    const cached = perFormat?.[format];
    if (cached) return cached;
    const value = format === 'native' ? nativeWorldInfo(book) : book.entries.map(serializeWorldbookEntryForSandbox);
    const json = JSON.stringify(value);
    const revision = worldInfoRevision(json);
    const entry = { json, revision };
    if (!perFormat) {
      perFormat = {};
      worldbookPageCache.set(book.entries, perFormat);
    }
    perFormat[format] = entry;
    return entry;
  }

  function worldbookPage(
    { json, revision }: { json: string; revision: string },
    offset: number,
    expectedRevision?: string,
  ) {
    if (expectedRevision !== undefined && expectedRevision !== revision) throw new Error('读取期间世界书已变更，请重新读取');
    const next = Math.min(offset + 96 * 1024, json.length);
    return { found: true, revision, chunk: json.slice(offset, next), next: next < json.length ? next : null };
  }

  registerAppAction(
    'story_app_get_worldbook',
    {
      title: 'Read Worldbook',
      description: 'Read by standalone worldbook ID, bound name, or exact embedded entry. Paged reads stay within the side-pane transport limit.',
      inputSchema: {
        ...worldbookSelectorSchema,
        format: z.enum(['helper', 'native']).optional(),
        offset: z.number().int().nonnegative().optional(), revision: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ format, offset, revision, ...selector }) => {
      const embedded = resolveEmbeddedWorldInfoTarget(selector);
      if (embedded) {
        if (format === 'helper') throw new Error('内嵌世界书条目编辑仅支持原生格式');
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: worldbookPage(serializeEmbeddedWorldInfo(embedded.card.id, embedded.entry), offset ?? 0, revision),
        };
      }
      const { bookName, bookId, cardId } = selector;
      const target = resolveWorldInfoTarget({ bookId, bookName: bookName?.trim(), cardId });
      const book = target?.book;
      const content = [{ type: 'text' as const, text: book ? 'ok' : 'not found' }];
      if (!book) return { content, structuredContent: { found: false, bookName, bookId, entries: [] } };
      const resolvedFormat: WorldbookFormat = format === 'native' ? 'native' : 'helper';
      if (offset === undefined) {
        const value = resolvedFormat === 'native' ? nativeWorldInfo(book) : book.entries.map(serializeWorldbookEntryForSandbox);
        return { content, structuredContent: { found: true, bookName: book.name, entries: value } };
      }
      return { content, structuredContent: worldbookPage(getSerializedWorldbook(book, resolvedFormat), offset, revision || undefined) };
    },
  );

  registerAppAction(
    'story_app_save_worldinfo',
    {
      title: 'Save World Info',
      description: 'Save the native worldbook document after checking its revision and any card binding.',
      inputSchema: {
        ...worldbookSelectorSchema,
        revision: z.string().optional(),
        createIfMissing: z.boolean().optional(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ revision, createIfMissing, jsonText, uploadId, ...selector }) => {
      const embedded = resolveEmbeddedWorldInfoTarget(selector);
      if (embedded) {
        const { card, book, entry, index } = embedded;
        if (!revision) throw new Error('保存内嵌世界书条目时须提供 revision');
        if (serializeEmbeddedWorldInfo(card.id, entry).revision !== revision) throw new Error('世界书条目已被其他操作修改，请重新读取');
        const document = parseJsonText(uploadId ? consumeUploadPayload(uploadId) : jsonText ?? '') as Parameters<typeof applyNativeWorldInfoEntry>[2];
        const updated = applyNativeWorldInfoEntry(book, entry, document);
        const savedRevision = serializeEmbeddedWorldInfo(card.id, updated).revision;
        if (savedRevision !== revision) {
          const entries = [...book.entries];
          entries[index] = updated;
          storage.saveCard({ ...card, embeddedLorebook: { ...book, entries } });
        }
        return { content: [{ type: 'text', text: 'ok' }], structuredContent: { saved: true, revision: savedRevision } };
      }
      const { bookName, bookId, cardId } = selector;
      const trimmedBookName = typeof bookName === 'string' ? bookName.trim() : undefined;
      const target = resolveWorldInfoTarget({ bookId, bookName: trimmedBookName, cardId });
      if (!target) {
        if (createIfMissing === true && bookId === undefined && trimmedBookName) {
          const document = parseJsonText(uploadId ? consumeUploadPayload(uploadId) : jsonText ?? '') as Parameters<typeof applyNativeWorldInfo>[1];
          const baseBook = parseLorebookJson({ name: trimmedBookName, entries: {} }, trimmedBookName);
          const created = applyNativeWorldInfo(baseBook, document);
          storage.saveLorebook(created);
          syncAppResourceMetadata();
          return {
            content: [{ type: 'text', text: 'ok' }],
            structuredContent: {
              saved: true,
              created: true,
              bookId: created.id,
              bookName: created.name,
              revision: worldInfoRevision(JSON.stringify(nativeWorldInfo(created))),
              worldbookNames: listAvailableWorldbookNames(),
            },
          };
        }
        if (bookId === undefined && cardId === undefined) throw new Error('按名称保存世界书时须提供当前角色 ID');
        throw new Error('找不到要保存的世界书');
      }
      if (bookId === undefined && cardId === undefined) throw new Error('按名称保存世界书时须提供当前角色 ID');
      if (!revision) throw new Error('保存现有世界书时须提供 revision');
      if (worldInfoRevision(JSON.stringify(nativeWorldInfo(target.book))) !== revision) throw new Error('世界书已被其他操作修改，请重新预览');
      const document = parseJsonText(uploadId ? consumeUploadPayload(uploadId) : jsonText ?? '') as Parameters<typeof applyNativeWorldInfo>[1];
      const next = applyNativeWorldInfo(target.book, document);
      target.save(next);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          saved: true,
          bookName: target.book.name,
          revision: worldInfoRevision(JSON.stringify(nativeWorldInfo(next))),
          worldbookNames: listAvailableWorldbookNames(),
        },
      };
    },
  );

  registerAppAction(
    'story_app_replace_worldbook',
    {
      title: 'Replace Worldbook Entries from Sandbox Script',
      description: 'Persist worldbook entry updates triggered by JS-Slash-Runner worldbook APIs (replaceWorldbook / updateWorldbookWith / createWorldbookEntries / deleteWorldbookEntries).',
      inputSchema: {
        bookName: z.string(),
        entries: z.array(z.record(z.string(), z.unknown())).optional(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        allowEmpty: z.boolean().optional(),
        cardId: z.string().optional(),
        receiptOnly: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ bookName, entries, jsonText, uploadId, allowEmpty, cardId, receiptOnly }) => {
      const config = storage.getConfig();
      if (cardId !== undefined && (config.activeCardId ?? '') !== cardId) {
        return {
          isError: true,
          content: [{ type: 'text', text: '角色已切换，已取消过期的世界书写入' }],
        };
      }
      const rawEntries = uploadId
        ? parseJsonText(consumeUploadPayload(uploadId))
        : jsonText !== undefined
          ? parseJsonText(jsonText)
          : entries;
      if (
        !Array.isArray(rawEntries) ||
        rawEntries.some((item) => !item || typeof item !== 'object' || Array.isArray(item))
      ) {
        throw new Error('世界书条目数据无效：entries 必须为对象数组');
      }
      const entryRecords = rawEntries as Record<string, unknown>[];
      const previous = findBoundWorldbook(bookName)?.book.entries ?? [];
      const byUid = new Map(previous.map(e => [e.uid, e]));
      const normalizedEntries = JSON.parse(
        JSON.stringify(
          entryRecords.map((e, idx) => {
            const normalized = normalizeSandboxEntryToLorebookEntry(e, idx);
            const prior = byUid.get(normalized.uid);
            return { ...prior, ...normalized };
          }),
        ),
      ) as Lorebook['entries'];
      const card = config.activeCardId ? storage.getCard(config.activeCardId) : null;
      if (
        bookName &&
        card?.embeddedLorebook &&
        (card.embeddedLorebook.name === bookName || card.embeddedLorebook.id === bookName)
      ) {
        if (normalizedEntries.length === 0 && card.embeddedLorebook.entries.length > 0 && allowEmpty !== true) {
          return {
            isError: true,
            content: [{ type: 'text', text: `refused to wipe non-empty embedded worldbook ${card.embeddedLorebook.name} without allowEmpty=true` }],
          };
        }
        const changed = !isDeepStrictEqual(card.embeddedLorebook.entries, normalizedEntries);
        if (changed) {
          card.embeddedLorebook.entries = normalizedEntries;
          storage.saveCard(card);
        }
        const constantCount = normalizedEntries.filter((e) => e.constant && e.enabled).length;
        return {
          content: [{ type: 'text', text: `${changed ? 'updated' : 'unchanged'} embedded worldbook ${card.embeddedLorebook.name}` }],
          structuredContent: receiptOnly
            ? {
                saved: true,
                changed,
                bookName: card.embeddedLorebook.name,
                embeddedCardId: card.id,
                entryCount: normalizedEntries.length,
                constantCount,
                embeddedEntries: changed
                  ? normalizedEntries.map((e) => {
                      const displayIndex = getEntryDisplayIndex(e);
                      return {
                        uid: e.uid,
                        entryKey: worldInfoEntryKey(e),
                        comment: e.comment,
                        keys: e.keys,
                        constant: e.constant,
                        enabled: e.enabled,
                        order: e.order,
                        ...(displayIndex !== undefined ? { displayIndex } : {}),
                      };
                    })
                  : undefined,
              }
            : buildBootstrapPayload(),
        };
      }
      const allBooks = storage.listLorebooks();
      const matched = allBooks.find((b) => b.name === bookName || b.id === bookName);
      if (matched) {
        if (normalizedEntries.length === 0 && matched.entries.length > 0 && allowEmpty !== true) {
          return {
            isError: true,
            content: [{ type: 'text', text: `refused to wipe non-empty worldbook ${matched.name} without allowEmpty=true` }],
          };
        }
        const changed = !isDeepStrictEqual(matched.entries, normalizedEntries);
        if (changed) {
          matched.entries = normalizedEntries;
          storage.saveLorebook(matched);
        }
        const constantCount = normalizedEntries.filter((e) => e.constant && e.enabled).length;
        return {
          content: [{ type: 'text', text: `${changed ? 'updated' : 'unchanged'} worldbook ${matched.name}` }],
          structuredContent: receiptOnly
            ? {
                saved: true,
                changed,
                bookName: matched.name,
                bookId: matched.id,
                entryCount: normalizedEntries.length,
                constantCount,
              }
            : buildBootstrapPayload(),
        };
      }
      return {
        content: [{ type: 'text', text: `worldbook not found: ${bookName}` }],
        isError: true,
      };
    },
  );

  function listAvailableWorldbookNames(): string[] {
    const cfg = storage.getConfig();
    const card = cfg.activeCardId ? storage.getCard(cfg.activeCardId) : null;
    const names: string[] = [];
    if (card?.embeddedLorebook?.name) names.push(card.embeddedLorebook.name);
    for (const book of storage.listLorebooks()) {
      if (book.name && !names.includes(book.name)) names.push(book.name);
    }
    return names;
  }

  registerAppAction(
    'story_app_create_worldbook',
    {
      title: 'Create External Worldbook from Helper Script',
      description: 'Create a new standalone lorebook from TavernHelper createWorldbook / createLorebook.',
      inputSchema: {
        name: z.string(),
        entries: z.array(z.record(z.string(), z.unknown())).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name, entries }) => {
      const trimmed = name.trim();
      if (!trimmed) {
        return {
          content: [{ type: 'text', text: 'worldbook name cannot be empty' }],
          structuredContent: { ok: false, created: false, error: '世界书名称不能为空', worldbookNames: listAvailableWorldbookNames() },
        };
      }
      const existing = storage.listLorebooks().find((b) => b.name === trimmed || b.id === trimmed);
      const cfg = storage.getConfig();
      const card = cfg.activeCardId ? storage.getCard(cfg.activeCardId) : null;
      if (existing || (card?.embeddedLorebook && card.embeddedLorebook.name === trimmed)) {
        return {
          content: [{ type: 'text', text: `worldbook already exists: ${trimmed}` }],
          structuredContent: { ok: true, created: false, name: trimmed, worldbookNames: listAvailableWorldbookNames() },
        };
      }
      const book = parseLorebookJson({ name: trimmed, entries: [] }, trimmed);
      if (Array.isArray(entries) && entries.length > 0) {
        book.entries = entries.map((e, idx) => normalizeSandboxEntryToLorebookEntry(e, idx));
      }
      storage.saveLorebook(book);
      return {
        content: [{ type: 'text', text: `created worldbook ${book.name}` }],
        structuredContent: {
          ok: true,
          created: true,
          bookId: book.id,
          name: book.name,
          worldbookNames: listAvailableWorldbookNames(),
        },
      };
    },
  );

  registerAppAction(
    'story_app_delete_worldbook',
    {
      title: 'Delete External Worldbook from Helper Script',
      description: 'Delete a standalone lorebook from TavernHelper deleteWorldbook / deleteLorebook.',
      inputSchema: {
        name: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name }) => {
      const trimmed = name.trim();
      if (!trimmed) {
        return {
          content: [{ type: 'text', text: 'worldbook name cannot be empty' }],
          structuredContent: { ok: false, deleted: false, name: '', worldbookNames: listAvailableWorldbookNames() },
        };
      }
      const matched = storage.listLorebooks().find((b) => b.name === trimmed || b.id === trimmed);
      if (!matched) {
        return {
          content: [{ type: 'text', text: `worldbook not found: ${trimmed}` }],
          structuredContent: { ok: true, deleted: false, name: trimmed, worldbookNames: listAvailableWorldbookNames() },
        };
      }
      const deleted = storage.deleteLorebook(matched.id);
      return {
        content: [{ type: 'text', text: deleted ? `deleted worldbook ${matched.name}` : `worldbook not deleted: ${trimmed}` }],
        structuredContent: {
          ok: true,
          deleted,
          bookId: matched.id,
          name: matched.name,
          worldbookNames: listAvailableWorldbookNames(),
        },
      };
    },
  );

  registerAppAction(
    'story_app_rebind_char_worldbooks',
    {
      title: 'Rebind Character Worldbooks from Helper Script',
      description: 'Update active external lorebooks bound to the current character (TavernHelper rebindCharWorldbooks).',
      inputSchema: {
        primary: z.string().nullable().optional(),
        additional: z.array(z.string()).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ primary, additional }) => {
      const cfg = storage.getConfig();
      const card = cfg.activeCardId ? storage.getCard(cfg.activeCardId) : null;
      const allBooks = storage.listLorebooks();
      const resolveExternalId = (name: string | null | undefined): string | null => {
        if (!name || !name.trim()) return null;
        const t = name.trim();
        const found = allBooks.find((b) => b.name === t || b.id === t);
        return found ? found.id : null;
      };

      const nextActiveIds: string[] = [];
      const pushUnique = (id: string | null) => {
        if (id && !nextActiveIds.includes(id)) nextActiveIds.push(id);
      };

      const primaryExtId = resolveExternalId(primary);
      pushUnique(primaryExtId);
      for (const addName of additional ?? []) {
        pushUnique(resolveExternalId(addName));
      }

      if (!isDeepStrictEqual(cfg.activeLorebookIds, nextActiveIds)) {
        storage.saveConfig({ activeLorebookIds: nextActiveIds });
      }

      const resolvedPrimary =
        primary === null
          ? null
          : primary && card?.embeddedLorebook?.name === primary.trim()
            ? card.embeddedLorebook.name
            : primaryExtId
              ? (allBooks.find((b) => b.id === primaryExtId)?.name ?? null)
              : (card?.embeddedLorebook?.name ?? null);
      const resolvedAdditional = nextActiveIds
        .map((id) => allBooks.find((b) => b.id === id)?.name)
        .filter((n): n is string => Boolean(n && n !== resolvedPrimary));

      return {
        content: [{ type: 'text', text: 'rebound character worldbooks' }],
        structuredContent: {
          ok: true,
          primary: resolvedPrimary,
          additional: resolvedAdditional,
          activeLorebookIds: nextActiveIds,
          worldbookNames: listAvailableWorldbookNames(),
        },
      };
    },
  );

  registerAppAction(
    'story_app_rebind_global_worldbooks',
    {
      title: 'Rebind Global Worldbooks from Helper Script',
      description: 'Updates active global lorebooks (TavernHelper rebindGlobalWorldbooks).',
      inputSchema: {
        names: z.array(z.string()),
      },
      _meta: APP_ONLY_META,
    },
    async ({ names }) => {
      const allBooks = storage.listLorebooks();
      const nextActiveIds: string[] = [];
      const resolvedNames: string[] = [];
      for (const rawName of names) {
        const trimmed = String(rawName || '').trim();
        if (!trimmed) continue;
        const found = allBooks.find((b) => b.name === trimmed || b.id === trimmed);
        if (found && !nextActiveIds.includes(found.id)) {
          nextActiveIds.push(found.id);
          resolvedNames.push(found.name);
        }
      }
      storage.saveConfig({ activeLorebookIds: nextActiveIds });
      return {
        content: [{ type: 'text', text: `rebound ${resolvedNames.length} global worldbooks` }],
        structuredContent: {
          ok: true,
          globalWorldbookNames: resolvedNames,
          activeLorebookIds: nextActiveIds,
          worldbookNames: listAvailableWorldbookNames(),
        },
      };
    },
  );

  registerAppAction(
    'story_app_chat_worldbook',
    {
      title: 'Get or Rebind Chat Worldbook from Helper Script',
      description: 'Supports TavernHelper getChatWorldbookName / rebindChatWorldbook / getOrCreateChatWorldbook.',
      inputSchema: {
        action: z.enum(['get', 'rebind', 'getOrCreate']),
        name: z.string().nullable().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ action, name }) => {
      const cfg = storage.getConfig();
      const storyKey = getActiveStoryKey(cfg);
      const map = { ...(cfg.chatLorebookIdsByStoryKey ?? {}) };
      const allBooks = storage.listLorebooks();

      if (action === 'get') {
        const boundId = map[storyKey];
        const book = boundId ? allBooks.find((b) => b.id === boundId || b.name === boundId) : undefined;
        return {
          content: [{ type: 'text', text: book?.name ?? '' }],
          structuredContent: { ok: true, chatWorldbookName: book?.name ?? null, worldbookNames: listAvailableWorldbookNames() },
        };
      }

      if (action === 'rebind') {
        const target = typeof name === 'string' ? name.trim() : '';
        if (!target) {
          delete map[storyKey];
          storage.saveConfig({ chatLorebookIdsByStoryKey: map });
          return {
            content: [{ type: 'text', text: 'cleared chat worldbook' }],
            structuredContent: { ok: true, chatWorldbookName: null, worldbookNames: listAvailableWorldbookNames() },
          };
        }
        const matched = allBooks.find((b) => b.name === target || b.id === target);
        if (!matched) {
          return {
            content: [{ type: 'text', text: `worldbook not found: ${target}` }],
            structuredContent: { ok: false, error: `找不到世界书: ${target}`, chatWorldbookName: null, worldbookNames: listAvailableWorldbookNames() },
          };
        }
        map[storyKey] = matched.id;
        storage.saveConfig({ chatLorebookIdsByStoryKey: map });
        return {
          content: [{ type: 'text', text: `bound chat worldbook ${matched.name}` }],
          structuredContent: { ok: true, chatWorldbookName: matched.name, worldbookNames: listAvailableWorldbookNames() },
        };
      }

      // getOrCreate
      const existingId = map[storyKey];
      const existingBook = existingId ? allBooks.find((b) => b.id === existingId || b.name === existingId) : undefined;
      if (existingBook) {
        return {
          content: [{ type: 'text', text: existingBook.name }],
          structuredContent: { ok: true, chatWorldbookName: existingBook.name, created: false, worldbookNames: listAvailableWorldbookNames() },
        };
      }
      const activeCard = cfg.activeCardId ? storage.getCard(cfg.activeCardId) : null;
      const desiredName = (typeof name === 'string' && name.trim()) || `${activeCard?.name || 'Chat'} - 对话世界书`;
      let book = allBooks.find((b) => b.name === desiredName);
      let created = false;
      if (!book) {
        book = parseLorebookJson({ name: desiredName, entries: [] }, desiredName);
        storage.saveLorebook(book);
        created = true;
      }
      map[storyKey] = book.id;
      storage.saveConfig({ chatLorebookIdsByStoryKey: map });
      return {
        content: [{ type: 'text', text: book.name }],
        structuredContent: { ok: true, chatWorldbookName: book.name, created, worldbookNames: listAvailableWorldbookNames() },
      };
    },
  );

  registerAppAction(
    'story_app_set_lorebook_settings',
    {
      title: 'Persist Lorebook Settings from Helper Script',
      description: 'Persists SillyTavern-compatible worldbook scan/budget settings from setLorebookSettings().',
      inputSchema: {
        settings: z.record(z.string(), z.unknown()),
      },
      _meta: APP_ONLY_META,
    },
    async ({ settings }) => {
      const prev = storage.getConfig().lorebookSettings ?? {};
      const next = { ...prev, ...settings };
      storage.saveConfig({ lorebookSettings: next });
      return {
        content: [{ type: 'text', text: 'saved lorebook settings' }],
        structuredContent: { ok: true, lorebookSettings: next },
      };
    },
  );
}
