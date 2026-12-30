// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { bindCardPalette } from '../card-palette';
import { readerEnglishName } from '../reader-brand';
import base from './base.css?raw';
import selection from './selection.css?raw';
import creator from './creator.css?raw';
import sky from './sky.svg?raw';
import './chrome.css';

// Only these two opening applications own these structures. The rest of the
// card (prose, status, character dialogs) and other cards keep their own styles.
function application(doc: Document) {
  if (doc.querySelector('#app .selector-scroll .page-title-section .page-super-title')) return 'selection';
  if (doc.querySelector('#app .creator-app > .layout .header-controls .points-display')) return 'creator';
}

export const openingTokens = [
  'ink-bg',
  'ink-header',
  'ink-surface',
  'ink-surface-2',
  'ink-border',
  'ink-border-strong',
  'ink-text',
  'ink-text-bright',
  'ink-text-muted',
  'ink-accent',
  'ink-dialogue',
  'ink-danger',
  'ink-warn',
  'ink-quote-text',
  'ink-menu-shadow',
  'glow',
  'shine',
  'action',
  'action-ink',
  'lit',
  'ui-face',
  'gate-ink',
  'gate-roman',
  'gate-art',
  'sky',
] as const;

// The creator replaces its information step when the user visits another step.
// Keep its reactive text and form fields intact, moving only our own button.
function bindPersonaShortcut(doc: Document, openPersonas: () => void) {
  const app = doc.querySelector('#app')!;
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'tavern-persona-shortcut';
  button.textContent = '玩家设置';
  const navigate = () => {
    // The creator normally defers draft writes. Let it flush before a rename
    // can reload the frame. The hidden step stays alive if the player returns.
    const view = doc.defaultView;
    if (view) view.dispatchEvent(new view.PageTransitionEvent('pagehide', { persisted: true }));
    openPersonas();
  };
  button.addEventListener('click', navigate);
  const attach = () => {
    if (!button.isConnected) app.querySelector('.creator-app .basic-info .persona-notice')?.append(button);
  };
  const observer = new MutationObserver(attach);
  observer.observe(app, { childList: true, subtree: true });
  attach();
  return () => {
    observer.disconnect();
    button.removeEventListener('click', navigate);
    button.remove();
  };
}

export function bindOpeningTheme(frame: HTMLElement, doc: Document, openPersonas?: () => void,
    host = frame.closest('.st-opening-body')?.closest('.app-shell.is-codex')) {
  if (!host) return;

  let sheet: HTMLStyleElement | undefined;
  const root = doc.documentElement;
  let detachPalette: (() => void) | undefined;
  let detachShortcut: (() => void) | undefined;
  // Card loaders replace the body contents after the initial frame load. Wait
  // for a real mount. Never wrap, clone or reparent the application's controls.
  const mount = () => {
    const kind = application(doc);
    if (!kind) return;
    pending.disconnect();
    if (kind === 'creator' && openPersonas) detachShortcut = bindPersonaShortcut(doc, openPersonas);
    if (kind === 'selection') {
      const subtitle = doc.querySelector('#app .page-title-section .page-subtitle-english');
      if (subtitle) {
        subtitle.textContent = readerEnglishName;
        subtitle.setAttribute('lang', 'en');
      }
    }
    root.setAttribute('data-tavern-opening', kind);
    frame.setAttribute('data-tavern-opening', kind);
    sheet = doc.createElement('style');
    sheet.dataset.tavernOpening = kind;
    sheet.textContent =
      ':root { --op-sky: url("data:image/svg+xml,' +
      encodeURIComponent(sky) +
      '"); }\n' +
      base +
      '\n' +
      (kind === 'selection' ? selection : creator);
    doc.head.appendChild(sheet);
    detachPalette = bindCardPalette(host, sheet, openingTokens);
  };
  const pending = new MutationObserver(mount);
  pending.observe(doc.body, { childList: true, subtree: true });
  mount();

  return () => {
    pending.disconnect();
    detachShortcut?.();
    detachPalette?.();
    if (!sheet) return;
    root.removeAttribute('data-tavern-opening');
    frame.removeAttribute('data-tavern-opening');
    sheet.remove();
  };
}
