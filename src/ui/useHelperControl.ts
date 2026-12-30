import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { callAppTool } from './app-rpc';
import type { AppClient, BootstrapData } from './app-model';
import type { SandboxHelperControlHandler } from './sandbox-shim';
import type { CardFrontendPayload } from './TavernFrontendHost';

interface HelperOptions {
  appRef: RefObject<AppClient | null>;
  data: BootstrapData | null;
  setData: Dispatch<SetStateAction<BootstrapData | null>>;
  latestDataForProxyRef: RefObject<BootstrapData | null>;
  frontendRef: RefObject<CardFrontendPayload | null>;
  setCardFrontend: Dispatch<SetStateAction<{signature: string; payload: CardFrontendPayload} | null>>;
  worldbookCacheRef: RefObject<Map<string, Promise<unknown>>>;
  syncWorldbookNamesState: (names?: string[], globalNames?: string[]) => void;
}

// 卡片脚本的控制命令通过此入口共享预设缓存和刷新定时器。面板编辑预设也要使这里的在途读取失效。
export function useHelperControl({
  appRef, data, setData, latestDataForProxyRef, frontendRef, setCardFrontend, worldbookCacheRef, syncWorldbookNamesState,
}: HelperOptions) {

  const PRESET_FULL_CACHE_TTL_MS = 5_000;
  const presetFullCacheRef = useRef<Map<string, { data: Record<string, unknown>; expiresAt: number }>>(new Map());
  const presetFullInFlightRef = useRef<Map<string, Promise<Record<string, unknown> | null>>>(new Map());
  const presetCacheEpochRef = useRef<number>(0);
  const invalidatePresetFullCache = useCallback(() => {
    presetCacheEpochRef.current += 1;
    presetFullCacheRef.current.clear();
    presetFullInFlightRef.current.clear();
  }, []);
  useEffect(() => {
    invalidatePresetFullCache();
  }, [data?.config.activePresetId, invalidatePresetFullCache]);

  const BOOTSTRAP_SYNC_DEBOUNCE_MS = 250;
  const bootstrapSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (bootstrapSyncTimerRef.current !== null) {
        clearTimeout(bootstrapSyncTimerRef.current);
        bootstrapSyncTimerRef.current = null;
      }
    };
  }, []);
  const scheduleBootstrapSync = useCallback(() => {
    if (bootstrapSyncTimerRef.current !== null) {
      clearTimeout(bootstrapSyncTimerRef.current);
    }
    bootstrapSyncTimerRef.current = setTimeout(() => {
      bootstrapSyncTimerRef.current = null;
      const currentApp = appRef.current;
      if (!currentApp) return;
      void callAppTool(currentApp, 'story_app_bootstrap', {})
        .then((res) => {
          if (appRef.current !== currentApp) return;
          const next = res?.structuredContent as BootstrapData | undefined;
          if (!res?.isError && next && next.config) {
            setData((prev) => (prev ? { ...prev, ...next } : next));
          }
        })
        .catch(() => {});
    }, BOOTSTRAP_SYNC_DEBOUNCE_MS);
  }, []);

  const handleHelperControl = useCallback<SandboxHelperControlHandler>(async ({ op, payload }) => {
    const app = appRef.current;
    if (!app) return { ok: false, error: '侧栏尚未连接后端服务' };

    try {
      if (op === 'regexGet') {
        const res = await callAppTool(app, 'story_app_get_regexes', {
          scope: payload.scope,
          targetName: typeof payload.targetName === 'string' ? payload.targetName : undefined,
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        return res?.isError ? { ok: false, error: '读取正则失败' } : { ok: true, data: sc };
      }
      if (op === 'regexReplace') {
        if (payload.scope === 'preset') invalidatePresetFullCache();
        const res = await callAppTool(app, 'story_app_replace_regexes', {
          scope: payload.scope,
          targetName: typeof payload.targetName === 'string' ? payload.targetName : undefined,
          regexes: Array.isArray(payload.regexes) ? payload.regexes : [],
          receiptOnly: true,
        });
        if (payload.scope === 'preset') invalidatePresetFullCache();
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '保存正则失败' };
        if (sc.changed) {
          if (Array.isArray(sc.regexes)) {
            const nextRegexes = sc.regexes as Record<string, unknown>[];
            const rawScope = String(payload.scope ?? sc.scope ?? '');
            const field: 'globalRegexes' | 'presetRegexes' | 'charRegexes' | null =
              rawScope === 'global'
                ? 'globalRegexes'
                : rawScope === 'preset'
                  ? 'presetRegexes'
                  : rawScope === 'character' || rawScope === 'char' || rawScope === 'scoped'
                    ? 'charRegexes'
                    : null;
            if (field) {
              if (frontendRef.current) {
                frontendRef.current = { ...frontendRef.current, [field]: nextRegexes };
              }
              setCardFrontend((prev) =>
                prev ? { ...prev, payload: { ...prev.payload, [field]: nextRegexes } } : prev,
              );
            }
          }
          scheduleBootstrapSync();
        }
        return { ok: true, data: sc };
      }
      if (op === 'worldbookCreate') {
        const res = await callAppTool(app, 'story_app_create_worldbook', {
          name: String(payload.name ?? ''),
          entries: Array.isArray(payload.entries) ? payload.entries : undefined,
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '创建世界书失败' };
        if (Array.isArray(sc.worldbookNames)) {
          syncWorldbookNamesState(sc.worldbookNames as string[]);
        }
        if (sc.created) scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'worldbookDelete') {
        const targetName = String(payload.name ?? '').trim();
        const res = await callAppTool(app, 'story_app_delete_worldbook', {
          name: targetName,
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '删除世界书失败' };
        for (const k of Array.from(worldbookCacheRef.current.keys())) {
          if (k.endsWith(`\0${targetName}`)) worldbookCacheRef.current.delete(k);
        }
        if (Array.isArray(sc.worldbookNames)) {
          syncWorldbookNamesState(sc.worldbookNames as string[]);
        }
        if (sc.deleted) scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'worldbookRebind') {
        const res = await callAppTool(app, 'story_app_rebind_char_worldbooks', {
          primary: payload.primary === null ? null : (typeof payload.primary === 'string' ? payload.primary : undefined),
          additional: Array.isArray(payload.additional) ? payload.additional.map(String) : undefined,
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '重绑世界书失败' };
        scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'worldbookGlobalRebind') {
        const res = await callAppTool(app, 'story_app_rebind_global_worldbooks', {
          names: Array.isArray(payload.names) ? payload.names.map(String) : [],
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '重绑全局世界书失败' };
        if (Array.isArray(sc.worldbookNames) || Array.isArray(sc.globalWorldbookNames)) {
          syncWorldbookNamesState(
            Array.isArray(sc.worldbookNames) ? (sc.worldbookNames as string[]) : undefined,
            Array.isArray(sc.globalWorldbookNames) ? (sc.globalWorldbookNames as string[]) : undefined,
          );
        }
        scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'worldbookChatGet' || op === 'worldbookChatRebind' || op === 'worldbookChatGetOrCreate') {
        const action = op === 'worldbookChatGet' ? 'get' : op === 'worldbookChatRebind' ? 'rebind' : 'getOrCreate';
        const res = await callAppTool(app, 'story_app_chat_worldbook', {
          action,
          name: payload.name === null ? null : (typeof payload.name === 'string' ? payload.name : undefined),
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '操作对话世界书失败' };
        if (action !== 'get') scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'lorebookSettingsSet') {
        const res = await callAppTool(app, 'story_app_set_lorebook_settings', {
          settings: payload.settings && typeof payload.settings === 'object' ? (payload.settings as Record<string, unknown>) : {},
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '保存世界书设置失败' };
        return { ok: true, data: sc };
      }
      if (op === 'switchCharacter') {
        const res = await callAppTool(app, 'story_app_switch_character_by_name', {
          name: String(payload.name ?? ''),
        });
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError || !sc.ok) return { ok: false, error: String(sc.error || '切换角色失败') };
        scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'saveChat') {
        // 隔离 iframe 的聊天副本没有随此请求传回。刷新仍可读到显式消息操作的结果，
        // 不能将刷新当成修改本地副本的写盘确认。
        scheduleBootstrapSync();
        return { ok: true, data: { saved: false } };
      }
      if (op === 'presetGet') {
        const reqName = String(payload.name ?? 'in_use');
        const curActiveId = latestDataForProxyRef.current?.config.activePresetId ?? '';
        const cacheKey = `${curActiveId}\0${reqName}`;
        const now = Date.now();
        const cached = presetFullCacheRef.current.get(cacheKey);
        if (cached) {
          if (cached.expiresAt > now) {
            return { ok: true, data: cached.data };
          }
          presetFullCacheRef.current.delete(cacheKey);
        }
        let inflight = presetFullInFlightRef.current.get(cacheKey);
        if (!inflight) {
          const startEpoch = presetCacheEpochRef.current;
          inflight = callAppTool(app, 'story_app_get_preset_full', {
            name: reqName,
          })
            .then((res) => {
              if (res?.isError) return null;
              const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
              if (presetCacheEpochRef.current === startEpoch) {
                presetFullCacheRef.current.set(cacheKey, {
                  data: sc,
                  expiresAt: Date.now() + PRESET_FULL_CACHE_TTL_MS,
                });
              }
              return sc;
            })
            .finally(() => {
              if (presetFullInFlightRef.current.get(cacheKey) === inflight) {
                presetFullInFlightRef.current.delete(cacheKey);
              }
            });
          presetFullInFlightRef.current.set(cacheKey, inflight);
        }
        const sc = await inflight;
        return sc ? { ok: true, data: sc } : { ok: false, error: '读取预设失败' };
      }
      if (op === 'presetReplace') {
        invalidatePresetFullCache();
        const res = await callAppTool(app, 'story_app_replace_preset', {
          name: String(payload.name ?? 'in_use'),
          preset: payload.preset && typeof payload.preset === 'object' ? payload.preset : {},
          createIfMissing: Boolean(payload.createIfMissing),
          receiptOnly: true,
        });
        invalidatePresetFullCache();
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '保存预设失败' };
        if (sc.changed) scheduleBootstrapSync();
        return { ok: true, data: sc };
      }
      if (op === 'presetLoad') {
        invalidatePresetFullCache();
        const res = await callAppTool(app, 'story_app_load_preset_by_name', {
          name: String(payload.name ?? ''),
        });
        invalidatePresetFullCache();
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '切换预设失败' };
        scheduleBootstrapSync();
        return { ok: true, data: { ok: true, name: String(payload.name ?? ''), ...sc } };
      }
      if (op === 'presetDelete') {
        invalidatePresetFullCache();
        const res = await callAppTool(app, 'story_app_delete_preset_by_name', {
          name: String(payload.name ?? ''),
        });
        invalidatePresetFullCache();
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '删除预设失败' };
        scheduleBootstrapSync();
        return { ok: true, data: { ok: true, ...sc } };
      }
      if (op === 'presetRename') {
        invalidatePresetFullCache();
        const res = await callAppTool(app, 'story_app_rename_preset', {
          oldName: String(payload.oldName ?? ''),
          newName: String(payload.newName ?? ''),
        });
        invalidatePresetFullCache();
        const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
        if (res?.isError) return { ok: false, error: '重命名预设失败' };
        scheduleBootstrapSync();
        return { ok: true, data: { ok: true, ...sc } };
      }
      return { ok: false, error: `未知控制操作: ${String(op)}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, [invalidatePresetFullCache, scheduleBootstrapSync, syncWorldbookNamesState]);
  return { handleHelperControl, invalidatePresetFullCache, scheduleBootstrapSync };
}
