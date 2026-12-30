// The helper can restore a mode from its bound worldbooks after opening.
// Choose through its own control so it updates the preset and the books together.
export function variableMode(daily: Element) {
  const main = daily.querySelector<HTMLButtonElement>('[data-action="variable-mode"][data-value="main"]');
  const link = daily.querySelector('.world-link-status');
  const waiting = !!link?.matches('.idle, .checking');
  const failed = link?.matches('.warning') && /切换未完成|检查未完成|世界书存在未完成项/.test(link.textContent || '');
  const selected = main?.getAttribute('aria-pressed') === 'true' || main?.classList.contains('selected');
  return { main: selected ? null : main, waiting, failed };
}

const attempted = new WeakSet<Element>();

// Quick setup owns its save indicator and waits for the same operation itself.
export function applyReaderMode(root: ShadowRoot) {
  if (root.host.hasAttribute('data-quick-helper')) return;
  const daily = root.querySelector('.destined-root .panel .content-daily');
  if (!daily) return;
  const { main, waiting, failed } = variableMode(daily);
  if (waiting || daily.closest('.panel')?.querySelector('.status-saving')) return;
  if (!main) {
    if (!failed) attempted.delete(daily);
    return;
  }
  if (main.disabled || attempted.has(daily)) return;
  attempted.add(daily);
  main.click();
}
