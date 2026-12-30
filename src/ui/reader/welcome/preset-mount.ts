import type { variableMode } from '../preset-variables';

export type PresetPage = 'daily' | 'style' | 'custom-settings';
export type PresetState = 'waiting' | 'ready' | 'saving' | 'invalid' | 'missing';
export type PresetReport = (status: PresetState, message?: string) => void;

// Keep the real assistant mounted so the sidebar and desktop run the same
// validation, worldbook updates and queued saves.
export function mountPreset(container: HTMLElement, source: HTMLElement, page: PresetPage,
  report: PresetReport, presetStyle: string, readMode: typeof variableMode) {
  const root = source.getRootNode();
  const app = source.closest<HTMLElement>('.destined-root');
  if (!app || !(root instanceof ShadowRoot) || !root.host.isConnected) return;
  const host = root.host;
  let activeTab = page;
  const state = (next: PresetState) => report(next);
  const missing = (why: string) => report('missing', why);
  const parent = host.parentNode!;
  const sibling = host.nextSibling;
  const css = document.createElement('style');
  css.textContent = presetStyle;
  root.append(css);
  host.setAttribute('data-quick-helper', '');
  container.append(host);
  const panel = () => app.querySelector<HTMLElement>('.panel-slot .panel');
  const tab = (id: string) => [...app.querySelectorAll<HTMLButtonElement>('nav.tabs [data-tab]')]
    .find(button => button.dataset.tab === id);
  const wasOpen = !!panel();
  const originalStyle = panel()?.style.cssText;
  if (!wasOpen) source.click();
  const previous = app.querySelector<HTMLElement>('nav.tabs .active')?.dataset.tab;
  let settling = 0;
  let disposed = false;
  let seen = false;
  let frame = 0;
  const applied = new Set<string>();
  let checking = 0;

  // Let the original helper handle both writes, including world-book sync.
  // A write can replace the entire tab, so re-query before each change.
  function dailyDefaults(current: HTMLElement) {
    const daily = current.querySelector('.content-daily');
    if (!daily) return false;
    const { main, waiting, failed } = readMode(daily);
    const summary = daily.querySelector<HTMLInputElement>('input[data-action="toggle"][aria-label*="回复摘要"]');
    if (waiting) {
      if (!checking) checking = window.setTimeout(() => {
        checking = 0;
        missing('世界书同步时间较长，请重新加载助手，或先沿用当前设置。');
      }, 12000);
      state('saving');
      return true;
    }
    window.clearTimeout(checking);
    checking = 0;
    if (failed) {
      missing('主 API 与世界书尚未同步，请重新加载助手后重试。');
      return true;
    }
    const target = main ?? (summary && !summary.checked ? summary : undefined);
    if (!target) return false;
    const name = main ? '主 API' : '回复摘要';
    if (target.disabled || applied.has(name)) {
      missing('未能启用' + name + '。请重新加载助手，或暂时沿用现有预设。');
      return true;
    }
    applied.add(name);
    changed();
    target.click();
    return true;
  }

  function inspect() {
    frame = 0;
    if (disposed) return;
    const current = panel();
    if (!current) {
      if (seen) missing('助手已关闭。可重新加载，或保留现有设置。');
      return;
    }
    seen = true;
    // On narrow windows the helper applies viewport dimensions inline
    // with !important, including on each re-render and orientation change.
    // Let the quick setup container size this panel instead.
    if (current.style.getPropertyPriority('width') || current.style.getPropertyPriority('height')) {
      for (const prop of ['inset', 'width', 'height']) current.style.removeProperty(prop);
    }
    const target = activeTab;
    const button = tab(target);
    if (!button) return missing('当前预设没有开放这一页。可继续下一步，或稍后更换预设。');
    const body = current.querySelector<HTMLElement>('.content');
    if (!body?.classList.contains('content-' + target)) {
      button.click();
      const next = current.querySelector<HTMLElement>('.content');
      if (!next?.classList.contains('content-' + target)) return missing('无法打开这一页，请重新加载助手。');
      next.scrollTop = 0;
    }
    const invalid = current.querySelector('.status-error') ||
      [...current.querySelectorAll('.field-error')].some(node => !!node.textContent?.trim());
    if (settling || current.querySelector('.status-saving')) return state('saving');
    if (target === 'daily' && !invalid && dailyDefaults(current)) return;
    state(invalid ? 'invalid' : 'ready');
  }
  function schedule() {
    if (!frame && !disposed) frame = requestAnimationFrame(inspect);
  }
  function changed() {
    // Text inputs in the helper queue changes for 300 ms, before its
    // status footer starts reporting the save. Do not tear down that queue.
    window.clearTimeout(settling);
    settling = window.setTimeout(() => { settling = 0; inspect(); }, 420);
    state('saving');
  }
  // Choices such as a style or dialogue ratio are buttons. They enqueue
  // a write too, but unlike a text field they never emit input or change.
  function choose(event: Event) {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('.content-daily [data-action="variable-mode"]:not([data-value="main"])')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.target.closest('.content button[data-action]')) changed();
  }
  const observer = new MutationObserver(schedule);
  observer.observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'disabled', 'aria-pressed', 'checked'] });
  root.addEventListener('click', choose, true);
  root.addEventListener('input', changed, true);
  root.addEventListener('change', changed, true);
  const timeout = window.setTimeout(() => {
    if (!seen) missing('预设助手加载较慢。可以重试，或先用当前预设开始。');
  }, 6500);
  inspect();
  return {
    open(next: PresetPage) {
      activeTab = next;
      inspect();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      window.clearTimeout(timeout);
      window.clearTimeout(checking);
      window.clearTimeout(settling);
      cancelAnimationFrame(frame);
      root.removeEventListener('click', choose, true);
      root.removeEventListener('input', changed, true);
      root.removeEventListener('change', changed, true);
      if (host.parentNode === container) {
        if (previous && panel()) tab(previous)?.click();
        if (!wasOpen) panel()?.querySelector<HTMLButtonElement>('[data-action="close"]')?.click();
        else if (panel() && originalStyle !== undefined) panel()!.style.cssText = originalStyle;
        host.removeAttribute('data-quick-helper');
        css.remove();
        if (parent.isConnected) parent.insertBefore(host, sibling?.parentNode === parent ? sibling : null);
      }
    },
  };
}
