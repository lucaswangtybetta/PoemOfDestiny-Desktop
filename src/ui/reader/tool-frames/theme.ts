// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import paletteCss from './palette.css?raw';
import libraryCss from './library.css?raw';
import assistantCss from './assistant.css?raw';
import tabsCss from '../helper-tabs.css?raw';
import { applyReaderMode } from '../preset-variables';

export const toolTokens = [
  'ink-bg', 'ink-header', 'ink-surface', 'ink-surface-2', 'ink-border', 'ink-border-strong',
  'ink-text', 'ink-text-bright', 'ink-text-muted', 'ink-text-dim', 'ink-quote-text',
  'ink-danger', 'ink-dialogue', 'ink-warn', 'ink-menu-shadow', 'ink-toggle-on',
  'ink-toggle-knob', 'glow', 'lit', 'ui-face', 'gate-ink', 'gate-roman',
];
const followKey = 'tavern.reader.preset-assistant.follow';
const followOption = 'tavern-reader';
const themeSelect = '.destined-root .theme-control select[data-action="ui-theme"]';
const followAttr = 'data-tavern-follow';

function sheet(text: string) {
  const s = new CSSStyleSheet();
  s.replaceSync(text);
  return s;
}

// Both launchers render outside .app-shell. Share only private palette tokens
// with the library and the helper's shadow tree. Never restyle the card viewer.
export function installToolFrames(shell = document.querySelector<HTMLElement>('.app-shell.is-codex')) {
  if (!shell || typeof CSSStyleSheet === 'undefined' || !CSSStyleSheet.prototype.replaceSync ||
    !('adoptedStyleSheets' in document)) return;
  const palette = sheet(paletteCss);
  const library = sheet(libraryCss);
  const assistant = sheet(tabsCss + '\n' + assistantCss);
  const style = (palette.cssRules[0] as CSSStyleRule).style;
  const sync = () => {
    const source = getComputedStyle(shell);
    for (const token of toolTokens) {
      style.setProperty('--tf-' + token.replace(/^ink-/, ''), source.getPropertyValue('--' + token));
    }
    style.setProperty('--tf-scheme', source.colorScheme);
    // The library expects separate space-delimited channels for translucent outlines.
    const glow = source.getPropertyValue('--glow').trim();
    const rgb = /^#[\da-f]{6}$/i.test(glow)
      ? [1, 3, 5].map(i => parseInt(glow.slice(i, i + 2), 16)) : glow.match(/[\d.]+/g)?.slice(0, 3);
    if (rgb?.length === 3) style.setProperty('--tf-rgb', rgb.join(' '));
  };
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, palette, library];
  const observer = new MutationObserver(sync);
  observer.observe(shell, { attributes: true, attributeFilter: ['data-ui-theme', 'style'] });
  sync();

  let follow = true;
  try { follow = localStorage.getItem(followKey) !== 'off'; } catch { /* Private browser. */ }
  const attached = new Set<ShadowRoot>();
  function apply(root: ShadowRoot) {
    root.host.toggleAttribute(followAttr, follow);
    const select = root.querySelector<HTMLSelectElement>(themeSelect);
    if (!select) return;
    if (!select.querySelector('option[value="' + followOption + '"]')) {
      select.prepend(new Option('跟随酒馆', followOption));
    }
    if (follow && select.value !== followOption) select.value = followOption;
  }
  function choose(event: Event) {
    const el = event.target;
    if (!(el instanceof HTMLSelectElement) || !el.matches(themeSelect)) return;
    const selected = el.value === followOption;
    // Only our option is reader-owned. Native themes still reach the helper's
    // own change handler and persistence with the same values as before.
    if (selected) event.stopImmediatePropagation();
    if (follow === selected) return;
    follow = selected;
    try { localStorage.setItem(followKey, follow ? 'on' : 'off'); } catch { /* In-memory only. */ }
    for (const root of attached) apply(root);
  }
  function detach(root: ShadowRoot) {
    attached.delete(root);
    root.removeEventListener('input', choose, true);
    root.removeEventListener('change', choose, true);
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter(s => s !== palette && s !== assistant);
    root.host.removeAttribute(followAttr);
    const select = root.querySelector<HTMLSelectElement>(themeSelect);
    if (select) {
      const restore = select.value === followOption;
      select.querySelector('option[value="' + followOption + '"]')?.remove();
      const theme = select.closest<HTMLElement>('.destined-root')?.dataset.theme;
      if (restore && theme) select.value = theme;
    }
  }
  return {
    inspect(root: ShadowRoot) {
      if (!attached.has(root)) {
        if (!root.querySelector('.destined-root')) return;
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, palette, assistant];
        root.addEventListener('input', choose, true);
        root.addEventListener('change', choose, true);
        attached.add(root);
      }
      apply(root);
      applyReaderMode(root);
    },
    prune() { for (const root of attached) if (!root.host.isConnected) detach(root); },
    dispose() {
      observer.disconnect();
      for (const root of attached) detach(root);
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== palette && s !== library);
    },
  };
}
