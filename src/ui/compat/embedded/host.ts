import { floorTokens, readerTokens } from '../../reader/action-options';
import { openingTokens } from '../../reader/opening/opening-theme';
import { toolTokens } from '../../reader/tool-frames/theme';

// Only called when the browser denies the ordinary same-document theme path.
// Keep private configuration, scripts and save data out of presentation messages.
export function bindFramePalette(frame: HTMLIFrameElement, mode: 'helper' | 'card', openPersonas?: () => void) {
  const shell = frame.closest('.app-shell.is-codex') ?? document.querySelector('.app-shell.is-codex');
  if (!shell) return;
  const opening = mode === 'card' && !!frame.closest('.st-opening-body');
  const tokens = mode === 'helper' ? toolTokens : opening ? openingTokens : readerTokens;
  function sync() {
    if (!shell || !frame.isConnected || frame.contentDocument) return;
    const source = getComputedStyle(shell);
    const floor = getComputedStyle(frame);
    const copy = (s: CSSStyleDeclaration, name: string) => ['--' + name, s.getPropertyValue('--' + name)];
    const colors = tokens.map(name => copy(source, name));
    if (mode !== 'helper') colors.push(...floorTokens.map(name => copy(floor, name)));
    frame.contentWindow?.postMessage({
      type: 'pod:palette', colors, theme: shell.getAttribute('data-ui-theme') || 'classic',
      scheme: mode === 'helper' ? source.colorScheme : floor.colorScheme,
    }, '*');
  }
  function onMessage(event: MessageEvent) {
    if (event.source !== frame.contentWindow || !frame.isConnected || !event.data) return;
    const msg = event.data;
    if (mode === 'helper') {
      if (msg.type === 'pod:prime-launcher') sync();
      return;
    }
    if (msg.type === 'pod:card-view') {
      if (opening && ['creator','selection'].includes(msg.opening)) frame.dataset.tavernOpening = msg.opening;
      if (msg.options === true) frame.dataset.tavernOptions = '';
      sync();
    } else if (opening && msg.type === 'pod:player-settings' && frame.dataset.tavernOpening === 'creator') {
      openPersonas?.();
    }
  }
  const observer = new MutationObserver(sync);
  observer.observe(shell, { attributes: true, attributeFilter: ['data-ui-theme','style'] });
  window.addEventListener('message', onMessage);
  frame.addEventListener('load', sync);
  sync();
  return () => {
    observer.disconnect();
    window.removeEventListener('message', onMessage);
    frame.removeEventListener('load', sync);
    if (mode === 'card') {
      delete frame.dataset.tavernOpening;
      delete frame.dataset.tavernOptions;
    }
  };
}
