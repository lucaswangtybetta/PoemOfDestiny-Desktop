import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createExtensionSettingsWriter } from './compat/extension-settings-writer';
import { parseRegexImportJson } from '../core/regex-parser';
import type { RegexScript } from '../core/types';
import { callAppTool } from './app-rpc';
import type { AppClient, BootstrapData } from './app-model';
import { ST_EVENT_TYPES, type createContextEventSource } from './st-context';

async function readStoredSettings(app: AppClient): Promise<Record<string, unknown>> {
  const parts: string[] = [];
  let offset = 0;
  for (;;) {
    const res = await callAppTool(app, 'story_app_get_extension_settings', { offset });
    const sc = res?.structuredContent;
    if (res?.isError || !sc || sc.ok === false) throw new Error('未能读取扩展设置');
    if (sc.settings && typeof sc.settings === 'object' && !Array.isArray(sc.settings)) {
      return sc.settings as Record<string, unknown>;
    }
    if (typeof sc.chunk !== 'string') throw new Error('扩展设置分片缺失');
    parts.push(sc.chunk);
    offset += sc.chunk.length;
    if (sc.next == null) {
      if (typeof sc.totalLength === 'number' && sc.totalLength !== offset) throw new Error('扩展设置读取不完整');
      const loaded = JSON.parse(parts.join(''));
      if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) throw new Error('无效的扩展设置');
      return loaded;
    }
    if (!sc.chunk || sc.next !== offset) throw new Error('扩展设置分片不连续');
  }
}

// ST 扩展会长期保留 extension_settings 的引用。加载完成时在原对象上合并，保留早到的用户修改。
export function useExtensionSettings(
  appRef: RefObject<AppClient | null>, data: BootstrapData | null, companionMode: boolean,
  eventSource: ReturnType<typeof createContextEventSource>,
) {
  const extensionSettingsRef = useRef<Record<string, unknown>>({
    regex: [],
    regexBinding: {},
    variables: { global: {} },
    EjsTemplate: { enabled: true, render_enabled: true, generate_enabled: true, ejs_enabled: true },
    prompt_template: {
      enabled: true,
      render_enabled: true,
      generate_enabled: true,
      debug_enabled: false,
      with_context: true,
      preprocess_enabled: true,
      ejs_enabled: true,
    },
  });
  const [displayRules, setDisplayRules] = useState<RegexScript[]>([]);
  const syncDisplayRules = useCallback(() => {
    const raw = extensionSettingsRef.current.regex;
    if (!Array.isArray(raw)) return;
    const rules = raw.flatMap(item => {
      try { return parseRegexImportJson(item).filter(rule => rule.markdownOnly && !rule.disabled); }
      catch { return []; }
    });
    setDisplayRules(previous => JSON.stringify(previous) === JSON.stringify(rules) ? previous : rules);
  }, []);
  const extSettingsHydratedRef = useRef<boolean>(false);
  const [settingsState, setSettingsState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const extSettingsReadyRef = useRef<boolean>(false);
  const extSettingsDirtyBeforeReadyRef = useRef<boolean>(false);
  const extSettingsSaveTimerRef = useRef<number | null>(null);
  const [writeSettings] = useState(() => createExtensionSettingsWriter(extensionSettingsRef.current));
  const saveExtensionSettings = useCallback(async (patch: Record<string, unknown>) => {
    const app = appRef.current;
    if (!app || companionMode || !extSettingsReadyRef.current) throw new Error('扩展设置尚不可写');
    await writeSettings(app, patch);
    syncDisplayRules();
  }, [companionMode, writeSettings, syncDisplayRules]);
  const persistExtensionSettingsNow = useCallback(async () => {
    const app = appRef.current;
    if (!app || companionMode) return false;
    if (!extSettingsReadyRef.current) {
      extSettingsDirtyBeforeReadyRef.current = true;
      return false;
    }
    syncDisplayRules();
    await writeSettings(app);
    return true;
  }, [companionMode, writeSettings, syncDisplayRules]);
  const saveSettings = useCallback(async () => {
    const app = appRef.current;
    if (!await persistExtensionSettingsNow()) return false;
    // ST 仅在 saveSettings 成功后通知插件。聊天存盘和 REST 局部写入不能确认仍在防抖的设置。
    if (appRef.current === app) await eventSource.emit(ST_EVENT_TYPES.SETTINGS_UPDATED);
    return true;
  }, [persistExtensionSettingsNow, eventSource]);
  const saveSettingsDebounced = useCallback(() => {
    if (extSettingsSaveTimerRef.current !== null) {
      window.clearTimeout(extSettingsSaveTimerRef.current);
    }
    extSettingsSaveTimerRef.current = window.setTimeout(() => {
      extSettingsSaveTimerRef.current = null;
      void saveSettings().catch(error => console.warn('扩展设置未保存', error));
    }, 1000); // 与 ST 的 DEFAULT_SAVE_EDIT_TIMEOUT 一致，防止插件把过早的确认当作旧请求而反复补写。
  }, [saveSettings]);
  useEffect(() => {
    if (!data || extSettingsHydratedRef.current) return;
    const app = appRef.current;
    if (!app) return;
    extSettingsHydratedRef.current = true;
    void (async () => {
      try {
        // 插件在激活时会写入默认值。读取失败时从头重试，不能让默认值覆盖尚未读到的用户配置。
        const loaded = await readStoredSettings(app).catch(async error => {
          if (companionMode || appRef.current !== app) throw error;
          await new Promise(resolve => setTimeout(resolve, 300));
          if (appRef.current !== app) throw error;
          return readStoredSettings(app);
        });
        if (appRef.current !== app) return;
        {
          const target = extensionSettingsRef.current;
          for (const [k, v] of Object.entries(loaded)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
            const cur = target[k];
            const isDefaultPlaceholder =
              cur === undefined ||
              (k === 'regex' && Array.isArray(cur) && cur.length === 0) ||
              (k === 'regexBinding' && cur && typeof cur === 'object' && Object.keys(cur as Record<string, unknown>).length === 0) ||
              (k === 'prompt_template' && !extSettingsDirtyBeforeReadyRef.current) ||
              (k === 'variables' &&
                cur &&
                typeof cur === 'object' &&
                Object.keys(cur as Record<string, unknown>).length === 1 &&
                (cur as { global?: unknown }).global &&
                typeof (cur as { global?: unknown }).global === 'object' &&
                Object.keys((cur as { global: Record<string, unknown> }).global).length === 0);
            if (isDefaultPlaceholder) {
              target[k] = v;
            }
          }
        }
        extensionSettingsRef.current.sd ??= { prompts: {}, character_prompts: {}, character_negative_prompts: {} };
        if (!Array.isArray(extensionSettingsRef.current.regex)) {
          extensionSettingsRef.current.regex = [];
        }
        if (
          !extensionSettingsRef.current.prompt_template ||
          typeof extensionSettingsRef.current.prompt_template !== 'object'
        ) {
          extensionSettingsRef.current.prompt_template = {
            enabled: true,
            render_enabled: true,
            generate_enabled: true,
            debug_enabled: false,
            with_context: true,
            preprocess_enabled: true,
            ejs_enabled: true,
          };
        }
        extensionSettingsRef.current.EjsTemplate = {
          ...(extensionSettingsRef.current.prompt_template as Record<string, unknown>),
          ...((extensionSettingsRef.current.EjsTemplate ?? {}) as Record<string, unknown>),
          enabled: true,
        };
        extSettingsReadyRef.current = true;
        syncDisplayRules();
        setSettingsState('ready');
        if (extSettingsDirtyBeforeReadyRef.current) {
          extSettingsDirtyBeforeReadyRef.current = false;
          void saveSettings().catch(error => console.warn('扩展设置未保存', error));
        }
      } catch {
        extSettingsHydratedRef.current = false;
        setSettingsState('failed');
      }
    })();
  }, [data, saveSettings, syncDisplayRules]);
  return { displayRules, extensionSettingsRef, settingsState, saveSettings, saveSettingsDebounced, persistExtensionSettingsNow, saveExtensionSettings };
}
