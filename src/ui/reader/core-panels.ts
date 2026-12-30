import {useEffect, useState} from 'react';

// This launcher chooses between the shared menu and a standalone application
// once, when its script executes. On a fresh import the matching helper and
// the message are loaded concurrently. Let the helper finish first, but keep
// standalone mode available if scripts are disabled or the host is offline.
export function useWidgetHostReady(mounted: boolean, html: string) {
  const waitsForHost = mounted && html.includes('id="booksea-game"') &&
    html.includes('window.parent.ReaderCore') && /\bmode\s*=\s*['"]host['"]/.test(html);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!waitsForHost) { setReady(false); return; }
    const host = window as Window & {ReaderCore?: {openBooksea?: unknown}};
    const start = performance.now();
    let timer: number | undefined;
    const check = () => {
      if (typeof host.ReaderCore?.openBooksea === 'function' || performance.now() - start >= 10000) {
        setReady(true);
      } else {
        timer = window.setTimeout(check, 80);
      }
    };
    check();
    return () => window.clearTimeout(timer);
  }, [waitsForHost]);
  return !waitsForHost || ready;
}

// Some remote helper runtimes mount their own full-screen srcdoc instead
// of an inline floor widget. Their styles have a separate viewport.
const panelStyles: Record<string, string> = {
  'quixote-core-book': `
    @media (max-width:760px) {
      .lg-vision-main .bk-row-end {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 145px), 1fr));
        gap: 8px;
      }
      .lg-vision-main .bk-row-end .bk-btn {
        width: 100%;
        min-width: 0;
        white-space: normal;
        overflow-wrap: anywhere;
      }
    }
  `,
  'amiya-core-terminal': `
    .tm-body .tm-dock { bottom: 0; margin-bottom: 0; }
    .tm-body .tm-btn:disabled { background: #233142; color: #bdcadd; }
    @media (max-width: 450px) {
      .ct-dock { gap: 7px; }
      .ct-dock > span { min-width: 60px; }
      .ct-dock .tm-btn { min-width: 0; padding-inline: 9px; }
    }
  `,
};

// One version of the cafe menu points to a missing image. Keep the card's
// original src (its controller compares it when switching outfits) and only
// use its "classic" artwork if that specific request fails.
const missingPortrait = 'https://img.baibai.cv/f/yeV2Fj/22-54-15-3016377526.png';
const classicPortrait = 'https://img.baibai.cv/f/8ovdsz/07-06-01-418606236.png';

function restoreCafePortrait(event: Event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.matches('#dlb-overlay #dlb-art') ||
      image.src !== missingPortrait || image.srcset) return;
  image.srcset = classicPortrait;
  const changed = new MutationObserver(() => {
    if (image.src === missingPortrait) return;
    changed.disconnect();
    if (image.srcset === classicPortrait) image.removeAttribute('srcset');
  });
  changed.observe(image, {attributes: true, attributeFilter: ['src']});
}

export function installCorePanels() {
  const attach = (event: Event) => {
    const frame = event.target;
    if (!(frame instanceof HTMLIFrameElement) || frame.parentElement !== document.body ||
        !frame.hasAttribute('srcdoc') || !Object.hasOwn(panelStyles,frame.id)) return;
    const doc = frame.contentDocument;
    if (!doc?.head || doc.head.querySelector('style[data-tavern-core-panel]')) return;
    const style = doc.createElement('style');
    style.setAttribute('data-tavern-core-panel', '');
    style.textContent = panelStyles[frame.id];
    doc.head.append(style);
  };
  document.addEventListener('load', attach, true);
  document.addEventListener('error', restoreCafePortrait, true);
  return () => {
    document.removeEventListener('load', attach, true);
    document.removeEventListener('error', restoreCafePortrait, true);
  };
}
