// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { bindLetterPlayer, repairCardStyles } from './card-document';
export { repairCardCss } from './card-document';
import cardLayout from './card-layout.css?raw';
import { bindActionOptions } from './action-options';
import { bindCardCanvas } from './card-palette';
import { bindOpeningTheme } from './opening/opening-theme';
import { bindFramePalette } from '../compat/embedded/host';
import { getCompanionBootMeta } from '../companion-client';

// A card's iframe can span several screens of the story. "fixed" inside it
// covers that entire height, even when only a small part of the card is visible.
const overlays = '[class*="overlay" i],[class*="backdrop" i],[class*="mask" i],[id*="backdrop" i],[id*="overlay" i],[role="dialog"],[aria-modal="true"]';
const fitted = 'data-tavern-visible-modal';

export function visibleCardArea(top: number, height: number, viewTop: number, viewBottom: number) {
  if (height <= 0 || viewBottom <= viewTop || top >= viewBottom || top + height <= viewTop) return;
  const start = Math.max(0, Math.ceil(viewTop - top));
  const end = Math.min(height, Math.floor(viewBottom - top));
  // Avoid crushing the dialog into a sliver while the card enters the view.
  const available = Math.min(height, Math.max(end - start, Math.min(320, viewBottom - viewTop)));
  const above = Math.min(start, height - available);
  return { above, below: height - available - above, available };
}

function observeDocument(frame: HTMLIFrameElement, stream: Element, doc: Document, openPersonas?: () => void) {
  if (!doc.body) return;
  const style = doc.createElement('style');
  style.textContent = `
    [${fitted}] {
      box-sizing: border-box !important;
      padding-top: var(--tavern-above) !important;
      padding-bottom: var(--tavern-below) !important;
    }
    [${fitted}] > :only-child {
      box-sizing: border-box;
      min-height: 0 !important;
      max-height: var(--tavern-dialog-height) !important;
    }
    @media (max-width: 480px) {
      [${fitted}] [role="tablist"] {
        flex-wrap: wrap;
        row-gap: 4px;
      }
      [${fitted}] [role="tablist"] > [role="tab"] {
        flex: 1 0 auto;
        min-width: 0;
        padding-inline: 4px;
      }
    }
    ${cardLayout}
  `;
  doc.head.appendChild(style);
  const detachCanvas = bindCardCanvas(frame, doc);
  const detachPlayer = bindLetterPlayer(doc);
  const detachOpening = bindOpeningTheme(frame, doc, openPersonas);
  let detachOptions = bindActionOptions(frame, doc);
  let raf = 0;
  let watch = false;
  const queue = () => { if (!raf) raf = requestAnimationFrame(place); };
  const size = new ResizeObserver(queue);
  function track(active: boolean) {
    if (active === watch) return;
    watch = active;
    if (active) {
      stream.addEventListener('scroll', queue, {passive:true});
      window.addEventListener('resize', queue);
      size.observe(frame);
      size.observe(stream);
    } else {
      stream.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      size.disconnect();
    }
  }

  function place() {
    raf = 0;
    if (!frame.isConnected || frame.contentDocument !== doc) return;
    const rect = frame.getBoundingClientRect();
    const view = stream.getBoundingClientRect();
    const scale = rect.height / frame.clientHeight || 1;
    const area = visibleCardArea(rect.top / scale, frame.clientHeight, Math.max(0, view.top) / scale,
      Math.min(window.innerHeight, view.bottom) / scale);
    let active = false;
    for (const overlay of doc.querySelectorAll<HTMLElement>(overlays + ',[' + fitted + ']')) {
      const css = getComputedStyle(overlay);
      const fit = css.position === 'fixed' && ['flex','grid'].includes(css.display) &&
        css.alignItems === 'center' && overlay.offsetHeight >= frame.clientHeight - 2 &&
        overlay.childElementCount === 1 && overlay.matches(overlays);
      active ||= fit;
      if (!fit || !area || (area.above === 0 && area.below === 0) || doc.fullscreenElement) {
        overlay.removeAttribute(fitted);
        continue;
      }
      // Preserve the full backdrop and its click handling. Only move the
      // centered panel into view, leaving the card's own scroll region intact.
      if (!overlay.hasAttribute(fitted)) overlay.setAttribute(fitted, '');
      const vars = style.sheet?.cssRules[0] as CSSStyleRule | undefined;
      if (!vars) continue;
      const set = (key: string, n: number) => {
        if (vars.style.getPropertyValue(key) !== n + 'px') vars.style.setProperty(key, n + 'px');
      };
      set('--tavern-above', area.above);
      set('--tavern-below', area.below);
      set('--tavern-dialog-height', Math.max(1, area.available - 16));
    }
    track(active);
  }

  const observer = new MutationObserver(records => {
    let styles = false;
    for (const record of records) {
      if (record.target.nodeName === 'STYLE') styles = true;
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && (node.nodeName === 'STYLE' || (node as Element).querySelector('style'))) styles = true;
      }
    }
    if (styles) repairCardStyles(doc);
    if (!detachOptions && doc.getElementById('opt-shell')) detachOptions = bindActionOptions(frame, doc);
    queue();
  });
  repairCardStyles(doc);
  observer.observe(doc.documentElement,{childList:true, subtree:true, attributes:true, attributeFilter:['class','hidden','style']});
  doc.addEventListener('fullscreenchange',queue);
  queue();
  return () => {
    observer.disconnect();
    detachCanvas?.();
    detachPlayer?.();
    detachOpening?.();
    detachOptions?.();
    doc.removeEventListener('fullscreenchange',queue);
    track(false);
    cancelAnimationFrame(raf);
    style.remove();
    for (const el of doc.querySelectorAll('[' + fitted + ']')) el.removeAttribute(fitted);
  };
}

export function bindCardViewport(frame: HTMLIFrameElement, openPersonas?: () => void) {
  const stream = frame.closest('.chat-stream');
  if (!stream || typeof ResizeObserver === 'undefined') return;
  let dispose: (() => void) | undefined;
  const attach = () => {
    dispose?.();
    const doc = frame.contentDocument;
    dispose = doc ? observeDocument(frame, stream, doc, openPersonas)
      : getCompanionBootMeta()?.podPanel ? bindFramePalette(frame, 'card', openPersonas) : undefined;
  };
  frame.addEventListener('load', attach);
  attach();
  return () => {
    frame.removeEventListener('load', attach);
    dispose?.();
  };
}
