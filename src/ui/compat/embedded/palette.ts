// Each document receives only the reader's named appearance properties.
export function receivePalette() {
  const root = document.documentElement;
  window.addEventListener('message', event => {
    const msg = event.data;
    if (event.source !== window.parent || msg?.type !== 'pod:palette' || !Array.isArray(msg.colors)) return;
    for (const [key, value] of msg.colors) {
      if (typeof key === 'string' && /^--[a-z0-9-]+$/.test(key) && typeof value === 'string')
        root.style.setProperty(key, value);
    }
    if (msg.scheme === 'dark' || msg.scheme === 'light') root.style.colorScheme = msg.scheme;
    root.dataset.uiTheme = msg.theme;
  });
}
