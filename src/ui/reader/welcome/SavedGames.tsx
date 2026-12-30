import React, { useId, useRef, useState } from 'react';
import { savedGames } from '../../../core/chat-slots';
import type { ChatSlotSummary } from '../../app-model';
import { ReaderIcon } from '../../ReaderMenu';
import type { WelcomeProps } from './useNewGame';

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function savedAt(slot: ChatSlotSummary) {
  const time = Date.parse(slot.updatedAt);
  return Number.isFinite(time) ? dateFormat.format(time) : '开场白';
}

type Props = Pick<WelcomeProps, 'data' | 'blocked' | 'callTool' | 'onEnter'> & {
  setBusy: (busy: boolean) => void;
  onDeleted: () => void;
};

export function SavedGames({ data, blocked, callTool, onEnter, setBusy, onDeleted }: Props) {
  const [reading, setReading] = useState('');
  const [error, setError] = useState('');
  const [target, setTarget] = useState<ChatSlotSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const detail = useId();
  const card = data?.config.activeCardId;
  const current = data?.activeChatSlot || 'default';
  const slots = data ? savedGames(data.chatSlots ?? [], data.config, current, blocked) : [];
  // A refreshed list can renumber the rows while the dialog is open. Never
  // transfer confirmation to a different save or a newer version of this one.
  const unchanged = target && slots.some(slot => slot.slotId === target.slotId &&
    slot.storyKey === target.storyKey && slot.revision === target.revision && slot.label === target.label);

  async function resume(slotId: string) {
    if (reading || target || !card) return;
    if (slotId === current) {
      onEnter('chat');
      return;
    }
    if (blocked) return;
    setReading(slotId);
    setBusy(true);
    setError('');
    try {
      const next = await callTool('story_app_switch_chat_slot', { slotId }, { throwOnError: true });
      if (next?.activeChatSlot !== slotId || next.config.activeCardId !== card) {
        throw Error('没有找到这份存档，请重新选择。');
      }
      onEnter('chat');
    } catch (reason) {
      setReading('');
      setError(reason instanceof Error ? reason.message : '未能读取存档。');
    } finally {
      setBusy(false);
    }
  }

  function askToDelete(slot: ChatSlotSummary) {
    if (blocked || reading || target || !card) return;
    setError('');
    setTarget(slot);
    dialog.current?.showModal();
  }

  async function confirmDelete() {
    if (!target || !unchanged || blocked || deleting || !card) return;
    setDeleting(true);
    setBusy(true);
    setError('');
    try {
      const next = await callTool('story_app_delete_chat_slot', {
        slotId: target.slotId, expectedStoryKey: target.storyKey,
        expectedRevision: target.revision, fromSaveList: true,
      }, { throwOnError: true });
      if (!next || next.config.activeCardId !== card ||
          savedGames(next.chatSlots ?? [], next.config).some(slot => slot.storyKey === target.storyKey)) {
        throw Error('未能确认删除结果，请刷新后核对存档。');
      }
      dialog.current?.close();
      onDeleted();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '未能删除存档，请重试。');
    } finally {
      setDeleting(false);
      setBusy(false);
    }
  }

  return (
    <div className="welcome-library">
      <div className="welcome-saves" role="group" aria-label="存档列表" aria-busy={!!reading || deleting}>
        {slots.map(slot => {
          const active = slot.slotId === current;
          return (
            <div className="welcome-save-row" key={slot.storyKey}>
              <button type="button" className="welcome-save" aria-current={active || undefined}
                disabled={!!reading || deleting || (!active && blocked)} onClick={() => void resume(slot.slotId)}>
                <ReaderIcon name="save" />
                <span><strong>{slot.label}</strong><small>{savedAt(slot)}</small></span>
                {reading === slot.slotId ? <em>读取中</em> : active && <em>当前</em>}
              </button>
              <button type="button" className="welcome-save-delete" aria-label={`删除${slot.label}`}
                title={blocked ? '请先完成当前操作' : '删除存档'} disabled={blocked || !!reading || deleting || !card}
                onClick={() => askToDelete(slot)}>
                <ReaderIcon name="trash" />
              </button>
            </div>
          );
        })}
        {!slots.length && <p role="status">暂无存档</p>}
      </div>
      {!target && error && <p role="alert">{error}</p>}
      <dialog ref={dialog} className="welcome-delete-dialog" aria-labelledby={title} aria-describedby={detail}
        onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
        onCancel={event => { if (deleting) event.preventDefault(); }}
        onClose={() => { setError(''); setTarget(null); }}>
        <div className="welcome-delete-emblem"><ReaderIcon name="trash" /></div>
        <h2 id={title}>确认删除存档？</h2>
        <div id={detail}>
          {target && <div className="welcome-delete-summary">
            <strong>{target.label}</strong>
            <small>{target.slotId === current && '当前存档 · '}{savedAt(target)}</small>
          </div>}
          <p>此存档的进度和记录将永久删除，无法恢复。</p>
        </div>
        {!deleting && target && (!unchanged || blocked || error) && <p role="alert">
          {!unchanged ? '存档已变化，请取消后重新选择。' : blocked ? '请先完成当前操作。' : error}
        </p>}
        <div className="welcome-delete-actions">
          <button type="button" disabled={deleting} onClick={() => dialog.current?.close()}>取消</button>
          <button className="confirm" type="button" disabled={deleting || blocked || !unchanged}
            onClick={() => void confirmDelete()}>{deleting ? '正在删除…' : '确认删除'}</button>
        </div>
      </dialog>
    </div>
  );
}
