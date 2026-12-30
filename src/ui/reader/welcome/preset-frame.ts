import type { PresetPage, PresetReport } from './preset-mount';

type Movable = HTMLElement & { moveBefore?(node: Node, before: Node | null): void };

// A modal dialog makes the rest of the document inert. Atomic reparenting
// keeps the same running scripts, in-memory state and pending writes alive.
export function mountFramedPrime(container: Movable, page: PresetPage, report: PresetReport) {
  const key = crypto.getRandomValues(new Uint32Array(4)).join('-');
  let frame: HTMLIFrameElement | null = null;
  let parent: Movable | null = null;
  let sibling: ChildNode | null = null;
  let active = page;
  let disposed = false;
  const send = (type: string) => frame?.contentWindow?.postMessage({ type, key, page: active }, '*');
  function probe() {
    if (disposed || parent) return;
    frame = document.querySelector<HTMLIFrameElement>('iframe[title="MVU Zod Background Sandbox"]');
    send('pod:prime-probe');
  }
  const probeTimer = window.setInterval(probe, 150);
  const timeout = window.setTimeout(() => {
    window.clearInterval(probeTimer);
    report('missing', '暂时没有找到预设助手。请检查当前预设和助手脚本，也可以沿用现有设置。');
  }, 9000);
  const stopTimers = () => {
    window.clearTimeout(timeout);
    window.clearInterval(probeTimer);
  };
  function receive(event: MessageEvent) {
    const msg = event.data;
    if (!frame || event.source !== frame.contentWindow || msg?.key !== key || disposed) return;
    if (msg.type === 'pod:prime-ready' && !parent && frame.parentElement && typeof msg.scriptId === 'string') {
      window.clearInterval(probeTimer);
      parent = frame.parentElement;
      sibling = frame.nextSibling;
      if (typeof container.moveBefore !== 'function') {
        stopTimers();
        report('missing', '当前侧栏版本不支持显示助手。请更新 Antigravity，或在桌面版中完成设置。');
        return;
      }
      container.moveBefore(frame, null);
      frame.dataset.quickHelper = '';
      frame.dataset.scriptId = msg.scriptId;
      frame.addEventListener('pod:prime-detach', dispose);
      send('pod:prime-open');
    } else if (msg.type === 'pod:prime-state' && parent && ['saving','ready','invalid','missing'].includes(msg.state)) {
      stopTimers();
      report(msg.state, typeof msg.message === 'string' ? msg.message : '');
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    stopTimers();
    window.removeEventListener('message', receive);
    if (frame && parent && frame.parentElement === container) {
      frame.removeEventListener('pod:prime-detach', dispose);
      send('pod:prime-close');
      delete frame.dataset.quickHelper;
      delete frame.dataset.scriptId;
      if (parent.isConnected) parent.moveBefore?.(frame, sibling?.parentNode === parent ? sibling : null);
    }
  }
  window.addEventListener('message', receive);
  probe();
  return { open(next: PresetPage) {
    active = next;
    if (parent) send('pod:prime-open');
  }, dispose };
}
