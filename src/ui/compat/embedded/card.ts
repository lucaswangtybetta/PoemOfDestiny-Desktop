import { bindActionOptions } from '../../reader/action-options';
import { bindOpeningTheme } from '../../reader/opening/opening-theme';
import layout from '../../reader/card-layout.css?raw';
import { receivePalette } from './palette';
import { bindLetterPlayer, repairCardStyles } from '../../reader/card-document';

receivePalette();
window.addEventListener('DOMContentLoaded', () => {
  // Same-origin chat frames are already handled by bindCardViewport. The
  // embedded adapter only replaces that path when the parent cannot reach it.
  if (window.frameElement?.closest('.chat-stream')) return;
  const root = document.documentElement;
  const style = document.createElement('style');
  style.textContent = layout;
  document.head.append(style);
  repairCardStyles(document);
  bindLetterPlayer(document);
  const styles = new MutationObserver(records => {
    if (records.some(record => record.target.nodeName === 'STYLE' || Array.from(record.addedNodes)
        .some(node => node.nodeName === 'STYLE' || node instanceof Element && node.querySelector('style')))) {
      repairCardStyles(document);
    }
  });
  styles.observe(root,{childList:true,subtree:true});
  const notify = (type: string) => window.parent.postMessage({
    type, opening: root.dataset.tavernOpening, options: root.hasAttribute('data-tavern-options'),
  }, '*');
  const report = new MutationObserver(() => notify('pod:card-view'));
  report.observe(root, {attributes:true, attributeFilter:['data-tavern-opening','data-tavern-options']});
  bindOpeningTheme(root, document, () => notify('pod:player-settings'), root);
  const check = () => {
    if (document.getElementById('opt-shell') && bindActionOptions(root, document, root)) observer.disconnect();
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body, {childList:true,subtree:true});
  check();
}, {once:true});
