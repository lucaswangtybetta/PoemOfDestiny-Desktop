import { useLayoutEffect } from 'react';
import './phone-viewport.css';

// iOS can move the visual viewport above the keyboard without resizing either
// the layout viewport or 100dvh. Move only the app frame, leaving the story's
// scroll position, text selection and card-owned iframes intact.
export function usePhoneViewport(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.dataset.phoneReader = '';
    const viewport = window.visualViewport;
    let frame = 0;
    let timer: number | undefined;
    const measure = () => {
      frame = 0;
      if (viewport && viewport.scale > 1.01) return;
      const top = Math.max(0, Math.round(viewport?.offsetTop ?? 0));
      const height = Math.floor(viewport?.height || window.innerHeight);
      if (!height) return;
      const bottom = Math.max(0, window.innerHeight - top - height);
      root.style.setProperty('--phone-height', height + 'px');
      root.style.setProperty('--phone-top', top + 'px');
      root.style.setProperty('--phone-bottom', bottom + 'px');
      root.style.setProperty('--phone-safe-bottom', bottom > 100 ? '0px' : 'env(safe-area-inset-bottom, 0px)');
    };
    const update = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const settle = () => {
      update();
      clearTimeout(timer);
      timer = window.setTimeout(update, 350);
    };
    measure();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    for (const event of ['resize', 'orientationchange', 'pageshow', 'focusin', 'focusout']) {
      window.addEventListener(event, settle);
    }
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      for (const event of ['resize', 'orientationchange', 'pageshow', 'focusin', 'focusout']) {
        window.removeEventListener(event, settle);
      }
      delete root.dataset.phoneReader;
      for (const key of ['height', 'top', 'bottom', 'safe-bottom']) root.style.removeProperty('--phone-' + key);
    };
  }, [active]);
}
