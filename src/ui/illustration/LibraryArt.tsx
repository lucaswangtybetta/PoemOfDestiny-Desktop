// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { artName, type ChatArtStatus } from '../../core/art-wardrobe';
import type { ArtScope } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { ReaderIcon } from '../ReaderMenu';
import { artError, artRequest, changedCharacters } from './client';
import { SheetButton, sheetHeadings } from './SheetArt';
import { artArchiveAction, artArchiveState } from './archive-labels';
import './library-art.css';

interface Frame {
  host: Element;
  list: HTMLElement | null;
  controls: HTMLElement | null;
  header: HTMLElement | null;
  names: string[];
  selected: string;
  title: HTMLElement | null;
}

function useLibraryFrame() {
  const [frame, setFrame] = useState<Frame>();
  useEffect(() => {
    let host: Element | null = null;
    let scheduled = 0;
    const queue = () => { if (!scheduled) scheduled = requestAnimationFrame(update); };
    const body = new MutationObserver(queue);
    const inner = new MutationObserver(queue);
    const sizes = new ResizeObserver(queue);
    let measured: HTMLElement[] = [];
    function update() {
      scheduled = 0;
      const next = document.querySelector('body > .char-info-library-host');
      if (host !== next) {
        inner.disconnect();
        host = next;
        if (host) inner.observe(host, { childList: true, characterData: true, subtree: true });
      }
      const layout = host?.querySelector('.char-info-library-current-layout');
      if (!layout) { measured = []; sizes.disconnect(); setFrame(undefined); return; }
      const list = layout.querySelector<HTMLElement>('.char-info-library-list');
      const controls = layout.querySelector<HTMLElement>('.char-info-library-list-controls');
      const header = layout.querySelector<HTMLElement>('.char-info-library-header');
      const names = [...list?.querySelectorAll(':scope > button .char-info-library-list-copy strong') ?? []]
        .map(el => el.textContent?.trim() || '');
      const selected = header?.querySelector('h2')?.textContent?.trim() || '';
      // Only bind to the selected viewer after it has finished switching.
      const headings = sheetHeadings(layout.querySelector('.char-info-library-viewer'));
      const heading = headings.find(el => el.offsetWidth);
      const title = heading && artName(heading.textContent || '') === artName(selected) ? heading : null;
      const showHeader = !title && !!header && !!header.clientWidth && (!list?.clientWidth || !names.includes(selected));
      const current = { host: layout, list, controls, title, header: showHeader ? header : null, names, selected };
      setFrame(old => old && old.host === layout && old.list === list && old.controls === controls &&
        old.title === title && old.header === current.header && old.selected === selected && old.names.length === names.length &&
        names.every((n, i) => n === old.names[i]) ? old : current);
      const elements = [list, header, ...headings].filter((el): el is HTMLElement => !!el);
      for (const el of measured) if (!elements.includes(el)) sizes.unobserve(el);
      for (const el of elements) if (!measured.includes(el)) sizes.observe(el);
      measured = elements;
    }
    body.observe(document.body, { childList: true });
    update();
    return () => { body.disconnect(); inner.disconnect(); sizes.disconnect(); cancelAnimationFrame(scheduled); };
  }, []);
  return frame;
}

// Keep buttons siblings of the plugin's own row buttons. The plugin owns
// filtering, sorting and selection, React owns just the extra grid column.
function Mount({ host, className, children, after }: {
  host: HTMLElement; className: string; children: React.ReactNode; after?: boolean;
}) {
  const node = useMemo(() => document.createElement('div'), [host]);
  useLayoutEffect(() => {
    node.className = className;
    if (after) host.after(node);
    else host.append(node);
    return () => node.remove();
  }, [host, node, className, after]);
  return createPortal(children, node);
}

interface Props extends ArtScope {
  app: AppRpcClient;
  building: boolean;
}

export function LibraryArt({ app, cardId, chatSlot, building }: Props) {
  const frame = useLibraryFrame();
  const host = frame?.host;
  const [rows, setRows] = useState<ChatArtStatus[]>();
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<string[]>([]);
  const active = useRef(new Set<string>());
  const refresh = () => setReload(value => value + 1);
  useEffect(() => {
    if (!host) { setRows(undefined); setError(''); setLoadError(''); return; }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const items = await artRequest<ChatArtStatus[]>(app, { op: 'chatCharacters', cardId, chatSlot });
        if (!live) return;
        setLoadError('');
        setRows(items);
        if (items.some(item => item.busy)) timer = setTimeout(() => void read(), 1150);
        else if (items.some(item => item.updated)) timer = setTimeout(() => void read(), 6100);
      } catch (e) {
        if (live) { setLoadError(artError(e)); setRows([]); }
      }
    }
    void read();
    window.addEventListener('focus', refresh);
    window.addEventListener(changedCharacters, refresh);
    return () => {
      live = false; clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(changedCharacters, refresh);
    };
  }, [app, cardId, chatSlot, host, building, reload]);

  if (!frame) return null;
  const byName = new Map(rows?.map(item => [artName(item.name), item]));
  const lookup = (name: string) => rows?.find(row => row.name === name) ?? byName.get(artName(name));
  async function build(item?: ChatArtStatus) {
    setError('');
    if (!item) { refresh(); return; }
    const { name, revision } = item;
    if (item.busy || active.current.has(name)) return;
    active.current.add(name);
    setPending([...active.current]);
    try {
      const next = await artRequest<ChatArtStatus[]>(app, { op: 'buildCharacter', name, revision, cardId, chatSlot });
      setRows(next);
    } catch (e) {
      setError(name + ' · ' + artError(e));
    } finally {
      active.current.delete(name);
      setPending([...active.current]);
      refresh();
    }
  }
  function control(name: string, index?: number) {
    const item = lookup(name);
    const has = item?.archive;
    const busy = item?.busy || (item && pending.includes(item.name));
    const label = !rows ? '读取中…' : !item ? '刷新生图档案' : artArchiveAction(has, busy);
    const state = !rows ? '生图档案' : !item ? '资料未同步' : busy ? '生图档案' :
      item.error ? (has ? '生图更新失败' : '生图建档失败') : has === 'disabled' ? '生图 · 已停用' : has === 'shared' ? '生图 · 共享' :
      item.updated ? '生图 · 已更新' : artArchiveState(has);
    const title = !item ? '重新读取当前聊天的角色资料' :
      '读取「' + name + '」的角色资料，' + (has ? '更新生图档案，保留未返回的字段。' : '为外貌和服装建立生图档案。') +
      (has === 'shared' ? '仅为当前存档建立本地版本。' : '');
    return <div key={index ?? 'selected'} className="art-profile-cell" style={index == null ? {} : { gridRow: index + 1 }}
      data-archive={item?.error ? 'error' : busy ? 'busy' : has || 'none'}>
      <span aria-live="polite">{state}</span>
      <button type="button" title={title} aria-label={name + ' · ' + label} disabled={!rows || !!busy}
        onClick={event => { event.stopPropagation(); void build(item); }}>
        <ReaderIcon name={has || busy ? 'refresh' : 'cards'} />{label}
      </button>
    </div>;
  }
  const failed = rows?.find(item => item.error && (frame.names.includes(item.name) || frame.selected === item.name));
  const message = loadError || error || (failed ? failed.name + ' · ' + artError(failed.error) : '');
  const selected = lookup(frame.selected);
  const feedback = message && <div className="art-profile-error" role="alert">{message}</div>;
  return <>
    {frame.list && frame.names.length > 0 && <Mount host={frame.list} className="art-profile-column">
      {frame.names.map(control)}
    </Mount>}
    {frame.title && selected && <Mount host={frame.title.closest('button') ?? frame.title} after className="pod-sheet-dock">
      <SheetButton name={frame.selected} status={selected} pending={pending.includes(selected.name)}
        build={() => selected.conflict ? refresh() : void build(selected)} />
    </Mount>}
    {frame.title && selected && message && !frame.list?.clientWidth && frame.title.parentElement &&
      <Mount host={frame.title.parentElement} className="pod-sheet-note">{feedback}</Mount>}
    {frame.header && selected && <Mount host={frame.header} className="art-profile-selected">
      {control(frame.selected)}
    </Mount>}
    {frame.controls && feedback && <Mount host={frame.controls} className="art-profile-message">{feedback}</Mount>}
    {frame.header && feedback && <Mount host={frame.header} className="art-profile-message">{feedback}</Mount>}
  </>;
}
