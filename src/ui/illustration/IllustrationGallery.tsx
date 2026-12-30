// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useState } from 'react';
import type { GalleryImage } from './ArtDialog';
import { painters, type ArtAsset, type ArtScope } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { artError, originalArt } from './client';

interface Props {
  app: AppRpcClient; scope: ArtScope; floorRef: string; images: GalleryImage[];
  initial: number;
}

export function IllustrationGallery({ app, scope, floorRef, images, initial }: Props) {
  const [index, setIndex] = useState(initial);
  const [full, setFull] = useState(false);
  const [picture, setPicture] = useState<(ArtAsset & { id: string })>();
  const [error, setError] = useState('');
  const entry = images[index] ?? images[0];
  const { cardId, chatSlot } = scope;
  const { id } = entry;
  useEffect(() => {
    let current = true;
    setFull(false);
    setError('');
    setPicture(undefined);
    void originalArt(app, {cardId, chatSlot}, floorRef, id)
      .then(result => { if (current) setPicture({ ...result, id }); })
      .catch(e => { if (current) setError(artError(e)); });
    return () => { current = false; };
  }, [app, cardId, chatSlot, floorRef, id]);
  const loaded = picture?.id === id ? picture : null;
  return <div className="art-gallery">
    <div className="art-row">
      <strong>{entry.title}</strong>
      {images.length > 1 && <div className="art-tools">
        <button type="button" disabled={!index} aria-label="上一张" onClick={() => setIndex(index - 1)}>‹</button>
        <span>{index + 1} / {images.length}</span>
        <button type="button" disabled={index + 1 >= images.length} aria-label="下一张" onClick={() => setIndex(index + 1)}>›</button>
      </div>}
    </div>
    {loaded ? <button type="button" className="art-picture" aria-label={full ? '缩小插图' : '放大插图'}
      aria-pressed={full} onClick={() => setFull(value => !value)}>
      <img src={loaded.url} width={entry.width} height={entry.height} alt={entry.title} />
    </button> : <p role="status">{error || '正在读取原图…'}</p>}
    <div className="art-row">
      <span className="art-meta">{painters[entry.painter]} · {entry.width} × {entry.height}</span>
      <div className="art-tools">
        {loaded && <a href={loaded.url} download={loaded.name}>下载原图</a>}
      </div>
    </div>
    <small>{entry.model} · 种子 {entry.seed} · {new Date(entry.created).toLocaleString()}</small>
  </div>;
}
