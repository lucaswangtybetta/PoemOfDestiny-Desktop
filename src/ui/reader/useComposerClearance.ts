// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { useEffect, useState } from 'react';
import { installToolFrames } from './tool-frames/theme';

export interface DockedLauncher {
  source: HTMLElement;
  activate: () => void;
  title: string;
  label: string;
  disabled: boolean;
  panelOpen: boolean;
}

// A floating launcher cannot avoid the card controls as they scroll behind
// it. Show the helper's action in the shortcut row instead. Never relocate
// script DOM nodes, change saved coordinates, or touch buttons inside dialogs.
export function useComposerClearance(enabled: boolean) {
  const [launchers, setLaunchers] = useState<DockedLauncher[]>([]);
  useEffect(() => {
    if (!enabled) { setLaunchers(current => current.length ? [] : current); return; }
    const hidden = new Map<HTMLElement, () => void>();
    const frames = installToolFrames();
    let frame = 0;
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new MutationObserver(queue);
    function update() {
      frame = 0;
      const next: DockedLauncher[] = [];
      observer.disconnect();
      frames?.prune();
      observer.observe(document.body,{childList:true});
      const prime = document.querySelector<HTMLIFrameElement>('iframe[data-pod-prime]');
      if (prime) next.push({
        source: prime, title: '打开命定预设助手', label: '命定预设助手', disabled: false,
        panelOpen: prime.hasAttribute('data-pod-prime-open'),
        activate: () => prime.contentWindow?.postMessage({ type: 'pod:prime-toggle' }, '*'),
      });
      const dock = (source: HTMLElement, title: string, label: string, activate = () => source.click()) => {
        if (!hidden.has(source)) {
          if (getComputedStyle(source).visibility !== 'visible') return;
          const saved = source.style.visibility;
          const priority = source.style.getPropertyPriority('visibility');
          hidden.set(source, () => {
            if (source.style.visibility === 'hidden') source.style.setProperty('visibility', saved, priority);
          });
        }
        source.style.setProperty('visibility', 'hidden', 'important');
        const disabled = source.matches(':disabled, [aria-disabled="true"]');
        // The preset helper keeps its launcher mounted while opening and closing
        // its own shadow-DOM panel. Other dialogs must not complete a new game.
        const panelOpen = !!source.closest('.destined-root')?.querySelector('.panel-slot [role="dialog"]');
        next.push({source, title, label, activate, disabled, panelOpen});
      };
      // The reader core puts a draggable envelope directly on the page. Its
      // keyboard action opens either the latest letter or the reader menu.
      const shell = document.getElementById('sheld');
      if (shell) observer.observe(shell, {childList: true});
      const envelope = document.querySelector<HTMLElement>(
        ':is(body, #sheld) > #dfb[data-reader-persistent-envelope="1"]',
      );
      if (envelope) {
        observer.observe(envelope, {attributes: true, attributeFilter: ['aria-label', 'hidden', 'class']});
        const title = envelope.getAttribute('aria-label');
        if (title && envelope.getClientRects().length) {
          dock(envelope, title, title.includes('来信') ? '夜梦来信' : '夜梦菜单', () => {
            envelope.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
          });
        }
      }
      // The welcome dialog can temporarily host the helper's entire shadow
      // tree. Keep its launcher registered until it returns to the page.
      const mounted = document.querySelector('.quick-helper-mount > [data-quick-helper]');
      const hosts = Array.from(document.body.children);
      if (mounted) {
        hosts.push(mounted);
        observer.observe(mounted.parentElement!, {childList: true});
      }
      for (const host of hosts) {
        const css = getComputedStyle(host);
        if (host !== mounted && (css.position !== 'fixed' || css.pointerEvents !== 'none' ||
            host.clientHeight < window.innerHeight * .9 || host.clientWidth < window.innerWidth * .9)) continue;
        const container = host.shadowRoot ?? host;
        if (host.shadowRoot) frames?.inspect(host.shadowRoot);
        observer.observe(container, {
          childList: true, subtree: true, attributes: true,
          attributeFilter: ['class', 'hidden', 'aria-label', 'disabled', 'aria-disabled', 'aria-pressed'],
        });
        for (const button of container.querySelectorAll<HTMLButtonElement>('button[aria-label]')) {
          const title = button.getAttribute('aria-label')?.trim() || '';
          const label = title.replace(/^(?:打开(?:当前)?|Open\s+)/i, '');
          if (!label || label === title || button.closest('dialog,[role="dialog"],[aria-modal="true"]')) continue;
          const s = getComputedStyle(button);
          if (s.position !== 'fixed' && !(s.position === 'absolute' && button.parentElement === host)) continue;
          const rect = button.getBoundingClientRect();
          if (rect.height < 18 || rect.height > 88 || rect.width < 18 || rect.width > 88) continue;
          dock(button, title, label);
        }
      }
      for (const [button, restore] of hidden) {
        if (next.some(item => item.source === button)) continue;
        restore();
        hidden.delete(button);
      }
      setLaunchers(prev => prev.length === next.length && prev.every((item,i) =>
        item.source === next[i].source && item.title === next[i].title && item.disabled === next[i].disabled &&
        item.panelOpen === next[i].panelOpen) ? prev : next);
    }
    window.addEventListener('resize',queue);
    window.addEventListener('pod:prime-launcher',queue);
    update();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize',queue);
      window.removeEventListener('pod:prime-launcher',queue);
      for (const restore of hidden.values()) restore();
      frames?.dispose();
    };
  },[enabled]);
  return launchers;
}
