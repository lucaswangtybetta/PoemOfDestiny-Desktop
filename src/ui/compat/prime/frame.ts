import type { mountPreset, PresetPage, PresetReport } from '../../reader/welcome/preset-mount';
import type { installToolFrames } from '../../reader/tool-frames/theme';
import type { variableMode } from '../../reader/preset-variables';

// The sidebar cannot read this document. Only share the assistant's
// navigation, visibility and save status with it.
export function installPrimeFrame(scriptId: string, widgetId: string, mount: typeof mountPreset,
  readMode: typeof variableMode, css: string, theme: ReturnType<typeof installToolFrames>) {
  const parent = window.parent;
  const reply = (type: string, fields: Record<string, unknown> = {}) =>
    parent.postMessage({ type, widgetId, scriptId, ...fields }, '*');
  const launcher = () => document.getElementById('destined-settings-' + scriptId)?.shadowRoot
    ?.querySelector<HTMLElement>('.destined-root button[aria-label="打开命定预设助手"]');
  let key = '';
  let mounted: ReturnType<typeof mount>;
  let holder: HTMLElement | undefined;
  let previous: boolean | undefined;
  let observed: ShadowRoot | undefined;
  const report: PresetReport = (state, message) => reply('pod:prime-state', { key, state, message });
  const notify = () => {
    if (observed) theme?.inspect(observed);
    const open = !key && !!observed?.querySelector('.panel-slot .panel');
    if (open === previous) return;
    previous = open;
    reply('pod:prime-launcher', { open });
  };
  const observer = new MutationObserver(notify);
  function register() {
    const source = launcher();
    const root = source?.getRootNode();
    if (!source || !(root instanceof ShadowRoot)) return;
    if (observed !== root) {
      observed = root;
      observer.disconnect();
      observer.observe(root, { childList: true, subtree: true });
      const style = document.createElement('style');
      style.textContent = '.destined-root button[aria-label="打开命定预设助手"]{visibility:hidden!important}';
      root.append(style);
      document.documentElement.style.colorScheme = 'dark';
      for (const el of [document.documentElement, document.body]) {
        el.style.setProperty('background', 'transparent', 'important');
        el.style.setProperty('overflow', 'hidden', 'important');
      }
      notify();
    }
    return source;
  }
  // The import is asynchronous. Wait for its real shadow root even if the
  // welcome screen is skipped and no setup probe is ever sent.
  let attempts = 0;
  const timer = window.setInterval(() => {
    if (register() || ++attempts >= 120) window.clearInterval(timer);
  }, 100);
  function close() {
    mounted?.dispose();
    mounted = undefined;
    holder?.remove();
    holder = undefined;
    key = '';
    notify();
  }
  window.addEventListener('message', event => {
    if (event.source !== parent) return;
    const msg = event.data;
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('pod:prime-')) return;
    if (msg.type === 'pod:prime-toggle' && !key) {
      const close = observed?.querySelector<HTMLButtonElement>('.panel-slot .panel [data-action="close"]');
      if (close) close.click();
      else register()?.click();
      return;
    }
    if (typeof msg.key !== 'string' || !msg.key) return;
    if (msg.type === 'pod:prime-close') {
      if (msg.key === key) close();
      return;
    }
    const source = register();
    if (!source) return;
    if (msg.type === 'pod:prime-probe') return reply('pod:prime-ready', { key: msg.key });
    if (msg.type !== 'pod:prime-open' || !['daily', 'style', 'custom-settings'].includes(msg.page)) return;
    const page: PresetPage = msg.page;
    if (mounted && msg.key === key) return mounted.open(page);
    if (key) close();
    key = msg.key;
    holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;inset:0;z-index:2147483646';
    document.body.append(holder);
    mounted = mount(holder, source, page, report, css, readMode);
    if (!mounted) report('missing', '未能打开预设助手，请重新加载。');
    notify();
  });
}
