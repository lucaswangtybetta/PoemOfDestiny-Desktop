import React, { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ReaderIcon } from '../ReaderMenu';
import './illustration.css';
import './image-library.css';

export function ArtLayer({ title, variant, children, close, busy }: {
  title: string; variant: string; children: ReactNode; close: () => void; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(<dialog ref={ref} aria-label={title} className={'art-ui art-dialog art-layer ' + variant}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!busy) close(); }}
    onClick={e => { e.stopPropagation(); if (!busy && e.currentTarget === e.target) close(); }}
    onKeyDown={e => e.stopPropagation()}>
    <header className="art-top">
      <h2><ReaderIcon name="illustration" />{title}</h2>
      <button type="button" className="art-close" disabled={busy} aria-label={'关闭' + title} onClick={close}>×</button>
    </header>
    {children}
  </dialog>, document.querySelector('.app-shell.is-codex') ?? document.body);
}
