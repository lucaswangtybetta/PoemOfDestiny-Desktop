// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import type { HistoryPage, StoryTurnItem } from '../app-model';
import { InlineRegexWidget } from '../FloorRenderer';
import type { SharedFloorProps } from './floor-view';
import { isReaderPhone } from '../companion-client';
import { statusFloors } from './status-floors';
import { StoryToolButton } from './StoryToolButton';
import { StatusPhoneActions } from './StatusPhoneActions';
import { StatusAvatars } from './StatusAvatars';
import type { ArtAccess } from '../illustration/gallery-client';
import './status-panel.css';

type Snapshot = Record<string, unknown>;
type Widget = ComponentProps<typeof InlineRegexWidget>;
interface StatusProps {
  art?: ArtAccess;
  widget: SharedFloorProps & Pick<Widget, 'html' | 'charName' | 'userName' | 'statData' | 'onSetInput'>;
  turns: StoryTurnItem[];
  remaining: number;
  loadEarlier: (beforeTurnId: string) => Promise<HistoryPage>;
  loadSnapshot: (turnId: string) => Promise<Snapshot | null>;
  readOnly: boolean;
}

export function StatusLauncher(props: StatusProps) {
  const [open, setOpen] = useState(false);
  return <>
    <StoryToolButton tool="状态栏" className="status-launcher" aria-label="状态栏" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)} />
    {open && createPortal(<StatusDialog key={props.turns.at(-1)?.turnId} {...props} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

// A closed dialog has no selected ID and no mounted card. A new reply resets
// the page cursor, so an old branch can never appear under the new one.
function StatusDialog({ widget, art, turns, remaining, loadEarlier, loadSnapshot, readOnly, onClose }:
  StatusProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [earlier, setEarlier] = useState<HistoryPage>();
  const [loading, setLoading] = useState(false);
  const [pageError, setPageError] = useState(false);
  const [picked, setPicked] = useState('');
  // Native mobile selects can open when showModal() focuses its first control.
  // Keep the list unmounted until the player explicitly asks for a floor.
  const phone = isReaderPhone();
  const [choosing, setChoosing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const pickerId = React.useId();
  const picker = useRef<HTMLButtonElement>(null);
  const choose = (turnId: string) => {
    setPicked(turnId);
    setChoosing(false);
    picker.current?.focus({preventScroll:true});
  };
  const [cardDocument, setCardDocument] = useState<Document>();
  const floors = statusFloors(turns, earlier?.turns);
  const index = Math.max(0, floors.findIndex(t => t.turnId === picked));
  const selected = floors[index];
  const hasMore = (earlier?.earlierFloorCount ?? remaining) > 0;
  const historical = Boolean(selected && turns.at(-1)?.turnId !== selected.turnId);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function more() {
    const before = earlier?.turns[0] ?? turns[0];
    if (!before || loading) return;
    setLoading(true);
    setPageError(false);
    try {
      const page = await loadEarlier(before.turnId);
      setEarlier({ turns: [...page.turns, ...(earlier?.turns ?? [])], earlierFloorCount: page.earlierFloorCount });
    } catch {
      setPageError(true);
    } finally {
      setLoading(false);
    }
  }
  const earlierButton = hasMore && <button type="button" className="status-more" aria-label="加载更早楼层"
    disabled={loading} onClick={more}>
    {loading ? '读取中…' : pageError ? '重试' : <>更早<span>楼层</span></>}
  </button>;
  return <dialog ref={dialog} className="status-dialog" data-expanded={expanded || undefined} aria-label="状态栏"
    onCancel={event => {
      if (choosing) { event.preventDefault(); setChoosing(false); picker.current?.focus(); }
      else onClose();
    }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className={phone ? 'status-panel status-phone' : 'status-panel'}>
      <header className="status-actions">
        <strong>状态栏</strong>
        {phone ? (floors.length > 1 || hasMore) && <button ref={picker} type="button"
          className="status-floor-toggle" aria-label="查看楼层" aria-expanded={choosing}
          aria-controls={choosing ? pickerId : undefined} onClick={() => setChoosing(value => !value)}>
          {index > 0 ? '第 ' + selected.index + ' 楼' : '楼层'}<span aria-hidden="true" />
        </button> : <>
          <select aria-label="查看楼层" value={index ? selected.turnId : ''} onChange={e => setPicked(e.target.value)}>
            {floors.length ? floors.map((turn, i) =>
              <option key={turn.turnId} value={i ? turn.turnId : ''}>{i ? '' : '最新 · '}第 {turn.index} 楼</option>
            ) : <option value="">当前状态</option>}
          </select>
          {earlierButton}
        </>}
        {index > 0 && <button type="button" aria-label="回到最新" onClick={() => choose('')}><span>回到</span>最新</button>}
        {phone && <StatusPhoneActions doc={cardDocument} expanded={expanded} setExpanded={setExpanded}
          closePicker={() => setChoosing(false)} readOnly={historical || readOnly} />}
        <button type="button" aria-label="关闭状态栏" className="status-close" onClick={onClose}>×</button>
      </header>
      {phone && choosing && <div id={pickerId} role="group" aria-label="选择状态楼层" className="status-floor-list">
        {floors.map((turn, i) =>
          <button type="button" key={turn.turnId} aria-pressed={index === i} onClick={() => choose(i ? turn.turnId : '')}>
            {i ? '第 ' + turn.index + ' 楼' : '最新 · ' + turn.index}
          </button>)}
        {earlierButton}
      </div>}
      {historical && <div className="status-hint" role="status">历史记录 · 只读</div>}
      {pageError && <div className="status-hint" role="alert">读取更早楼层失败，请重试。</div>}
      <div className="status-frame" onLoadCapture={event => {
        const frame = event.target;
        if (!(frame instanceof HTMLIFrameElement)) return;
        setCardDocument(frame.contentDocument ?? undefined);
        frame.title = selected ? `第 ${selected.index} 楼状态栏` : '当前状态栏';
        // Keyboard events from the card do not bubble out of its document.
        frame.contentDocument?.addEventListener('keydown', e => {
          if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || frame.contentDocument?.fullscreenElement) return;
          const overlay = frame.contentDocument?.querySelector('[title^="关闭"],[role="dialog"], dialog[open]');
          if (!overlay) onClose();
        });
      }} key={selected?.turnId ?? 'opening'}>
        {historical ? <SnapshotView widget={widget} turn={selected} loadSnapshot={loadSnapshot} />
          : <PanelWidget widget={widget} turn={selected} readOnly={readOnly} />}
      </div>
      {cardDocument?.defaultView && !historical && !readOnly &&
        <StatusAvatars doc={cardDocument} art={art} snapshot={widget.statData} />}
    </div>
  </dialog>;
}

function SnapshotView({ widget, turn, loadSnapshot }: Pick<StatusProps, 'widget' | 'loadSnapshot'> & { turn: StoryTurnItem }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    loadSnapshot(turn.turnId).then(value => {
      if (active) setSnapshot(value);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [loadSnapshot, turn.turnId, attempt]);
  if (failed) return <div className="status-empty">读取本楼状态失败
    <button onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>重试</button></div>;
  if (snapshot === undefined) return <div className="status-empty">正在读取第 {turn.index} 楼…</div>;
  if (!snapshot || !Object.keys(snapshot).length) return <div className="status-empty">第 {turn.index} 楼没有保存状态快照。</div>;
  return <PanelWidget widget={{ ...widget, statData: snapshot }} turn={turn} readOnly />;
}

// Older snapshots contain character data, but the avatar gallery, map annotations
// and theme preferences belong to the active card, not to each historical turn.
const snapshotStyle = `<style>
  #status-window :is([class*="__attributePlusBtn--"], [class*="__itemDeleteButton--"],
    [class*="__itemHideButton--"], [class*="__partnerPresenceToggle--"], [class*="__deletePartnerBtn--"],
    [class*="__hidePartnerBtn--"], [class*="__partnerGalleryActionButton--"], [class*="__partnerGalleryDeleteButton--"],
    [class*="__markerWorkbenchButton--"], [class*="__drawToggle--"], [class*="__clearButton--"],
    [class*="__markerButton--"], [class*="__toggleRow--"], [title="设置"], [title="隐藏"], [title="取消隐藏"],
    [class*="__removeBtn--"], [class*="__addBtn--"], [title="删除"],
    [title="切换为在场"], [title="切换为离场"]) {display:none!important}
  #status-window :is([class*="__imageButton--"], [class*="__partnerDefaultAvatar--"],
    [class*="__partnerGalleryTitleButton--"]) {pointer-events:none;interactivity:inert}
</style>`;

function PanelWidget({ widget, turn, readOnly }: Pick<StatusProps, 'widget' | 'readOnly'> & {turn?: StoryTurnItem}) {
  const { scopedVariables, html } = widget;
  // Adaptive rules can arrive after opening. Keep this floor's rules until
  // it closes or changes so a new srcDoc doesn't dismiss the avatar picker.
  const [regexScripts] = useState(() => widget.regexScripts);
  return <InlineRegexWidget {...widget} regexScripts={regexScripts}
    userName={turn?.userName || widget.userName}
    html={readOnly ? '<!doctype html><html><head>' + snapshotStyle + '</head>' + html + '</html>' : html}
    snapshotOnly={readOnly}
    scopedVariables={readOnly ? { ...scopedVariables, character: { ...scopedVariables?.character, status_edit_enabled: false } } : scopedVariables}
    storyTurns={readOnly && turn ? [turn] : widget.storyTurns}
    rawNarrative={turn?.narrative ?? ''}
    messageId={turn?.index ?? 0}
    onSendMessage={readOnly ? () => {} : widget.onSendMessage}
    onSetInput={readOnly ? undefined : widget.onSetInput}
    onHelperControl={readOnly ? undefined : widget.onHelperControl}
    onReplaceWorldbook={readOnly ? undefined : widget.onReplaceWorldbook}
    onMutateMessages={readOnly ? undefined : widget.onMutateMessages}
    onUpdateStatData={readOnly ? undefined : widget.onUpdateStatData}
  />;
}
