// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GalleryKey, PortraitRoster } from '../../core/art-gallery';
import { artName, type ChatArtStatus } from '../../core/art-wardrobe';
import { painters } from '../../core/floor-art';
import { ArtLayer } from '../illustration/ArtLayer';
import { AvatarCrop } from '../illustration/AvatarCrop';
import { HeroProfileForm } from '../illustration/HeroProfileForm';
import { ImageLibrary } from '../illustration/ImageLibrary';
import { artError, artRequest } from '../illustration/client';
import { artArchiveAction, artArchiveState } from '../illustration/archive-labels';
import type { ArtAccess } from '../illustration/gallery-client';
import { ReaderIcon } from '../ReaderMenu';
import { type AvatarHost, importPortrait, useAvatarFrame } from './avatar-frame';

function Mount({ anchor: { host, kind }, children }: { anchor: AvatarHost; children: React.ReactNode }) {
  const node = useMemo(() => host.ownerDocument.createElement('div'), [host]);
  useLayoutEffect(() => {
    node.className = 'reader-portrait reader-portrait-' + kind;
    if (kind === 'modal') host.prepend(node);
    else host.append(node);
    return () => node.remove();
  }, [host, kind, node]);
  return createPortal(children, node);
}

function findPerson(rows: ChatArtStatus[], anchor: AvatarHost) {
  if (anchor.player) return rows.find(row => row.player);
  const exact = rows.find(row => !row.player && row.name === anchor.name);
  if (exact) return exact;
  const matches = rows.filter(row => !row.player && artName(row.name) === artName(anchor.name));
  return matches.length === 1 ? matches[0] : undefined;
}

type Action = 'buildCharacter' | 'renderAvatar';
const identity = (row: ChatArtStatus) => (row.player ? 'hero:' : 'partner:') + row.name;

function PortraitTools({ access, anchors, snapshot }: { access: ArtAccess; anchors: AvatarHost[]; snapshot: unknown }) {
  const { app, scope: { cardId, chatSlot } } = access;
  const modal = anchors.find(anchor => anchor.kind === 'modal');
  const [roster, setRoster] = useState<PortraitRoster>();
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<{ key: string; text: string }>();
  const [pending, setPending] = useState<Record<string, Action>>({});
  const [reload, setReload] = useState(0);
  const [picker, setPicker] = useState(false);
  const [editing, setEditing] = useState<ChatArtStatus>();
  const [crop, setCrop] = useState<GalleryKey>();
  const sending = useRef(new Set<string>());
  const generating = useRef<AvatarHost | undefined>(undefined);
  const refresh = () => setReload(value => value + 1);

  useLayoutEffect(() => {
    generating.current = undefined;
    setCrop(undefined);
    setPicker(false);
  }, [modal?.host, modal?.name]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const result = await artRequest<PortraitRoster>(app, { op: 'portraitRoster', cardId, chatSlot });
        if (!live) return;
        setRoster(result);
        setError('');
        const current = generating.current;
        if (current && current.host === modal?.host && current.name === modal.name) {
          const portrait = findPerson(result.people, current)?.portrait;
          if (!portrait?.state) {
            generating.current = undefined;
            if (portrait?.result && !portrait.error && current.host.isConnected) setCrop(portrait.result);
          }
        }
        if (result.people.some(row => row.busy || row.portrait?.state)) timer = setTimeout(read, 1150);
      } catch (err) {
        if (live) { setError(artError(err)); setRoster(undefined); }
      }
    }
    void read();
    window.addEventListener('focus', refresh);
    return () => { live = false; clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, [app, cardId, chatSlot, reload, modal?.host, modal?.name, snapshot]);

  function saved(next: ChatArtStatus) {
    setRoster(current => current && {
      ...current, people: current.people.map(item => item.player ? next : item),
    });
    setFailed(undefined);
    setError('');
    setEditing(undefined);
    refresh();
  }

  async function run(row: ChatArtStatus, op: Action, anchor: AvatarHost) {
    const key = identity(row);
    if (!anchor.host.isConnected || sending.current.has(key) || row.busy || row.portrait?.state || row.conflict) return;
    sending.current.add(key);
    setFailed(undefined);
    setPending(old => ({ ...old, [key]: op }));
    try {
      const result = await artRequest<PortraitRoster | ChatArtStatus[]>(app, {
        op, cardId, chatSlot, name: row.name, player: !!row.player, revision: row.revision,
      });
      if (op === 'renderAvatar' && anchor.host.isConnected && !Array.isArray(result)) {
        setRoster(result);
        generating.current = anchor;
      }
    } catch (e) { setFailed({ key, text: artError(e) }); }
    finally {
      sending.current.delete(key);
      setPending(old => { const next = { ...old }; delete next[key]; return next; });
      refresh();
    }
  }
  function controls(anchor: AvatarHost, index: number) {
    const { kind, name } = anchor;
    const item = roster && findPerson(roster.people, anchor);
    const key = item && identity(item);
    const action = key && pending[key];
    const has = item?.archive;
    const base = item?.base;
    const hero = !!item?.player;
    const building = item?.busy || action === 'buildCharacter';
    const painting = item?.portrait?.state || action === 'renderAvatar';
    const archived = (has === 'local' || has === 'shared') && (!hero || base?.built);
    const badge = building ? '生图档案更新中' : !item ? (error || roster ? '生图档案未同步' : '读取中…') :
      item.conflict ? '生图档案重名待核对' : hero && !base?.saved ? '基础资料待填写' :
      hero && !base?.built ? (has ? '资料已更新' : '基础资料已保存') :
      has === 'disabled' ? '生图 · 已停用' : has === 'shared' ? '生图 · 已建档 · 共享' : artArchiveState(has);
    const label = !item ? '刷新生图档案' : artArchiveAction(has, building);
    const message = error || (failed && key === failed.key && failed.text) || item?.error || (archived && item?.portrait?.error);
    const inModal = kind === 'modal';
    // The list can be only one name wide. Keep its badge compact and place
    // actions on the selected sheet or in the avatar popover.
    if (kind === 'row') return <Mount key={kind + index} anchor={anchor}>
      <span className="rp-badge" data-ready={!!archived} title={message || undefined}>{badge}</span>
    </Mount>;
    const busy = !!(building || painting);
    const hint = !item ? '重新读取生图档案' : hero && !base?.saved ? '请先填写并保存主角基础资料。' :
      (has ? '根据当前外貌和服装更新生图档案。' : '用当前人物的外貌和服装建立生图档案。') +
      (has === 'shared' ? '只更新当前存档。' : '');
    return <Mount key={kind + index} anchor={anchor}>
      <div className="rp-line" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <span className="rp-badge" data-ready={!!archived} aria-live="polite">{badge}</span>
        {hero && <button type="button" aria-label={base?.saved ? '编辑主角基础资料' : '填写主角基础资料'}
          title={base?.saved ? '修改主角外貌和五官' : '填写主角外貌与五官，保存基础资料'}
          className={!base?.saved ? 'rp-next' : ''} disabled={busy || !base || item?.conflict}
          onClick={() => setEditing(item)}>
          <ReaderIcon name="personas" />{base?.saved ? '编辑资料' : '填写资料'}
        </button>}
        <button type="button" aria-label={hero ? label : name + ' · ' + label} title={hint}
          disabled={busy || item?.conflict || (!roster && !error) || (hero && !base?.saved)}
          className={base?.saved && !base.built ? 'rp-next' : ''}
          onClick={() => item ? void run(item, 'buildCharacter', anchor) : refresh()}>
          <ReaderIcon name={has || !item ? 'refresh' : 'cards'} />{label}
        </button>
        {inModal && roster && <small>{painters[roster.painter]}</small>}
      </div>
      {inModal && <div className="rp-actions">
        <button type="button" className="rp-primary" disabled={busy || !archived || item?.conflict}
          title={archived ? '按当前生图档案生成一张头像，完成后可裁剪' : has === 'disabled' ? '请先启用生图档案' : '请先完成生图建档'}
          onClick={() => item && void run(item, 'renderAvatar', anchor)}>
          <ReaderIcon name="illustration" />
          {item?.portrait?.state === 'queued' ? '排队中…' : painting ? '生成中…' : '生成头像'}
        </button>
        <button type="button" disabled={action === 'renderAvatar'} onClick={() => { generating.current = undefined; setPicker(true); }}>
          <ReaderIcon name="cards" />从图库选择
        </button>
      </div>}
      {message && <div className="rp-error" role="alert">{artError(message)}</div>}
      {inModal && !message && hero && !busy && !base?.built && <small>{!base?.saved
        ? '先点「填写资料」补充主角的五官和外貌，保存后再点「生图建档」。'
        : has ? '请点「重新生图建档」应用当前基础资料，原头像会保留。' : '点「生图建档」将基础资料转为绘图特征，完成后即可生成头像。'}</small>}
      {inModal && !message && painting && <small>完成后会自动打开裁剪，关闭窗口后也能在图库找到原图。</small>}
      {inModal && !message && has === 'disabled' && <small>请在生图设置的「角色生图档案」中启用这份档案。</small>}
    </Mount>;
  }
  return <>
    {anchors.map(controls)}
    {editing && <HeroProfileForm access={access} subject={editing} close={() => setEditing(undefined)} onSaved={saved} />}
    {modal && picker && <ArtLayer variant="lib-overlay" title="从图库选择" close={() => setPicker(false)}>
      <ImageLibrary {...access} pick={setCrop} />
    </ArtLayer>}
    {modal && crop && <AvatarCrop key={crop.id} access={access} item={crop} onClose={() => setCrop(undefined)}
      target={{ name: modal.name, apply: file => { importPortrait(modal, file); setPicker(false); } }} />}
  </>;
}

export function StatusAvatars({ doc, art, snapshot }: { doc: Document; art?: ArtAccess; snapshot: unknown }) {
  const anchors = useAvatarFrame(doc);
  return art && anchors.length ? <PortraitTools access={art} anchors={anchors} snapshot={snapshot} /> : null;
}
