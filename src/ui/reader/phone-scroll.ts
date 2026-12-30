type Anchor = 'latest' | 'end' | 'reading';

// Keep the scroll inside the transcript. Safari may also scroll the page when
// scrollIntoView() is used as the keyboard, draft and final reply trade places.
export function placePhoneReply(end: HTMLDivElement, paper: HTMLDivElement | null, target: Anchor,
  onRead: () => void) {
  const stream = end.parentElement;
  if (!stream || target === 'reading') return;
  let following = true;
  let raf = 0;

  function place() {
    raf = 0;
    if (!following || !stream?.isConnected || !stream.clientHeight || stream.inert) return;
    if (target === 'end' || !paper) {
      stream.scrollTop = stream.scrollHeight;
      return;
    }
    if (!paper.isConnected) return;
    const layout = getComputedStyle(stream);
    const gap = parseFloat(layout.rowGap) || 0;
    const inset = parseFloat(layout.paddingTop) || 0;
    // A short floor also needs enough space below it to bring its heading to
    // the top. Never scroll the first floor, a sibling pane or the document.
    const room = Math.max(0, stream.clientHeight - paper.offsetHeight - gap - inset);
    const basis = room > 0 ? '0 0 ' + room + 'px' : '';
    if (end.style.flex !== basis) end.style.flex = basis;
    const viewport = stream.getBoundingClientRect();
    const zoom = viewport.width / stream.offsetWidth || 1;
    const distance = (paper.getBoundingClientRect().top - viewport.top) / zoom - inset;
    if (Math.abs(distance) > 0.75) stream.scrollTop += distance;
  }
  const schedule = () => { if (following && !raf) raf = requestAnimationFrame(place); };
  const resize = new ResizeObserver(schedule);
  function observeRows() {
    resize.disconnect();
    resize.observe(stream!);
    for (const row of Array.from(stream!.children)) {
      if (row !== end) resize.observe(row);
    }
  }
  const rows = new MutationObserver(() => { observeRows(); schedule(); });
  const input = ['touchstart', 'pointerdown', 'wheel', 'keydown'];
  const stop = () => {
    following = false;
    if (raf) cancelAnimationFrame(raf);
    resize.disconnect();
    rows.disconnect();
    for (const name of input) stream.removeEventListener(name, read, true);
  };
  function read() {
    stop();
    onRead();
  }
  // Retain space after the first touch so that starting to scroll does not
  // snap a short reply down. Discard it on the next turn or a save change.
  for (const name of input) stream.addEventListener(name, read, { passive: true, capture: true });
  place();
  observeRows();
  rows.observe(stream, { childList: true });
  schedule();
  const timer = window.setTimeout(schedule, 320);
  return () => {
    clearTimeout(timer);
    stop();
    end.style.flex = '';
  };
}
