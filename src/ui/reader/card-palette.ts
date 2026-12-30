// Some embedded dialogue cards copy the frame's color-scheme into an inline
// style once at startup. Chromium paints an opaque canvas if that copy falls
// out of sync, even when both html and body have transparent backgrounds.
export function bindCardCanvas(frame: HTMLIFrameElement, doc: Document) {
  const host = frame.closest('.app-shell.is-codex');
  if (!host) return;
  const root = doc.documentElement;
  let previous = getComputedStyle(frame).colorScheme;
  const unpainted = (element: Element) => {
    const css = getComputedStyle(element);
    return css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none';
  };
  // The battle/crafting template draws individual sections on a transparent
  // canvas but leaves the document's color scheme unset.
  if (frame.hasAttribute('data-action-widget') && !root.style.colorScheme &&
      (previous === 'dark' || previous === 'light') && unpainted(root) && unpainted(doc.body)) {
    root.style.colorScheme = previous;
  }
  const observer = new MutationObserver(() => {
    if (!frame.isConnected || frame.contentDocument !== doc || !doc.body) return;
    const current = getComputedStyle(frame).colorScheme;
    const last = previous;
    previous = current;
    if (current === last || (current !== 'light' && current !== 'dark')) return;
    // Only follow an existing mirror. Leave custom palettes and opaque artwork alone.
    if (root.style.colorScheme !== last || root.style.getPropertyPriority('color-scheme') ||
        !unpainted(root) || !unpainted(doc.body)) return;
    root.style.colorScheme = current;
  });
  observer.observe(host, { attributes: true, attributeFilter: ['data-ui-theme'] });
  return () => observer.disconnect();
}

// Embedded card documents cannot inherit CSS variables across the iframe.
// Update the first :root rule in place so saved choices and live controls survive a theme change.
export function bindCardPalette(
  host: Element,
  sheet: HTMLStyleElement,
  tokens: readonly string[],
  floor?: { element: Element; tokens: readonly string[] },
) {
  const root = sheet.ownerDocument.documentElement;
  const sync = () => {
    const rule = sheet.sheet?.cssRules[0] as CSSStyleRule | undefined;
    if (!rule) return;
    const copy = (source: Element, names: readonly string[]) => {
      const css = getComputedStyle(source);
      for (const name of names) {
        const key = '--' + name;
        rule.style.setProperty(key, css.getPropertyValue(key));
      }
      return css.colorScheme;
    };
    const scheme = copy(host, tokens);
    // Match the embedding document, including light-dark() colors and the transparent canvas.
    rule.style.colorScheme = floor ? copy(floor.element, floor.tokens) : scheme;
    root.dataset.tavernPalette = host.getAttribute('data-ui-theme') || 'classic';
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(host, { attributes: true, attributeFilter: floor ? ['data-ui-theme', 'style'] : ['data-ui-theme'] });
  return () => {
    observer.disconnect();
    delete root.dataset.tavernPalette;
  };
}
