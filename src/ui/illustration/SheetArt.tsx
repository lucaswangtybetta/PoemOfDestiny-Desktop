import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChatArtStatus } from '../../core/art-wardrobe';
import type { SheetRef } from '../../core/character-sheet';
import type { ArtScope } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { ReaderIcon } from '../ReaderMenu';
import { artError, artRequest, changedCharacters } from './client';
import { artArchiveAction, artArchiveState } from './archive-labels';
import './sheet-art.css';

type Update = (item: ChatArtStatus) => void;
type Host = React.RefObject<HTMLElement | null>;

// Share one lookup per viewport, not one full log read per card. Watch only
// nearby sheets and use a shorter interval while an archive is being built.
function sheetFeed(app: AppRpcClient, scope: ArtScope) {
  const visible = new Map<Update, SheetRef>();
  let timer: ReturnType<typeof setTimeout>;
  let version = 0;
  function refresh() {
    ++version;
    clearTimeout(timer);
    if (visible.size && !document.hidden) timer = setTimeout(read, 40);
  }
  async function read() {
    const request = version;
    const entries = [...visible.entries()];
    let busy = false;
    for (let i = 0; i < entries.length; i += 100) {
      const group = entries.slice(i, i + 100);
      const sheets = group.map(([, sheet]) => sheet);
      try {
        const rows = await artRequest<ChatArtStatus[]>(app, { ...scope, op: 'sheetCharacters', sheets });
        if (version !== request) return;
        group.forEach(([update], index) => {
          busy ||= !!rows[index].busy;
          update(rows[index]);
        });
      } catch (error) {
        if (version !== request) return;
        for (const [update, sheet] of group)
          update({ name: sheet.name, revision: '', error: artError(error) });
      }
    }
    if (version === request && visible.size)
      timer = setTimeout(read, busy ? 1050 : 15000);
  }
  function subscribe(sheet: SheetRef, update: Update) {
    if (!visible.size) {
      window.addEventListener('focus', refresh);
      window.addEventListener(changedCharacters, refresh);
      document.addEventListener('visibilitychange', refresh);
    }
    visible.set(update, sheet);
    refresh();
    return () => {
      visible.delete(update);
      refresh();
      if (!visible.size) {
        window.removeEventListener('focus', refresh);
        window.removeEventListener(changedCharacters, refresh);
        document.removeEventListener('visibilitychange', refresh);
      }
    };
  }
  return { app, scope, refresh, subscribe };
}

const Context = createContext<ReturnType<typeof sheetFeed> | null>(null);

export function SheetArtProvider({ app, cardId, chatSlot, building, children }: ArtScope & {
  app: AppRpcClient | null; building: boolean; children: React.ReactNode;
}) {
  const feed = useMemo(() => app && sheetFeed(app, { cardId, chatSlot }), [app, cardId, chatSlot]);
  useEffect(() => { feed?.refresh(); }, [feed, building]);
  return <Context.Provider value={feed}>{children}</Context.Provider>;
}

// Illustrated cards keep separate desktop and phone headings in the DOM.
export function sheetHeadings(viewer: Element | null) {
  return [...viewer?.querySelectorAll<HTMLElement>('h1.char-name, h1.illustrated-name, .compact-character-name') ?? []];
}

// The viewer replaces its own DOM when selecting a skin or collapsing a
// sheet. Never put the control inside the name, the parser's source text or
// the viewer's expand button. Keep the normal React header as the fallback.
function useViewerDock(host: Host, enabled: boolean) {
  const [dock, setDock] = useState<HTMLElement>();
  // The owning article's ref is attached after this child's layout phase.
  useEffect(() => {
    const root = host.current;
    if (!enabled || !root) return;
    let node: HTMLElement | undefined;
    let measured: HTMLElement[] = [];
    const sizes = new ResizeObserver(attach);
    function attach() {
      const headings = sheetHeadings(root!.querySelector('.story-character-slot .char-info-runtime-host'));
      for (const el of measured) if (!headings.includes(el)) sizes.unobserve(el);
      for (const el of headings) if (!measured.includes(el)) sizes.observe(el);
      measured = headings;
      const title = headings.find(el => el.offsetWidth);
      const anchor = title?.closest('button') ?? title;
      if (node && anchor?.nextElementSibling === node) return;
      node?.remove();
      node = undefined;
      if (anchor) {
        node = document.createElement('span');
        node.className = 'pod-sheet-dock';
        node.setAttribute('data-char-info-runtime-owned', '1');
        anchor.after(node);
      }
      setDock(node);
    }
    const observer = new MutationObserver(attach);
    observer.observe(root, { subtree: true, childList: true });
    attach();
    return () => { observer.disconnect(); sizes.disconnect(); node?.remove(); };
  }, [host, enabled]);
  return dock;
}

export function SheetArt({ host, floorRef, name }: { host: Host; floorRef: string; name: string }) {
  const feed = useContext(Context);
  const dock = useViewerDock(host, !!feed);
  const [status, setStatus] = useState<ChatArtStatus>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    setStatus(undefined);
    setError('');
    const root = host.current;
    if (!feed || !root) return;
    const subscribe = () => feed.subscribe({ ref: floorRef, name }, setStatus);
    if (!window.IntersectionObserver) return subscribe();
    let leave: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) leave ??= subscribe();
      else { leave?.(); leave = undefined; }
    }, { rootMargin: '250px 0px' });
    observer.observe(root);
    return () => { observer.disconnect(); leave?.(); };
  }, [feed, host, floorRef, name]);

  if (!feed) return null;
  async function build() {
    if (!feed || !status || status.busy || lock.current) return;
    if (!status.revision || status.conflict) { setError(''); feed.refresh(); return; }
    lock.current = true;
    setPending(true);
    setError('');
    try {
      const [row] = await artRequest<ChatArtStatus[]>(feed.app, { ...feed.scope, op: 'buildCharacter',
        sheet: { ref: floorRef, name }, name: status.name, revision: status.revision });
      setStatus(row);
    } catch (e) { setError(artError(e)); }
    finally {
      lock.current = false;
      setPending(false);
      feed.refresh();
    }
  }
  const button = <SheetButton name={name} status={status} pending={pending} error={error} build={build} />;
  const failed = error || status?.error;
  const note = failed && <span className="pod-sheet-note" role="status">
    {status?.archive && !status.conflict && '已保留原有生图档案。'}{artError(failed)}
  </span>;
  if (!dock) return <>{button}{note}</>;
  return <>{createPortal(button, dock)}{note && dock.parentElement && createPortal(note, dock.parentElement)}</>;
}

export function SheetButton({ name, status, pending, error, build }: {
  name: string; status?: ChatArtStatus; pending: boolean; error?: string; build: () => void;
}) {
  const archived = status?.archive;
  const busy = pending || status?.busy;
  const failed = error || status?.error;
  const retry = status && (!status.revision || status.conflict);
  const action = retry ? '刷新生图档案' : artArchiveAction(archived, busy);
  const state = !status ? '读取中…' : retry ? '待核对' : artArchiveState(archived);
  const hint = archived === 'shared' ? '已有共享生图档案，重新生图建档仅更新当前存档。'
    : archived === 'disabled' ? '生图档案已停用，重新生图建档会保留停用设置。'
    : archived ? '按这张角色卡的外貌和衣着更新生图档案，失败时保留原档。' : '根据这张卡的外貌和衣着创建生图档案，不改动角色档案。';
  return <button className="pod-sheet-action" type="button" disabled={!status || !!busy}
    data-archive={archived || 'none'} aria-label={name + ' · ' + state + ' · ' + action}
    title={failed || hint} aria-busy={!!busy} onClick={event => { event.stopPropagation(); build(); }}>
    <span><ReaderIcon name={archived || busy || retry ? 'refresh' : 'cards'} />{action}</span>
    <small aria-live="polite">{state}</small>
  </button>;
}
