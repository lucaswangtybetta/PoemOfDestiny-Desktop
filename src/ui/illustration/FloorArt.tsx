// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { isReaderPhone } from '../companion-client';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ArtList, ArtScope, ArtSlot } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { ReaderIcon } from '../ReaderMenu';
import { artError, artRequest, originalArt } from './client';
import { ArtDialog } from './ArtDialog';
import { LibraryArt } from './LibraryArt';
import { SheetArtProvider } from './SheetArt';
import { artArchiveAction } from './archive-labels';
import { changedImages } from './gallery-client';
import './illustration.css';

type Action = 'plan' | 'build' | 'render' | 'renderAll';
interface Viewer {
  enabled: boolean;
  app: AppRpcClient;
  scope: ArtScope;
  list: ArtList;
  run: (ref: string, op: Action, planId?: string) => void;
  view: (ref: string, id?: string) => void;
  settings: (archive: boolean) => void;
}
const Context = createContext<Viewer | null>(null);

interface Props extends ArtScope {
  enabled?: boolean;
  app: AppRpcClient | null;
  refs: string[];
  children: React.ReactNode;
  openSettings: (archive: boolean) => void;
}

// Keep the reader mounted on panel changes. Poll only floors with active jobs,
// never the writer, and ignore replies from a previously opened save.
export function FloorArtProvider({ app, enabled = true, cardId, chatSlot, refs, children, openSettings }: Props) {
  const id = app ? JSON.stringify([cardId, chatSlot]) : '';
  const scope = { cardId, chatSlot };
  const [gallery, setGallery] = useState<{ scopeId: string; ref: string; id?: string }>();
  const [state, setState] = useState<{ id: string; list: ArtList }>({ id, list: {} });
  const list = state.id === id ? state.list : {};
  const keys = JSON.stringify(refs);
  const busy = JSON.stringify(Object.keys(list).filter(ref => list[ref].job && refs.includes(ref)));
  const active = useRef(id);
  active.current = id;
  const serial = useRef(0);
  const started = useRef(new Set<string>());

  const merge = useCallback((incoming: ArtList) => {
    if (active.current !== id) return;
    setState(previous => {
      const last = previous.id === id ? previous.list : {};
      const next = { ...last };
      for (const [ref, value] of Object.entries(incoming)) {
        if (!last[ref] || value.version >= last[ref].version) next[ref] = value;
      }
      return { id, list: next };
    });
  }, [id]);
  useEffect(() => { setGallery(undefined); setState({ id, list: {} }); }, [id]);
  useEffect(() => {
    if (!app) return;
    const visible: string[] = JSON.parse(keys);
    const jobs: string[] = JSON.parse(busy);
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read(client: AppRpcClient, batch: string[]) {
      const start = serial.current;
      try {
        for (let i = 0; i < batch.length && !disposed; i += 250) {
          const incoming = await artRequest<ArtList>(client, { op: 'list', cardId, chatSlot, refs: batch.slice(i, i + 250) });
          if (disposed || serial.current !== start) return;
          merge(incoming);
        }
      } catch { /* Retry on focus or the next job poll. */ }
    }
    async function watch(client: AppRpcClient) {
      await read(client, jobs);
      if (!disposed) timer = setTimeout(() => void watch(client), 1350);
    }
    void read(app, visible);
    if (jobs.length) timer = setTimeout(() => void watch(app), 1100);
    function onFocus() { if (app) void read(app, visible); }
    window.addEventListener('focus', onFocus);
    window.addEventListener(changedImages, onFocus);
    return () => {
      disposed = true; clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(changedImages, onFocus);
    };
  }, [app, cardId, chatSlot, keys, busy, merge]);

  async function run(ref: string, op: Action, planId?: string) {
    const key = JSON.stringify([id, ref, planId]);
    const batchKey = JSON.stringify([id, ref, undefined]);
    if (!app || !enabled || started.current.has(key) || started.current.has(batchKey)) return;
    started.current.add(key);
    const prior = list[ref] ?? { plans: 0, images: 0, version: 0 };
    try {
      if (op === 'renderAll') {
        const original = prior.slots ?? [];
        if (!original.length || prior.job) return;
        // Recheck the active save before a potentially billable batch. A second
        // screen may have just filled a slot, changed the tags or begun a job.
        const fresh = await artRequest<ArtList>(app, { ...scope, op: 'list', refs: [ref] });
        if (active.current !== id) return;
        const live = fresh[ref];
        const slots = live?.slots ?? [];
        if (!live || !slots.length) {
          merge({ [ref]: { plans:0, images:live?.images ?? 0, version:live?.version ?? prior.version,
            error:'本楼没有可用的生图提示词，请重新获取。' } });
          return;
        }
        merge(fresh);
        if (live.job || slots.some(slot => slot.state)) return;
        if (slots.length !== original.length || slots.some((slot, i) => slot.id !== original[i].id)) {
          merge({ [ref]: { ...live, notice:'本楼提示词已更新，请核对后再点一键生图。' } });
          return;
        }
        let todo = slots.filter(slot => !slot.latest);
        const redraw = !todo.length;
        if (redraw) {
          if (original.some(slot => !slot.latest) || prior.version !== live.version) return;
          if (!window.confirm('本楼已有全部插图。再生成 ' + slots.length + ' 张并保留旧图？这会再次调用出图服务。')) return;
          todo = slots;
        }
        if (live.batchRender) {
          const queued = await artRequest<ArtList>(app, { ...scope, ref, op:'renderAll', expectedVersion:live.version, redraw });
          if (active.current === id) { serial.current++; merge(queued); }
          return;
        }
        // A still-running older desktop core accepts only individual slots.
        for (const slot of todo) {
          if (active.current !== id) return;
          const next = await artRequest<ArtList>(app, { ...scope, ref, op:'render', planId:slot.id });
          serial.current++;
          merge(next);
        }
        return;
      }
      const result = await artRequest<ArtList>(app, { ...scope, ref, op,
        ...(op === 'render' ? { planId } : { expectedVersion: prior.version }) });
      serial.current++;
      merge(result);
    } catch (error) {
      merge({ [ref]: { ...prior, notice: undefined, error: artError(error) } });
      if (active.current === id) {
        void artRequest<ArtList>(app, { ...scope, op: 'list', refs: [ref] })
          .then(next => { if (next[ref]?.version > prior.version) merge(next); }).catch(() => {});
      }
    } finally { started.current.delete(key); }
  }

  const target = gallery?.scopeId === id && refs.includes(gallery.ref) ? gallery : null;
  const building = Object.values(list).some(item => item.job === 'building');
  return <Context.Provider value={app ? { app, enabled, scope, list, run,
    view: (ref, imageId) => setGallery({ scopeId: id, ref, id: imageId }), settings: openSettings } : null}>
    <SheetArtProvider app={enabled ? app : null} cardId={cardId} chatSlot={chatSlot} building={building}>
      {children}
    </SheetArtProvider>
    {app && enabled && <LibraryArt key={id} app={app} cardId={cardId} chatSlot={chatSlot}
      building={building} />}
    {target && app && <ArtDialog key={id + target.ref} app={app} scope={scope} floorRef={target.ref}
      imageId={target.id} onClose={() => setGallery(undefined)} />}
  </Context.Provider>;
}

function InlineOriginal({ client, floorRef, id, title }: { client: Viewer; floorRef: string; id: string; title: string }) {
  const { app, scope: { cardId, chatSlot } } = client;
  const target = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState<{width:number; height:number}>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    let ticket = 0;
    const load = () => {
      const request = ++ticket;
      setFailed(false);
      void originalArt(app, {cardId, chatSlot}, floorRef, id)
        .then(asset => { if (ticket === request) setSrc(asset.url); })
        .catch(() => { if (ticket === request) setFailed(true); });
    };
    // Loading an entire long save as base64 originals can exhaust an iPhone.
    // Evict distant pixels, retaining the layout so scrolling doesn't jump.
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) load();
      else { ticket++; setSrc(''); }
    }, { root: element.closest('.chat-stream'), rootMargin:'800px 0px' });
    if (observer) observer.observe(element);
    else load();
    return () => { ticket++; observer?.disconnect(); };
  }, [app, cardId, chatSlot, floorRef, id, attempt]);
  return <button ref={target} className="art-preview" type="button"
    onClick={() => failed ? setAttempt(n => n+1) : client.view(floorRef, id)}
    title={failed ? '重新加载原图' : '点击查看原图'}>
    {src && !failed ? <img src={src} alt={title + '插图'} decoding="async"
      onLoad={event => setSize({width:event.currentTarget.naturalWidth, height:event.currentTarget.naturalHeight})}
      onError={() => setFailed(true)} />
      : <span className="art-photo-wait" style={size ? { aspectRatio: size.width+'/'+size.height, width:size.width } : undefined}>
        {failed ? '加载失败，点此重试' : '正在加载原图…'}</span>}
  </button>;
}

export function useArtSlots(ref?: string) {
  const client = useContext(Context);
  return ref ? client?.list[ref]?.slots : undefined;
}

export function InlineArt({ floorRef, slot }: { floorRef: string; slot: ArtSlot }) {
  const client = useContext(Context);
  if (!client || (!client.enabled && !slot.latest)) return null;
  const job = client.list[floorRef]?.job;
  const label = slot.state === 'queued' ? '排队中…' : slot.state === 'painting' ? '生图中…' : '生图';
  return <figure className="art-insert" id={'illustration-' + slot.id} onClick={e => e.stopPropagation()}>
    {slot.latest && <InlineOriginal key={JSON.stringify([client.scope.cardId, client.scope.chatSlot, floorRef, slot.latest])} client={client} floorRef={floorRef} title={slot.title} id={slot.latest} />}
    <figcaption>
      <span>{slot.title}</span>
      {slot.latest && <button type="button" onClick={() => client.view(floorRef, slot.latest)}>查看原图</button>}
      {client.enabled && <button type="button" className="art-draw" disabled={!!slot.state || job === 'planning' || job === 'building'}
        onClick={() => client.run(floorRef, 'render', slot.id)} title="立即使用生图设置中的默认渠道生成此处插图">
        <ReaderIcon name="illustration" />{label}
      </button>}
    </figcaption>
    {slot.error && <div className="is-error" role="alert">{artError(slot.error)}</div>}
  </figure>;
}

interface Target { floorRef: string; index: number; reveal?: () => void }
export function FloorArt({ floorRef, index, reveal }: Target) {
  const client = useContext(Context);
  if (!client) return null;
  const item = client.list[floorRef];
  if (!client.enabled && !item?.images) return null;
  const busy = !!item?.job;
  const first = item?.slots?.[0]?.id;
  const slots = item?.slots ?? [];
  const missing = slots.filter(slot => !slot.latest);
  const pending = slots.filter(slot => slot.state).length;
  const archive = item?.archived;
  const message = item?.notice || (archive ? '生图档案 · ' + archive.characters + ' 位角色 · ' + archive.outfits + ' 套服装' : '');
  function locate() {
    reveal?.();
    requestAnimationFrame(() => {
      const el = document.getElementById('illustration-' + first);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.querySelector<HTMLButtonElement>('.art-draw')?.focus({ preventScroll: true });
    });
  }
  return <div className="art-dock" role="group" aria-label={'第 ' + index + ' 楼插图'} onClick={e => e.stopPropagation()}>
    <div className="art-floor-note" aria-live="polite">
      {item?.error ? <><span className="is-error">{artError(item.error)}</span>
        {isReaderPhone() ? <span>请在电脑端检查生图设置</span>
          : <button type="button" onClick={() => client.settings(false)}>生图设置</button>}</> :
        !busy && message && <span title={archive?.names.join('、')}>{message}</span>}
      {pending > 0 && <span role="status">生图中 · 剩余 {pending} 张</span>}
      {client.enabled && first && <button type="button" onClick={locate}>定位插图 · {item.plans}</button>}
      {!!item?.images && <button type="button" onClick={() => client.view(floorRef)}>本楼插图 · {item.images}</button>}
      {(archive || item?.notice?.includes('档案')) && <button type="button" onClick={() => client.settings(true)}>查看生图档案</button>}
    </div>
    {client.enabled && <div className="art-floor-actions">
      <button type="button" disabled={busy} title="读取本楼正文和生图档案名单，自动在原文中插入生图按钮"
        onClick={() => { reveal?.(); client.run(floorRef, 'plan'); }}>
        <ReaderIcon name="writer" />{item?.job === 'planning' ? '获取中…' : '获取生图提示词'}
      </button>
      {!!first && <button type="button" className="art-draw-all" disabled={busy || !!pending}
        title={missing.length ? '按本楼已有提示词生成 ' + missing.length + ' 张插图，跳过已有图片' : '已全部出图，点击可重新生成本楼插图'}
        onClick={() => { reveal?.(); client.run(floorRef, 'renderAll'); }}>
        <ReaderIcon name="illustration" />一键生图
      </button>}
      <button type="button" disabled={busy} title="读取本楼正文，为本楼角色建立或补充外貌和服装的生图档案"
        onClick={() => client.run(floorRef, 'build')}>
        <ReaderIcon name="cards" />{artArchiveAction(undefined, item?.job === 'building')}
      </button>
    </div>}
  </div>;
}
