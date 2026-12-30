// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { stableStringify } from './stable-json';
import { quickSetupValues } from '../core/quick-setup';
import type { StChatState } from './compat/st-rest-save';
import { callAppTool } from './app-rpc';
import type { AppClient, BootstrapData } from './app-model';
import type { SandboxScopedVariables } from './sandbox-shim';

/**
 * Hard cap for a single persisted scoped-variable bucket. Protects `sessions/default.json`
 * from being inflated by base64 blobs, battle logs, or runaway tick state. 256 KB is far above
 * anything a normal card stores in chat/script scope, and far below anything that would make the
 * full-file `saveSession` rewrite hurt.
 */
const MAX_SCOPED_VARS_JSON_CHARS = 256_000;
/** Warn once per bucket so a per-tick writer cannot flood the console. */
const scopedOversizeWarned = new Set<string>();

// 待写数据保留入队时的角色、存档和预设。切档先刷出旧队列，再给当前 iframe 广播新状态。
export function useScopedVariables(
  appRef: RefObject<AppClient | null>, data: BootstrapData | null,
  broadcastScopedVars: (payload: Record<string, unknown>) => void,
) {
  const scopedVarsRef = useRef<SandboxScopedVariables>({
    chat: {},
    character: {},
    preset: {},
    global: {},
    script: {},
  });
  const scopedVarsRevRef = useRef<number>(0);
  const scopedContextKeyRef = useRef<string>('');
  const scopedTargetRef = useRef<{ cardId: string; chatSlot: string; presetId: string }>({
    cardId: 'default',
    chatSlot: 'default',
    presetId: 'default',
  });
  const scopedPersistedJsonRef = useRef<Map<string, string>>(new Map());
  const scopedPendingRef = useRef<
    Map<
      string,
      {
        scope: 'chat' | 'character' | 'preset' | 'global' | 'script';
        scriptId?: string;
        data: Record<string, unknown>;
        json: string;
        target: { cardId: string; chatSlot: string; presetId: string };
      }
    >
  >(new Map());
  const scopedPersistTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastChatSave = useRef<Promise<unknown> | undefined>(undefined);
  const managedQueue = useRef(Promise.resolve());
  const managedWriting = useRef(new Map<string, Promise<void>>());
  const managedFailed = useRef(new Set<string>());
  const managedRemote = useRef(new Map<string,string>());
  // A script can save and emit its generation macros in the same tick.
  // Drain all writes for that tick before the core reconciles the submission.
  const flushManaged = useCallback(async () => {
    let pending;
    do { pending = managedQueue.current; await pending; } while (pending !== managedQueue.current);
    if (managedFailed.current.size) throw new Error('预设助手的修改未保存，请检查设置后重试。本轮尚未发送。');
  }, []);
  const persistScopedBucket = useCallback(
    (
      bucketKey: string,
      entry: {
        scope: 'chat' | 'character' | 'preset' | 'global' | 'script';
        scriptId?: string;
        data: Record<string, unknown>;
        json: string;
        target: { cardId: string; chatSlot: string; presetId: string };
      },
    ) => {
      const app = appRef.current;
      const managed = entry.scope === 'script' && !!quickSetupValues(entry.data);
      if (managed && (!app || entry.json.length > MAX_SCOPED_VARS_JSON_CHARS)) managedFailed.current.add(bucketKey);
      if (!app) return;
      // Oversized payloads are dropped BEFORE they reach the MCP tool: the tool call would be
      // rejected server-side anyway, but marking it persisted here stops the 1500ms debounce from
      // retrying (and re-warning) forever while a card keeps ticking.
      if (entry.json.length > MAX_SCOPED_VARS_JSON_CHARS) {
        scopedPersistedJsonRef.current.set(bucketKey, entry.json);
        if (!scopedOversizeWarned.has(bucketKey)) {
          scopedOversizeWarned.add(bucketKey);
          console.warn(
            `[TavernInAGY] scoped variables "${bucketKey}" are ${entry.json.length} chars (limit ${MAX_SCOPED_VARS_JSON_CHARS}); kept in memory only, not persisted.`,
          );
        }
        return;
      }
      scopedPersistedJsonRef.current.set(bucketKey, entry.json);
      const save = async () => {
        const response = await callAppTool(app, 'story_app_set_scoped_vars', {
        scope: entry.scope,
        ...(entry.scriptId ? { scriptId: entry.scriptId } : {}),
        cardId: entry.target.cardId,
        chatSlot: entry.target.chatSlot,
        presetId: entry.target.presetId,
        data: entry.data,
        });
        if (response?.isError) throw Error('未能保存变量');
      };
      const work = (managed ? managedQueue.current.then(save) : save())
        .then(() => {
          if (managed && managedWriting.current.get(bucketKey) === work) managedFailed.current.delete(bucketKey);
        }).catch(() => {
          if (managed && managedWriting.current.get(bucketKey) === work) managedFailed.current.add(bucketKey);
          // Allow retry on next mutation if transient IPC failure occurred
          if (scopedPersistedJsonRef.current.get(bucketKey) === entry.json) {
            scopedPersistedJsonRef.current.delete(bucketKey);
          }
        }).finally(() => {
          if (managed && managedWriting.current.get(bucketKey) === work) managedWriting.current.delete(bucketKey);
        });
      if (managed) {
        managedWriting.current.set(bucketKey,work);
        managedQueue.current = work;
      }
      if (entry.scope === 'chat') lastChatSave.current = work;
    },
    [],
  );

  const flushPendingScopedVars = useCallback(() => {
    scopedPersistTimersRef.current.forEach((timer) => clearTimeout(timer));
    scopedPersistTimersRef.current.clear();
    const pendingEntries = Array.from(scopedPendingRef.current.entries());
    scopedPendingRef.current.clear();
    for (const [bucketKey, entry] of pendingEntries) {
      if (scopedPersistedJsonRef.current.get(bucketKey) === entry.json) continue;
      persistScopedBucket(bucketKey, entry);
    }
  }, [persistScopedBucket]);

  // A runtime can save chat metadata immediately after registering its
  // display rules. Drain only the pending write for this exact chat snapshot.
  // The caller still checks the live scope, revision and server-side value.
  const flushChatVariables = useCallback(async (cardId: string, chatSlot: string, source?: Record<string, unknown>) => {
    const pending = scopedPendingRef.current.get('chat');
    if (pending && pending.data === source && pending.target.cardId === cardId && pending.target.chatSlot === chatSlot) {
      clearTimeout(scopedPersistTimersRef.current.get('chat'));
      scopedPersistTimersRef.current.delete('chat');
      scopedPendingRef.current.delete('chat');
      persistScopedBucket('chat', pending);
    }
    await lastChatSave.current;
  }, [persistScopedBucket]);

  // Sync initial / slot-switched scopedVariables from backend into memory & live iframes
  const activeScopedContextKey = data
    ? `${data.config.activeCardId || 'default'}|${data.activeChatSlot || 'default'}|${data.config.activePresetId || 'default'}`
    : '';
  useEffect(() => {
    if (!data || !data.scopedVariables) return;
    const contextChanged = scopedContextKeyRef.current !== activeScopedContextKey;
    if (contextChanged) {
      if (scopedContextKeyRef.current) {
        flushPendingScopedVars();
      }
      scopedContextKeyRef.current = activeScopedContextKey;
      scopedTargetRef.current = {
        cardId: data.config.activeCardId || 'default',
        chatSlot: data.activeChatSlot || 'default',
        presetId: data.config.activePresetId || 'default',
      };
      scopedPersistedJsonRef.current.clear();
      managedWriting.current.clear();
      managedFailed.current.clear();
      managedRemote.current.clear();
      const nextScoped: SandboxScopedVariables = {
        chat: data.scopedVariables.chat ?? {},
        character: data.scopedVariables.character ?? {},
        preset: data.scopedVariables.preset ?? {},
        global: data.scopedVariables.global ?? {},
        script: data.scopedVariables.script ?? {},
      };
      for (const [key,value] of Object.entries(nextScoped.script ?? {})) {
        if (!quickSetupValues(value)) continue;
        const json = stableStringify(value);
        managedRemote.current.set(key,json);
        scopedPersistedJsonRef.current.set('script:' + key,json);
      }
      scopedVarsRef.current = nextScoped;
      const rev = ++scopedVarsRevRef.current;
      broadcastScopedVars({
        type: 'tavern:scopedVarsSync',
        rev,
        scopedVariables: nextScoped,
      });
    } else {
      // Refresh the active save as well as newly selected saves. An older
      // window otherwise retains its first copy of the assistant indefinitely.
      for (const [scriptId,value] of Object.entries(data.scopedVariables.script ?? {})) {
        const bucket = 'script:' + scriptId;
        if (!quickSetupValues(value) || managedWriting.current.has(bucket) || managedFailed.current.has(bucket)) continue;
        const json = stableStringify(value);
        if (managedRemote.current.get(scriptId) === json) continue;
        managedRemote.current.set(scriptId,json);
        scopedPersistedJsonRef.current.set(bucket,json);
        const current = scopedVarsRef.current;
        if (stableStringify(current.script?.[scriptId] ?? {}) === json) continue;
        current.script = {...current.script,[scriptId]:value};
        broadcastScopedVars({type:'tavern:scopedVarsSync',rev:++scopedVarsRevRef.current,
          scope:'script',scriptId,data:value,external:true});
      }
    }
  }, [activeScopedContextKey, data, broadcastScopedVars, flushPendingScopedVars]);

  // Global hub: listen to sandbox scoped variable writes, hot-broadcast with origin+rev, and debounce persist
  useEffect(() => {
    const validScopes = new Set(['chat', 'character', 'preset', 'global', 'script']);
    const onMessage = (evt: MessageEvent) => {
      const msg = evt.data;
      if (!msg || typeof msg !== 'object' || msg.type !== 'tavern:updateScopedVars') return;
      if (typeof msg.scope !== 'string' || !validScopes.has(msg.scope)) return;
      if (!msg.data || typeof msg.data !== 'object' || Array.isArray(msg.data)) return;

      const scope = msg.scope as 'chat' | 'character' | 'preset' | 'global' | 'script';
      // postMessage 在下一次事件循环才到。切档中的旧消息不能使用接收时的存档写入。
      if ((scope === 'chat' || scope === 'script') && msg.target) {
        const active = scopedTargetRef.current;
        if ((msg.target.cardId && msg.target.cardId !== active.cardId) ||
            msg.target.chatSlot !== active.chatSlot) return;
      }
      const scriptId = scope === 'script' ? String(msg.scriptId || '__default__') : undefined;
      const nextData = msg.data as Record<string, unknown>;
      const originWidgetId = typeof msg.widgetId === 'string' ? msg.widgetId : '';

      // 1. Update in-memory truth immediately
      const cur = scopedVarsRef.current;
      if (scope === 'script') {
        cur.script = { ...(cur.script ?? {}), [scriptId!]: nextData };
      } else {
        cur[scope] = nextData;
      }

      // 2. Hot-broadcast to all mounted iframes with monotonic rev & originWidgetId to prevent loops
      const rev = ++scopedVarsRevRef.current;
      broadcastScopedVars({
        type: 'tavern:scopedVarsSync',
        originWidgetId,
        rev,
        scope,
        scriptId,
        data: nextData,
      });

      // 3. Content deduplication + 1500ms trailing debounce before disk persistence
      let serialized = '';
      try {
        serialized = stableStringify(nextData);
      } catch {
        return;
      }
      const bucketKey = scope === 'script' ? `script:${scriptId}` : scope;
      if (scopedPersistedJsonRef.current.get(bucketKey) === serialized) {
        const existingTimer = scopedPersistTimersRef.current.get(bucketKey);
        if (existingTimer) {
          clearTimeout(existingTimer);
          scopedPersistTimersRef.current.delete(bucketKey);
        }
        scopedPendingRef.current.delete(bucketKey);
        return;
      }

      scopedPendingRef.current.set(bucketKey, {
        scope,
        scriptId,
        data: nextData,
        json: serialized,
        target: { ...scopedTargetRef.current },
      });
      const prevTimer = scopedPersistTimersRef.current.get(bucketKey);
      if (prevTimer) clearTimeout(prevTimer);
      const flushBucket = () => {
        scopedPersistTimersRef.current.delete(bucketKey);
        const pending = scopedPendingRef.current.get(bucketKey);
        if (!pending) return;
        scopedPendingRef.current.delete(bucketKey);
        if (scopedPersistedJsonRef.current.get(bucketKey) === pending.json) return;
        persistScopedBucket(bucketKey, pending);
      };
      if (scope === 'script' && quickSetupValues(nextData)) return flushBucket();
      const timer = setTimeout(flushBucket, 1500);
      scopedPersistTimersRef.current.set(bucketKey, timer);
    };

    const onPageHide = () => flushPendingScopedVars();
    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', onPageHide);
      flushPendingScopedVars();
    };
  }, [broadcastScopedVars, flushPendingScopedVars, persistScopedBucket]);

  const activeScopedVars = scopedContextKeyRef.current === activeScopedContextKey
    ? scopedVarsRef.current
    : (data?.scopedVariables ?? scopedVarsRef.current);
  const readChatVariables = useCallback((cardId: string, chatSlot: string) => {
    const target = scopedTargetRef.current;
    if (target.cardId !== cardId || target.chatSlot !== chatSlot || scopedPendingRef.current.has('chat')) return null;
    return scopedVarsRef.current.chat ?? {};
  }, []);
  const acceptChatVariables = useCallback((scope: Pick<StChatState, 'cardId' | 'chatSlot' | 'variables'>, variables: Record<string, unknown>) => {
    // 宿主已写入。只同步尚未发生新编辑的当前档，不能再次走 1500ms 防抖覆盖其他窗口。
    const current = readChatVariables(scope.cardId, scope.chatSlot);
    if (!current || stableStringify(current) !== stableStringify(scope.variables)) return;
    scopedVarsRef.current.chat = variables;
    scopedPersistedJsonRef.current.set('chat', stableStringify(variables));
    broadcastScopedVars({ type: 'tavern:scopedVarsSync', rev: ++scopedVarsRevRef.current, scope: 'chat', data: variables });
  }, [readChatVariables, broadcastScopedVars]);
  function discardDeletedChat(cardId: string, chatSlot: string) {
    for (const [key, entry] of scopedPendingRef.current) {
      if (entry.target.cardId !== cardId || entry.target.chatSlot !== chatSlot ||
          (entry.scope !== 'chat' && entry.scope !== 'script')) continue;
      clearTimeout(scopedPersistTimersRef.current.get(key));
      scopedPersistTimersRef.current.delete(key);
      scopedPendingRef.current.delete(key);
    }
    // 不动仍在编辑的全局、角色和预设变量。切到其他档时由正常的切档流程重新加载。
    const target = scopedTargetRef.current;
    if (target.cardId !== cardId || target.chatSlot !== chatSlot) return;
    for (const key of scopedPersistedJsonRef.current.keys()) {
      if (key === 'chat' || key.startsWith('script:')) scopedPersistedJsonRef.current.delete(key);
    }
    scopedVarsRef.current = { ...scopedVarsRef.current, chat: {}, script: {} };
    managedRemote.current.clear();
    managedWriting.current.clear();
    managedFailed.current.clear();
    broadcastScopedVars({
      type: 'tavern:scopedVarsSync', rev: ++scopedVarsRevRef.current, scopedVariables: scopedVarsRef.current,
    });
  }
  return { scopedVarsRef, activeScopedVars, readChatVariables, flushChatVariables, flushManaged, acceptChatVariables, discardDeletedChat };
}
