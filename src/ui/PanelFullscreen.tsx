import React, { useCallback, useEffect, useRef, useState } from 'react';
import { callAppTool, type AppRpcClient } from './app-rpc';

const storageKey = 'tavern:panelFullscreenShortcut';
const presetChoices = ['', 'Alt+Shift+F', 'Ctrl+Shift+F', 'Alt+Shift+Enter', 'F9', 'F10'];
const customOptionValue = '__custom__';
const modifierCodes = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
]);
const functionKeyPattern = /^F([1-9]|1\d|2[0-4])$/;

export function fullscreenErrorMessage(error: unknown) {
  const message = String(error);
  return message.includes('Unknown app action: story_app_toggle_fullscreen')
    ? '更新后请重启酒馆 MCP 服务。打开「插件 → 已安装 → TavernInAGY → MCP」，在 tavern-in-agy 右侧选择「更多操作 → 重启」。'
    : message;
}

export function formatFullscreenShortcut(e: KeyboardEvent): string | null {
  if (e.metaKey || e.code === 'Escape' || modifierCodes.has(e.code)) return null;
  const key = e.code.replace(/^Key([A-Z])$/, '$1').replace(/^Digit([0-9])$/, '$1');
  if (!key) return null;
  if (!functionKeyPattern.test(key) && !e.ctrlKey && !e.altKey) return null;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

export function matchesFullscreenKey(e: KeyboardEvent, shortcut: string) {
  if (!shortcut || e.repeat || e.isComposing || e.metaKey || e.defaultPrevented) return false;
  const target = e.target as HTMLElement | null;
  if (target?.isContentEditable || target?.closest?.('input,textarea,select,[role="textbox"],[data-shortcut-recorder]')) return false;
  return formatFullscreenShortcut(e) === shortcut;
}

function readLocalShortcut(): string {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && presetChoices.includes(saved)) return saved;
  } catch { /* Some embedded hosts have no persistent storage. */ }
  return '';
}

function writeLocalShortcut(value: string) {
  try { localStorage.setItem(storageKey, value); } catch { /* Best-effort cache. */ }
}

export function usePanelFullscreen(
  app: React.RefObject<AppRpcClient | null>,
  companion: boolean,
  notify: (message: string) => void,
  savedShortcut: string | undefined,
  onSaveShortcut: (shortcut: string) => Promise<string | undefined>,
) {
  const available = !companion && typeof navigator !== 'undefined' && /Win/.test(navigator.platform);
  const [legacy] = useState(() => available ? readLocalShortcut() : '');
  const shortcut = savedShortcut ?? legacy;
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (available && savedShortcut !== undefined) writeLocalShortcut(savedShortcut);
  }, [available, savedShortcut]);

  async function persistShortcut(next: string) {
    if (saving) return;
    setSaving(true);
    setMessage('');
    try {
      // 老版本 MCP 可能忽略未知字段，只有配置回读一致才算保存成功。
      if (await onSaveShortcut(next) !== next) throw new Error('未收到配置确认，请重启酒馆 MCP 服务后重试');
    } catch (error) {
      const detail = `快捷键保存失败：${String(error)}`;
      setMessage(detail);
      notify(detail);
    } finally {
      setSaving(false);
    }
  }

  const toggle = useCallback(async () => {
    if (!app.current || busy.current) return;
    busy.current = true;
    setMessage('正在调整窗口…');
    try {
      const result = await callAppTool(app.current, 'story_app_toggle_fullscreen');
      if (result.isError) throw new Error(result.content?.[0]?.type === 'text' ? result.content[0].text : '全屏失败');
      setMessage('');
    } catch (error) {
      const detail = fullscreenErrorMessage(error);
      setMessage(detail);
      notify(detail);
    } finally {
      busy.current = false;
    }
  }, [app, notify]);

  useEffect(() => {
    if (!available || !shortcut) return;
    const controller = new AbortController();
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted || !matchesFullscreenKey(e, shortcut)) return;
      e.preventDefault();
      e.stopPropagation();
      void toggle();
    };
    // Keyboard events inside a same-origin theater frame do not bubble to the reader.
    function attach(doc: Document) {
      const options = { capture: true, signal: controller.signal };
      doc.addEventListener('keydown', onKey, options);
      doc.addEventListener('load', onLoad, options);
      doc.querySelectorAll('iframe').forEach(attachFrame);
    }
    function attachFrame(frame: HTMLIFrameElement) {
      try {
        if (frame.contentDocument) attach(frame.contentDocument);
      } catch {
        /* Ignore cross-origin or sandbox-restricted iframes. */
      }
    }
    function onLoad(e: Event) {
      const frame = e.target as HTMLIFrameElement;
      if (frame?.tagName === 'IFRAME') attachFrame(frame);
    }
    attach(document);
    return () => controller.abort();
  }, [available, shortcut, toggle]);

  if (!available) return null;
  return <div className="card-box">
    <div className="row">
      <strong>面板全屏 · Windows</strong>
      <button className="btn btn-xs" onClick={() => void toggle()}>切换全屏</button>
    </div>
    <ShortcutPicker shortcut={shortcut} saving={saving} save={persistShortcut} />
    <div className="muted">临时调整当前窗口，隐藏主对话。按 Esc、再次切换或切到其他窗口退出。快捷键仅在酒馆内非输入区域生效。</div>
    {message && <div role="status">{message}</div>}
  </div>;
}

// 全屏快捷键在所有页面生效，录制只属于外观页。焦点离开或切页卸载即停止录制。
function ShortcutPicker({ shortcut, saving, save }: {
  shortcut: string;
  saving: boolean;
  save: (value: string) => Promise<void>;
}) {
  const [recording, setRecording] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const isCustom = !!shortcut && !presetChoices.includes(shortcut);
  function start() {
    setInvalid(false);
    setRecording(true);
  }
  function record(event: React.KeyboardEvent<HTMLButtonElement>) {
    const e = event.nativeEvent;
    if (e.code === 'Tab' && !e.ctrlKey && !e.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (e.repeat || e.isComposing || modifierCodes.has(e.code)) return;
    if (e.code === 'Escape') {
      setRecording(false);
      return;
    }
    const combo = formatFullscreenShortcut(e);
    if (!combo) {
      setInvalid(true);
      return;
    }
    setRecording(false);
    void save(combo);
  }
  return <>
    <label className="row">切换快捷键
      <select disabled={saving || recording} value={recording || isCustom ? customOptionValue : shortcut}
        onChange={event => {
          const value = event.target.value;
          if (value === customOptionValue) start();
          else void save(value);
        }}>
        {presetChoices.map(key => <option key={key} value={key}>{key || '关闭'}</option>)}
        <option value={customOptionValue}>{isCustom ? `自定义（${shortcut}）` : '自定义…'}</option>
      </select>
    </label>
    {recording ? (
      <div className="row">
        <span className="muted" role="status">
          {invalid ? '请使用 F1–F24，或搭配 Ctrl / Alt 的组合键' : '请按下快捷键，按 Esc 取消'}
        </span>
        <button key="record" autoFocus data-shortcut-recorder type="button" className="btn btn-xs"
          onKeyDown={record} onBlur={() => setRecording(false)} onClick={() => setRecording(false)}>取消录制</button>
      </div>
    ) : isCustom && (
      <div className="row">
        <span className="muted">当前自定义：{shortcut}</span>
        <button key="restart" type="button" className="btn btn-xs" disabled={saving} onClick={start}>重新录制</button>
      </div>
    )}
  </>;
}
