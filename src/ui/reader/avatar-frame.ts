import { useLayoutEffect, useState } from 'react';
import { repairCardCss } from './card-viewport';
import avatarCss from './status-avatars.css?raw';

export interface AvatarHost {
  host: HTMLElement;
  kind: 'hero' | 'row' | 'detail' | 'modal';
  name: string;
  player: boolean;
}

const modalSelector = '[class*="AvatarActionModal-module__modal--"]';
const closeSelector = '.atlasAvatarClose,[aria-label="关闭头像面板"]';
const heroSelector = '[class*="__heroIdentity--"]';
function avatarName(modal: HTMLElement) {
  const title = modal.querySelector('.atlasAvatarTitle,[class*="ConfirmModal-module__title--"]');
  return title?.textContent?.trim().replace(/头像$/, '').trim() || '';
}

function anchors(doc: Document, modal: HTMLElement | null) {
  const result: AvatarHost[] = [];
  const hero = doc.querySelector<HTMLElement>(heroSelector);
  if (hero) result.push({ host: hero, kind: 'hero', name: '主角', player: true });
  for (const row of doc.querySelectorAll('[class*="__partnerRow--"]')) {
    const host = row.querySelector<HTMLElement>('[class*="__partnerRowMeta--"]');
    const name = row.querySelector('[class*="__partnerRowName--"]')?.textContent?.trim();
    if (host && name) result.push({ host, kind: 'row', name, player: false });
  }
  const detail = doc.querySelector<HTMLElement>('[class*="__partnerDetailHeader--"]');
  if (detail) {
    const avatar = detail.querySelector('button[aria-label$="头像"],img[alt$="头像"]');
    const name = (avatar?.getAttribute('aria-label') || avatar?.getAttribute('alt'))?.replace(/头像$/, '') ||
      detail.querySelector('[class*="__partnerName--"]')?.textContent?.trim();
    if (name) result.push({ host: detail, kind: 'detail', name, player: false });
  }
  if (modal) {
    const host = modal.querySelector<HTMLElement>('[class*="AvatarActionModal-module__panel--"]');
    const name = avatarName(modal);
    if (host && name) result.push({ host, name, kind: 'modal', player: name === '主角' && !!hero });
  }
  return result;
}

// The bundled status card renders asynchronously and owns its own avatar database.
// Keep all additions in this document, never edit a user's saved card or snapshots.
export function useAvatarFrame(doc: Document) {
  const [hosts, setHosts] = useState<AvatarHost[]>([]);
  useLayoutEffect(() => {
    const style = doc.createElement('style');
    style.textContent = avatarCss;
    let scheduled = 0;
    let active: HTMLElement | null = null;
    let restore: (() => void) | undefined;
    const checked = new WeakSet<Element>();
    function update() {
      scheduled = 0;
      if (!doc.head || !doc.body) return;
      if (!style.isConnected) doc.head.append(style);
      for (const css of doc.querySelectorAll('style')) {
        if (checked.has(css) || !css.firstChild) continue;
        checked.add(css);
        const text = css.textContent || '';
        if (text.includes('\uFEFF')) {
          const fixed = repairCardCss(text);
          if (fixed !== text) css.textContent = fixed;
        }
      }
      const modal = doc.querySelector<HTMLElement>(modalSelector);
      if (modal !== active) {
        restore?.();
        restore = undefined;
        active = modal;
        if (modal) {
          const overlay = modal.parentElement;
          const behind = doc.querySelector<HTMLElement>('#status-window');
          const focus = doc.activeElement as HTMLElement | null;
          const suspend = behind && !behind.contains(modal) && !behind.inert;
          if (suspend) behind.inert = true;
          overlay?.setAttribute('data-reader-avatar', '');
          modal.setAttribute('role', 'dialog');
          modal.setAttribute('aria-modal', 'true');
          modal.setAttribute('aria-label', avatarName(modal) + '头像');
          modal.querySelector<HTMLElement>(closeSelector)?.focus({ preventScroll: true });
          restore = () => {
            overlay?.removeAttribute('data-reader-avatar');
            if (suspend) behind.inert = false;
            if (focus?.isConnected) focus.focus({ preventScroll: true });
          };
        }
      }
      const next = anchors(doc, modal);
      setHosts(old => old.length === next.length && old.every((a, i) =>
        a.host === next[i].host && a.name === next[i].name && a.kind === next[i].kind && a.player === next[i].player) ? old : next);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || !active || e.isComposing || e.defaultPrevented) return;
      const close = active.querySelector<HTMLElement>(closeSelector);
      if (close) { e.preventDefault(); e.stopPropagation(); close.click(); }
    }
    const observer = new MutationObserver(() => {
      if (!scheduled) scheduled = requestAnimationFrame(update);
    });
    observer.observe(doc, { childList: true, subtree: true, characterData: true });
    doc.addEventListener('keydown', escape, true);
    update();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(scheduled);
      restore?.();
      doc.removeEventListener('keydown', escape, true);
      style.remove();
    };
  }, [doc]);
  return hosts;
}

// The same import route as a local file stores a separate, cropped copy. Never
// replace an avatar if the user switched character while a photo was decoding.
export function importPortrait({ host, name }: AvatarHost, file: File) {
  const modal = host.closest<HTMLElement>(modalSelector);
  const input = modal?.querySelector<HTMLInputElement>('input[type="file"]');
  const win = host.ownerDocument.defaultView;
  if (!win || !host.isConnected || !modal || avatarName(modal) !== name || !input || input.disabled)
    throw new Error('头像窗口已切换，请重新选择人物。');
  const transfer = new win.DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
}
