// Concatenating CSS files with a byte order mark can turn the first class
// selector into a nonexistent element type. Leave strings and content alone.
export function repairCardCss(css: string) {
  return css.replace(/(^|[}\n\r])([ \t]*)\uFEFF(?=[.#:@\[*])/g, '$1$2');
}

// In the controller-backed letter the track label opens the lobby. Unlike
// the standalone player it never reveals the record that owns togglePlay.
export function bindLetterPlayer(doc: Document) {
  const record = doc.querySelector<HTMLElement>('.music-station #record-btn[data-reader-action="music"]');
  const menu = doc.querySelector<HTMLElement>('.music-station #track-btn[data-reader-action="music-menu"]');
  if (!record || !menu) return;
  record.classList.add('revealed');
  // The letter already handles click, Enter and Space. Keep playback state
  // with its shared controller so switching floors never starts a new player.
  for (const control of [record, menu]) {
    control.setAttribute('role', 'button');
    control.tabIndex = 0;
  }
  menu.title = '打开读者菜单';
  const sync = () => {
    record.title = record.classList.contains('is-playing') ? '暂停音乐' : '播放音乐';
    record.setAttribute('aria-label', record.title);
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(record, {attributes:true, attributeFilter:['class']});
  return () => observer.disconnect();
}

export function repairCardStyles(doc: Document) {
  for (const el of doc.querySelectorAll('style:not([data-tavern-icons])')) {
    const css = el.textContent;
    if (!css?.includes('\uFEFF')) continue;
    const clean = repairCardCss(css);
    if (clean !== css) el.textContent = clean;
  }
}
