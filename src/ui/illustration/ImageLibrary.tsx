// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { isReaderPhone } from '../companion-client';
import React, { useEffect, useRef, useState } from 'react';
import { deletionTargets, imageBytes, type CleanRule, type DeleteChoice, type GalleryEntry, type ImageLibrary as Library } from '../../core/art-gallery';
import { painters } from '../../core/floor-art';
import { ReaderIcon } from '../ReaderMenu';
import { ArtLayer } from './ArtLayer';
import { type ArtAccess, changedImages, useLibraryImage } from './gallery-client';
import { artError, artRequest } from './client';

const total = (items: GalleryEntry[]) => items.reduce((n, i) => n + i.bytes, 0);
const date = (value: string) => new Date(value).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const kind = (item: GalleryEntry) => item.portrait ? '头像' : item.floor == null ? '插图' : item.floor ? '第 ' + item.floor + ' 楼' : '开场白';

interface Props extends ArtAccess {
  pick?: (item: GalleryEntry) => void;
}
type EntryProps = { access: ArtAccess; item: GalleryEntry };
function Thumbnail({ access, item }: EntryProps) {
  const thumb = useLibraryImage(access, item, true, !item.missing);
  if (item.missing || thumb?.error) return <span className="lib-missing">图片不可用</span>;
  return thumb?.asset ? <img alt="" src={thumb.asset.url} loading="lazy" /> : <span className="lib-wait" />;
}

function Detail({ access, item, close, remove, move }: EntryProps & {
  close: () => void; remove: () => void; move: (step: number) => void;
}) {
  const photo = useLibraryImage(access, item, false);
  const [full, setFull] = useState(false);
  return <ArtLayer title="查看原图" variant="lib-detail" close={close}>
    <div className="lib-photo" data-zoom={full}>
      {photo?.asset ? <button type="button" aria-label={full ? '适合窗口' : '放大原图'} onClick={() => setFull(!full)}>
        <img src={photo.asset.url} alt={item.title} />
      </button> : <p role="status">{photo?.error || '正在读取原图…'}</p>}
    </div>
    <div className="lib-caption">
      <div><h3>{item.title}</h3><small>{date(item.created)} · {painters[item.painter]} · {item.width} × {item.height} · {imageBytes(item.bytes)}</small></div>
      <div className="art-tools">
        <button type="button" aria-label="上一张" onClick={() => move(-1)}>‹</button>
        <button type="button" aria-label="下一张" onClick={() => move(1)}>›</button>
        {photo?.asset && <a href={photo.asset.url} download={photo.asset.name}>下载原图</a>}
        {!isReaderPhone() && <button type="button" className="lib-danger" onClick={remove}>删除</button>}
      </div>
    </div>
  </ArtLayer>;
}

function ConfirmRemoval({ library, initial, close, submit, busy, error }: {
  library: Library; initial: DeleteChoice; close: () => void;
  submit: (choice: DeleteChoice) => void; busy: boolean; error: string;
}) {
  const [choice, choose] = useState(initial);
  const entries = deletionTargets(library, choice);
  const clean = initial.rule !== 'selected';
  const options: Array<[CleanRule, string, string]> = [
    ['before24h', '删除 24 小时前的图片', '保留最近 24 小时生成的图片'],
    ['keep10', '只保留最新 10 张', '按生成时间排序，删除其余图片'],
  ];
  return <ArtLayer title={clean ? '一键清理' : '删除图片'} variant="lib-confirm" close={close} busy={busy}>
    <div className="lib-removal">
      {clean && <fieldset disabled={busy} aria-label="清理方式">
        {options.map(([rule, title, hint]) => <label key={rule} data-chosen={rule === choice.rule}>
          <input type="radio" name="image-clean-rule" checked={rule === choice.rule}
            onChange={() => choose({ rule })} />
          <span><strong>{title}</strong><small>{hint}</small></span>
        </label>)}
      </fieldset>}
      <div role="status" className="lib-count">
        {entries.length ? <>将删除 <strong>{entries.length}</strong> 张，预计释放 <strong>{imageBytes(total(entries))}</strong>
          {clean && <>，剩余 {library.items.length - entries.length} 张</>}</> : '没有符合条件的图片。'}
      </div>
      {entries.length > 0 && <>
        {!clean && <div className="lib-list">{entries.map(item => <div key={item.id}>{item.title} · {date(item.created)}</div>)}</div>}
        <small>{clean ? '范围为当前存档的全部插图和头像原图，不受搜索和筛选影响。' : ''}
          将永久删除阅读器内的原图和缩略图，保留已设置的头像、角色档案和正文。</small>
        {entries.some(item => item.painter !== 'novelai') && <small>ComfyUI 输出目录中的独立副本会保留。</small>}
      </>}
      {error && <p className="art-alert" role="alert">{error}</p>}
    </div>
    <footer className="art-footer art-tools">
      <button type="button" disabled={busy} onClick={close}>取消</button>
      <button type="button" className="lib-delete" disabled={busy || !entries.length || !!error} onClick={() => submit(choice)}>
        {busy ? '正在删除…' : '确认删除'}
      </button>
    </footer>
  </ArtLayer>;
}

const pageSize = 20;

export function ImageLibrary({ app, scope, pick }: Props) {
  const access = { app, scope };
  const [library, setLibrary] = useState<Library>();
  const [filter, setFilter] = useState<'all' | 'story' | 'portrait'>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<DeleteChoice>();
  const [removalError, setRemovalError] = useState('');
  const [detail, setDetail] = useState<GalleryEntry>();
  const [selected, select] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const pending = useRef(false);
  const { cardId, chatSlot } = scope;

  async function read(after?: DeleteChoice) {
    if (pending.current) return;
    const run = ++serial.current;
    setBusy(true);
    setNotice('');
    setError('');
    setRemovalError('');
    try {
      const fresh = await artRequest<Library>(app, { op: 'imageLibrary', cardId, chatSlot });
      if (run !== serial.current) return;
      setLibrary(fresh);
      select(keys => keys.filter(id => fresh.items.some(item => item.id === id)));
      if (after?.rule === 'selected' && deletionTargets(fresh, after).length !== after.ids.length)
        setError('部分图片已经删除，请重新选择。');
      else if (after && after.rule !== 'selected' && fresh.unreadable) setError('部分记录无法读取，已暂停一键清理。');
      else setAsking(after);
    } catch (e) { if (run === serial.current) setError(artError(e)); }
    finally { if (run === serial.current) setBusy(false); }
  }
  useEffect(() => {
    setLibrary(undefined); setAsking(undefined); select([]); setDetail(undefined); setPage(0);
    void read();
    return () => { serial.current++; };
  }, [app, cardId, chatSlot]);

  async function remove(choice: DeleteChoice) {
    if (!library || pending.current) return;
    pending.current = true;
    const run = ++serial.current;
    const doomed = deletionTargets(library, choice);
    setBusy(true);
    try {
      const updated = await artRequest<Library>(app, { op: 'deleteImages', cardId, chatSlot,
        revision: library.revision, asOf: library.asOf, choice });
      window.dispatchEvent(new CustomEvent(changedImages, { detail: { cardId, chatSlot } }));
      if (run !== serial.current) return;
      setLibrary(updated);
      setNotice('已删除 ' + doomed.length + ' 张图片，释放 ' + imageBytes(total(doomed)) + '。');
      setAsking(undefined); setDetail(undefined); select([]); setPage(0);
    } catch (e) { if (run === serial.current) setRemovalError(artError(e)); }
    finally { pending.current = false; if (run === serial.current) setBusy(false); }
  }
  const items = (library?.items ?? []).filter(item => (filter === 'all' || (filter === 'portrait') === !!item.portrait) &&
    (item.title + ' ' + kind(item)).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1);
  const position = Math.min(page, last);
  function toggle(id: string) { select(ids => ids.includes(id) ? ids.filter(k => k !== id) : [...ids, id]); }
  function ask(ids: string[]) { setDetail(undefined); void read({ rule: 'selected', ids }); }

  return <div className="image-library" aria-label="生图图库">
    <div className="lib-heading">
      <div><h3>{pick ? '选择一张图片' : '生图图库'}</h3>
        <small>{library ? '当前存档 · ' + library.items.length + ' 张 · ' + imageBytes(total(library.items)) : '正在读取图库…'}</small>
      </div>
      <div className="art-tools">
        <button type="button" title="刷新图库" aria-label="刷新图库" disabled={busy} onClick={() => void read()}><ReaderIcon name="refresh" /></button>
        {!pick && !isReaderPhone() && <button type="button" onClick={() => void read({ rule: 'before24h' })} disabled={busy || !library?.items.length}>一键清理</button>}
      </div>
    </div>
    {library && library.items.length > 0 && <div className="lib-filters">
      <div role="group" className="art-switch" aria-label="图片类型">
        {([['all', '全部'], ['story', '楼层插图'], ['portrait', '头像']] as const).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={key === filter} onClick={() => { setFilter(key); setPage(0); }}>{label}</button>)}
      </div>
      <input type="search" aria-label="搜索图库" placeholder="搜索人物或图片名称" value={query}
        onChange={e => { setQuery(e.target.value); setPage(0); }} />
    </div>}
    {error && <p role="alert" className="art-alert">{error}</p>}
    {!!library?.unreadable && <small>{library.unreadable} 组图片无法读取。已暂停一键清理。</small>}
    {notice && <p className="lib-notice" role="status">{notice}</p>}
    {selected.length > 0 && <div className="lib-batch">
      <span>已选 {selected.length} 张</span>
      <button type="button" disabled={busy} onClick={() => select([])}>取消选择</button>
      <button type="button" className="lib-danger" disabled={busy} onClick={() => ask(selected)}>删除所选</button>
    </div>}
    <div className="lib-scroll" key={position + filter + query}>
      {library && !items.length && <div className="lib-empty">
        <ReaderIcon name="illustration" />
        <h3>{library.items.length ? '没有匹配的图片' : '还没有生成的图片'}</h3>
        <small>{library.items.length ? '换个关键词或筛选条件试试。' : '生成的楼层插图和人物头像会保存在这里。'}</small>
      </div>}
      <div className="lib-grid">
        {items.slice(position * pageSize, (position + 1) * pageSize).map(item => <div key={item.id}
          className="lib-card" data-selected={selected.includes(item.id)}>
          <button type="button" title={item.title} disabled={!!item.missing} aria-label={(pick ? '裁剪' : '查看') + item.title}
            onClick={() => pick ? pick(item) : setDetail(item)}>
            <Thumbnail item={item} access={access} />
            <span className="lib-origin">{kind(item)}</span>
          </button>
          {!pick && !isReaderPhone() && <input type="checkbox" aria-label={'选择' + item.title} checked={selected.includes(item.id)}
            onChange={() => toggle(item.id)} disabled={busy || (selected.length >= 1000 && !selected.includes(item.id))} />}
          <div className="lib-copy"><strong title={item.title}>{item.title}</strong>
            <small>{date(item.created)}</small>
            <div><small>{imageBytes(item.bytes)}</small>{!pick && !isReaderPhone() && <button type="button" className="lib-danger"
              disabled={busy} aria-label={'删除' + item.title} onClick={() => ask([item.id])}>删除</button>}</div>
          </div>
        </div>)}
      </div>
    </div>
    {last > 0 && <div className="art-tools lib-pages">
      <button type="button" disabled={!position} onClick={() => setPage(position - 1)}>上一页</button>
      <span>{position + 1} / {last + 1}</span>
      <button type="button" disabled={position === last} onClick={() => setPage(position + 1)}>下一页</button>
    </div>}
    {detail && <Detail key={detail.id} item={detail} access={access} close={() => setDetail(undefined)}
      move={step => {
        const valid = items.filter(i => !i.missing);
        setDetail(valid[(valid.indexOf(detail) + step + valid.length) % valid.length]);
      }} remove={() => ask([detail.id])} />}
    {library && asking && <ConfirmRemoval library={library} initial={asking} busy={busy} error={removalError}
      close={() => { setAsking(undefined); if (removalError) void read(); }} submit={choice => void remove(choice)} />}
  </div>;
}
