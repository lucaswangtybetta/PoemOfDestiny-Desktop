// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { bindCardPalette } from './card-palette';
import optionsCss from './action-options.css?raw';

export const readerTokens = [
  'ink-surface-2', 'ink-accent', 'ink-text-bright', 'ink-text-muted',
  'ink-danger', 'glow', 'gate-roman', 'ui-face', 'prose-font-size', 'prose-line-height',
];
export const floorTokens = ['ff-ink', 'ff-accent', 'ff-dim', 'ff-note', 'ff-good', 'ff-prose', 'ff-sans'];

// The card keeps ownership of mode, tags, feedback and click handlers. Only
// decorate the complete action picker, never unrelated cards with .opt-btn.
export function bindActionOptions(frame: HTMLElement, doc: Document, host = frame.closest('.app-shell.is-codex')) {
  const shell = doc.getElementById('opt-shell');
  if (!shell || !shell.querySelector('#opt-list') || !doc.getElementById('raw-options-data')) return;
  const bar = shell.querySelector('.opt-bar');
  if (!host || !bar?.querySelector('#mode-toggle-btn')) return;

  const heading = doc.createElement('h3');
  heading.className = 'tavern-options-heading';
  heading.textContent = '行动选项';
  bar.prepend(heading);
  const sheet = doc.createElement('style');
  sheet.textContent = optionsCss;
  doc.head.appendChild(sheet);
  const detach = bindCardPalette(host, sheet, readerTokens, { element: frame, tokens: floorTokens });
  frame.dataset.tavernOptions = '';
  return () => {
    detach();
    sheet.remove();
    heading.remove();
    delete frame.dataset.tavernOptions;
  };
}
