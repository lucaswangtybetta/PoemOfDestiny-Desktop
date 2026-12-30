import React, { useLayoutEffect, useRef, useState } from 'react';
import type { GalleryKey } from '../../core/art-gallery';
import { ArtLayer } from './ArtLayer';
import { artError } from './client';
import { centerSquare, corners, cropLimits, dragSquare, fitSquare, type DragKind, type Point, type Square } from './crop-square';
import { type ArtAccess, useLibraryImage } from './gallery-client';

export type CropTarget = { name: string; apply: (file: File) => void | Promise<void> };

export function AvatarCrop({ access, item, target, onClose }: {
  access: ArtAccess; item: GalleryKey; target: CropTarget; onClose: () => void;
}) {
  const photo = useLibraryImage(access, item, false);
  const area = useRef<HTMLDivElement>(null);
  const original = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; kind: DragKind; start: Point; square: Square } | undefined>(undefined);
  const [bounds, setBounds] = useState({ w: 1, h: 1 });
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [box, setBox] = useState<Square>({ x: 0, y: 0, side: 1 });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { min, max } = cropLimits(size);
  const scale = Math.min(bounds.w / size.w, bounds.h / size.h);
  useLayoutEffect(() => {
    const stage = area.current!;
    const resize = () => setBounds({ w: Math.max(1, stage.clientWidth - 24), h: Math.max(1, stage.clientHeight - 24) });
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  function point(e: React.PointerEvent) {
    const rect = original.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) * size.w / rect.width, y: (e.clientY - rect.top) * size.h / rect.height };
  }
  async function apply() {
    if (!loaded || busy || !original.current) return;
    setBusy(true);
    setError('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法裁剪，请重新打开图片。');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(original.current, box.x, box.y, box.side, box.side, 0, 0, 512, 512);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('未能保存裁剪结果。');
      await target.apply(new File([blob], 'portrait.png', { type: 'image/png' }));
      onClose();
    } catch (err) { setError(artError(err)); setBusy(false); }
  }

  return <ArtLayer title="裁剪头像" variant="av-crop" busy={busy} close={onClose}>
    <div className="av-crop-layout">
      <div className="av-crop-stage" ref={area}>
        {!loaded && <div role="status">{photo?.error || error || '正在读取原图…'}</div>}
        {photo?.asset && <div className="av-photo" style={{ width: scale * size.w, height: scale * size.h, visibility: loaded ? 'visible' : 'hidden' }}
          onPointerDown={e => {
            if (!loaded || busy || !e.isPrimary || e.button !== 0) return;
            const kind = (e.target as HTMLElement).dataset.drag as DragKind || 'draw';
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, kind, start: point(e), square: box };
          }}
          onPointerMove={e => {
            const move = drag.current;
            if (move && move.id === e.pointerId) setBox(dragSquare(size, move.square, move.kind, move.start, point(e)));
          }}
          onLostPointerCapture={() => { drag.current = undefined; }}>
          <img src={photo.asset.url} alt="头像原图" ref={original} draggable={false}
            onLoad={e => {
              const next = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
              setSize(next);
              setBox(centerSquare(next, Math.min(next.w, next.h) * .8));
              setLoaded(true);
            }} onError={() => setError('原图损坏或不支持此格式。')} />
          <div className="av-selection" tabIndex={0} data-drag="move" role="group"
            aria-label="头像选框，使用方向键移动" onKeyDown={e => {
              const step = (e.shiftKey ? 10 : 1) / scale;
              const x = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
              const y = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
              if (x || y) {
                e.preventDefault();
                setBox(current => fitSquare(size, { ...current, x: current.x + x, y: current.y + y }));
              }
            }}
            style={{ width: box.side * scale, height: box.side * scale, left: box.x * scale, top: box.y * scale }}>
            {corners.map(c => <i key={c} data-drag={c} />)}
          </div>
        </div>}
      </div>
      <div className="av-crop-preview">
        <div className="av-mask">
          {loaded && <img alt="圆形头像预览" src={photo?.asset?.url} draggable={false} style={{
            width: size.w / box.side * 100 + '%', height: size.h / box.side * 100 + '%',
            left: -box.x / box.side * 100 + '%', top: -box.y / box.side * 100 + '%',
          }} />}
        </div>
        <div><h3>{target.name}</h3><small>头像预览 · 512 × 512</small></div>
        <label>选框大小
          <input aria-label="选框大小" type="range" min={min} max={max} step="any" value={box.side} disabled={!loaded}
            onChange={e => setBox(centerSquare(size, Number(e.target.value), box))} />
        </label>
        <small>拖动选框调整位置，拉动四角缩放。在框外拖动可以重新选取。</small>
      </div>
    </div>
    {error && loaded && <p className="art-alert" role="alert">{error}</p>}
    <footer className="art-footer art-row">
      <button type="button" disabled={!loaded || busy} onClick={() => setBox(centerSquare(size, max * .8))}>重置选框</button>
      <div className="art-tools">
        <button type="button" onClick={onClose} disabled={busy}>取消</button>
        <button type="button" className="art-primary" onClick={() => void apply()} disabled={busy || !loaded}>{busy ? '应用中…' : '设为头像'}</button>
      </div>
    </footer>
  </ArtLayer>;
}
