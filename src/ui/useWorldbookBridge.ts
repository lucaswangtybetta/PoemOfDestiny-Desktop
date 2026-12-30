import { useMemo, useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { AppClient, BootstrapData, EmbeddedLoreEntrySummary } from './app-model';
import type { SandboxWorldbookEntry } from './sandbox-shim';
import { callAppTool } from './app-rpc';
import { readWorldbook, type NativeWorldInfo, type WorldbookTarget } from './world-info';
import { ST_EVENT_TYPES, type createContextEventSource } from './st-context';
import { createWorldbookWriteQueue } from './worldbook-write-queue';
import type { StageUpload } from './upload';

interface WorldbookBridgeOptions {
  appRef: RefObject<AppClient | null>;
  cardKey: string;
  slotKey: string;
  setData: Dispatch<SetStateAction<BootstrapData | null>>;
  setStatusMsg: Dispatch<SetStateAction<string>>;
  stageUploadText: StageUpload;
  worldbookCacheRef: RefObject<Map<string, Promise<unknown>>>;
  syncWorldbookNamesState: (names?: string[], globalNames?: string[]) => void;
  collectAvailableWorldbookNames: (overrideData?: BootstrapData | null) => string[];
  eventSource: ReturnType<typeof createContextEventSource>;
  scheduleBootstrapSync: () => void;
  handleScriptError: (scriptName: string, message: string) => void;
}

// 编辑器和原生 ST 接口按 revision 保存文档。助手批量替换走同一份缓存，但按卡片和书名排队。
// 卡片变化时需要刷新旧队列，因此持久化时使用批次自带的 cardId。
export function useWorldbookBridge({
  appRef, cardKey, slotKey, setData, setStatusMsg, stageUploadText, worldbookCacheRef,
  syncWorldbookNamesState, collectAvailableWorldbookNames, eventSource, scheduleBootstrapSync, handleScriptError,
}: WorldbookBridgeOptions) {
  const revisions = useMemo(() => new Map<string, string>(), [cardKey, slotKey]);
  function readWorldbookCached(name: string, format: 'native' | 'helper') {
    const app = appRef.current;
    if (!app) return Promise.reject(new Error('酒馆面板尚未连接'));
    const cacheKey = `${cardKey}\0${format}\0${name}`;
    const existing = worldbookCacheRef.current.get(cacheKey);
    if (existing) {
      return existing as Promise<Awaited<ReturnType<typeof readWorldbook>>>;
    }
    const pending = readWorldbook(app, { bookName: name, cardId: cardKey }, format).then(
      (result) => {
        if (!result) worldbookCacheRef.current.delete(cacheKey);
        return result;
      },
      (err) => {
        worldbookCacheRef.current.delete(cacheKey);
        throw err;
      },
    );
    worldbookCacheRef.current.set(cacheKey, pending);
    return pending;
  }
  function invalidateWorldbookCache(name?: string) {
    if (!name) {
      worldbookCacheRef.current.clear();
      return;
    }
    worldbookCacheRef.current.delete(`${cardKey}\0native\0${name}`);
    worldbookCacheRef.current.delete(`${cardKey}\0helper\0${name}`);
  }
  async function loadWorldInfo(name: string) {
    const result = await readWorldbookCached(name, 'native');
    if (!result) return null;
    revisions.set(name, result.revision);
    return result.value as NativeWorldInfo;
  }
  async function persistWorldbookWithReceipt(
    target: WorldbookTarget,
    name: string,
    document: NativeWorldInfo,
    opts: { revision?: string; createIfMissing?: boolean },
  ): Promise<{
    saved: true;
    created?: boolean;
    bookId?: string;
    bookName?: string;
    revision: string;
    worldbookNames?: string[];
  }> {
    const app = appRef.current;
    if (!app) throw new Error('酒馆面板尚未连接');
    const payload = await stageUploadText(JSON.stringify(document), '世界书 ' + name);
    if (!payload) throw new Error('世界书上传未完成');
    const result = await callAppTool(app, 'story_app_save_worldinfo', {
      ...target,
      ...(opts.revision ? { revision: opts.revision } : {}),
      ...(opts.createIfMissing ? { createIfMissing: true } : {}),
      ...payload,
    });
    const receipt = result.structuredContent as
      | {
          saved?: boolean;
          created?: boolean;
          bookId?: string;
          bookName?: string;
          revision?: string;
          worldbookNames?: string[];
        }
      | undefined;
    if (result.isError || !receipt?.saved || !receipt.revision) {
      throw new Error(
        result.content?.flatMap(x => x.type === 'text' ? [x.text] : []).join(' ') || '世界书保存失败',
      );
    }
    return { ...receipt, saved: true, revision: receipt.revision };
  }
  async function persistWorldbook(target: WorldbookTarget, name: string, document: NativeWorldInfo, revision: string) {
    const receipt = await persistWorldbookWithReceipt(target, name, document, { revision });
    return receipt.revision;
  }
  async function saveWorldInfo(name: string, document: NativeWorldInfo, _immediately = false) {
    if (!revisions.has(name)) await loadWorldInfo(name);
    const revision = revisions.get(name);
    const receipt = revision
      ? await persistWorldbookWithReceipt({ bookName: name, cardId: cardKey }, name, document, { revision })
      : await persistWorldbookWithReceipt({ bookName: name, cardId: cardKey }, name, document, { createIfMissing: true });
    revisions.set(name, receipt.revision);
    invalidateWorldbookCache(name);
    if (receipt.created || Array.isArray(receipt.worldbookNames)) {
      const nextNames = Array.isArray(receipt.worldbookNames)
        ? receipt.worldbookNames
        : Array.from(new Set([...collectAvailableWorldbookNames(), name]));
      syncWorldbookNamesState(nextNames);
      if (receipt.created) {
        scheduleBootstrapSync();
      } else {
        await reloadWorldInfoEditor(name);
      }
    } else {
      await reloadWorldInfoEditor(name);
    }
  }
  async function deleteWorldInfo(name: string): Promise<boolean> {
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return false;
    const app = appRef.current;
    if (!app) throw new Error('酒馆面板尚未连接');
    const res = await callAppTool(app, 'story_app_delete_worldbook', { name: trimmed });
    if (res?.isError) {
      throw new Error(
        res.content?.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join(' ') || '删除世界书失败',
      );
    }
    const sc = (res?.structuredContent ?? {}) as {
      deleted?: boolean;
      worldbookNames?: string[];
    };
    revisions.delete(trimmed);
    invalidateWorldbookCache(trimmed);
    const nextNames = Array.isArray(sc.worldbookNames)
      ? sc.worldbookNames
      : collectAvailableWorldbookNames().filter((n) => n !== trimmed);
    syncWorldbookNamesState(nextNames);
    if (sc.deleted !== false) {
      scheduleBootstrapSync();
    }
    return Boolean(sc.deleted);
  }
  async function reloadWorldInfoEditor(name: string) {
    const fresh = await handleGetWorldbook(name);
    if (!fresh.found) throw new Error('刷新世界书失败');
    setData(current => current && current.config.activeCardId === cardKey ? {
      ...current,
      cards: current.cards.map(card => card.id === cardKey && [card.embeddedLorebookName, card.charWorldbookName].includes(name)
        ? { ...card, embeddedLorebookCount: fresh.entries.length, embeddedLorebookEntries: fresh.entries.map(entry => ({
          entryKey: entry.entryKey, uid: String(entry.uid), comment: entry.comment ?? entry.name ?? '', keys: entry.keys ?? [],
          constant: entry.constant ?? false, enabled: entry.enabled ?? !entry.disable, order: entry.order ?? 100,
          displayIndex: entry.displayIndex,
        })) } : card),
      lorebooks: current.lorebooks.map(book => book.id === name || book.name === name ? { ...book, entryCount: fresh.entries.length } : book),
    } : current);
    await eventSource.emit(ST_EVENT_TYPES.WORLDINFO_UPDATED, name, fresh.entries);
  }
  const handleGetWorldbook = useCallback(
    async (bookName: string): Promise<{ found: boolean; entries: SandboxWorldbookEntry[] }> => {
      if (!appRef.current) return { found: false, entries: [] };
      try {
        const book = await readWorldbookCached(bookName, 'helper');
        return { found: Boolean(book), entries: book?.value as SandboxWorldbookEntry[] ?? [] };
      } catch {
        return { found: false, entries: [] };
      }
    },
    [cardKey],
  );

  const persistWorldbookBatchRef = useRef<
    (batch: { bookName: string; entries: SandboxWorldbookEntry[]; allowEmpty: boolean; cardId: string }) => Promise<void>
  >(async () => {});

  persistWorldbookBatchRef.current = async ({ bookName, entries, allowEmpty, cardId }) => {
    const app = appRef.current;
    try {
      if (!app) throw new Error('酒馆面板尚未连接');
      const serialized = JSON.stringify(entries);
      let replaceArgs: Record<string, unknown>;
      if (serialized.length > 240_000) {
        const staged = await stageUploadText(serialized, '世界书 ' + bookName);
        if (!staged) throw new Error(`世界书 ${bookName} 上传未完成`);
        replaceArgs = staged.uploadId
          ? { bookName, uploadId: staged.uploadId, allowEmpty, cardId, receiptOnly: true }
          : { bookName, entries, allowEmpty, cardId, receiptOnly: true };
      } else {
        replaceArgs = { bookName, entries, allowEmpty, cardId, receiptOnly: true };
      }
      const res = await callAppTool(app, 'story_app_replace_worldbook', replaceArgs);
      if (res?.isError) {
        const errText =
          (res.content ?? [])
            .map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
            .filter(Boolean)
            .join(' ') || '未知工具错误';
        throw new Error(errText);
      }
      const receipt = res?.structuredContent as
        | {
            saved?: boolean;
            changed?: boolean;
            bookName?: string;
            bookId?: string;
            embeddedCardId?: string;
            entryCount?: number;
            constantCount?: number;
            embeddedEntries?: EmbeddedLoreEntrySummary[];
          }
        | undefined;
      if (receipt?.changed === false) return;
      if (!receipt?.saved) throw new Error(`世界书 ${bookName} 保存未确认`);
      // 上传和分片期间其他扩展可能仍读到旧文档。等回执后、发更新事件之前再清缓存。
      invalidateWorldbookCache(bookName);
      setData((current) => {
        if (!current) return current;
        if (receipt.embeddedCardId) {
          return {
            ...current,
            cards: current.cards.map((card) =>
              card.id === receipt.embeddedCardId
                ? {
                    ...card,
                    embeddedLorebookCount: receipt.entryCount ?? card.embeddedLorebookCount,
                    embeddedLorebookEntries: receipt.embeddedEntries ?? card.embeddedLorebookEntries,
                  }
                : card,
            ),
          };
        }
        if (receipt.bookId) {
          return {
            ...current,
            lorebooks: current.lorebooks.map((book) =>
              book.id === receipt.bookId
                ? {
                    ...book,
                    entryCount: receipt.entryCount ?? book.entryCount,
                    constantCount: receipt.constantCount ?? book.constantCount,
                  }
                : book,
            ),
          };
        }
        return current;
      });
      try {
        await eventSource.emit(ST_EVENT_TYPES.WORLDINFO_UPDATED, bookName, entries);
      } catch (err) {
        handleScriptError('runtime', String(err));
      }
    } catch (err) {
      setStatusMsg(previous => previous.startsWith('上传失败') || previous.startsWith('分片上传失败')
        ? previous : `操作失败: ${String(err)}`);
      throw err;
    }
  };

  const worldbookWriteQueue = useMemo(
    () =>
      createWorldbookWriteQueue<SandboxWorldbookEntry>(
        (batch) => persistWorldbookBatchRef.current(batch),
        64,
      ),
    [],
  );

  useEffect(() => {
    const onPageHide = () => worldbookWriteQueue.flush();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      worldbookWriteQueue.dispose();
    };
  }, [worldbookWriteQueue]);

  useEffect(() => {
    return () => {
      worldbookWriteQueue.flush();
    };
  }, [cardKey, worldbookWriteQueue]);

  const handleReplaceWorldbook = useCallback(
    (bookName: string, entries: SandboxWorldbookEntry[], allowEmpty?: boolean) => {
      worldbookWriteQueue.enqueue({
        bookName,
        entries,
        allowEmpty: Boolean(allowEmpty),
        cardId: cardKey,
      });
    },
    [cardKey, worldbookWriteQueue],
  );

  return {
    loadWorldInfo, saveWorldInfo, deleteWorldInfo, reloadWorldInfoEditor, persistWorldbook, invalidateWorldbookCache,
    handleGetWorldbook, handleReplaceWorldbook,
    flushWorldbookWrites: worldbookWriteQueue.flushAndWait,
  };
}
