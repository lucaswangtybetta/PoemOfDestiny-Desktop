import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ArtScope, Illustration } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { ReaderIcon } from '../ReaderMenu';
import { artError, artRequest } from './client';
import { IllustrationGallery } from './IllustrationGallery';
import { ImageLibrary } from './ImageLibrary';
import { ArtLayer } from './ArtLayer';

export type GalleryImage = Omit<Illustration, 'prompt' | 'negative' | 'tags'>;
interface Props {
  app: AppRpcClient;
  scope: ArtScope;
  floorRef: string;
  imageId?: string;
  onClose: () => void;
}

// This viewer only opens for existing images. Planning and rendering never open a modal.
export function ArtDialog({ app, scope, floorRef, imageId, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [images, setImages] = useState<GalleryImage[]>();
  const [error, setError] = useState('');
  const [library, setLibrary] = useState(false);
  const { cardId, chatSlot } = scope;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (library) return;
    let live = true;
    setImages(undefined);
    setError('');
    void artRequest<GalleryImage[]>(app, { op: 'gallery', cardId, chatSlot, ref: floorRef })
      .then(value => { if (live) setImages(value); })
      .catch(e => { if (live) setError(artError(e)); });
    return () => { live = false; };
  }, [app, cardId, chatSlot, floorRef, library]);
  return createPortal(<dialog ref={dialog} className="art-ui art-dialog" aria-label="本楼插图"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <header className="art-top">
      <h2><ReaderIcon name="illustration" />本楼插图</h2>
      <button type="button" onClick={() => setLibrary(true)}>管理图库</button>
      <button type="button" className="art-close" aria-label="关闭插图" onClick={onClose}>×</button>
    </header>
    <div className="art-body">
      {library ? <ArtLayer title="管理图库" variant="lib-overlay" close={() => setLibrary(false)}>
        <ImageLibrary app={app} scope={scope} />
      </ArtLayer> : images?.length ? <IllustrationGallery app={app} scope={scope} floorRef={floorRef}
        images={images} initial={Math.max(0, images.findIndex(im => im.id === imageId))} /> :
        <p role="status">{error || (images ? '本楼还没有插图。' : '正在载入插图…')}</p>}
    </div>
  </dialog>, document.querySelector('.app-shell.is-codex') ?? document.body);
}
