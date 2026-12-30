import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppToolCall, ChatSlotSummary } from '../app-model';

interface DeleteProps {
  disabled: boolean;
  callTool: AppToolCall;
  setStatusMsg: (text: string) => void;
}

export function DeleteSlotButton({ slot, disabled, callTool, setStatusMsg }: DeleteProps & { slot: ChatSlotSummary }) {
  const clear = slot.slotId === 'default';
  return (
    <DeleteHistoryButton key={slot.revision ?? slot.storyKey}
      label={clear ? '清空记录' : '删档'} disabled={disabled}
      detail={`将${clear ? '清空' : '删除'}「${slot.label}」及其候选回复、分析记录、表格和聊天变量。角色卡和其他存档会保留。`}
      onConfirm={async () => {
        const ok = await callTool('story_app_delete_chat_slot', {
          slotId: slot.slotId, expectedStoryKey: slot.storyKey, expectedRevision: slot.revision,
        });
        if (ok) setStatusMsg(clear ? '已清空主存档' : '已删除存档');
      }}
    />
  );
}

export function DeleteHistoryButton({ label, detail, disabled, onConfirm }: {
  label: string; detail: string; disabled: boolean; onConfirm: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);
  return (
    <>
      <button type="button" className="btn btn-xs btn-danger" disabled={disabled || busy}
        onClick={() => setOpen(true)}>{label}</button>
      {open && createPortal(
        <dialog ref={dialog} className="card-box helper-notice" aria-label={`确认${label}`} onClose={() => setOpen(false)}>
          <strong>确认{label}？</strong>
          <p>{detail} 此操作无法撤销。</p>
          <div className="row">
            <button className="btn" onClick={() => dialog.current?.close()}>取消</button>
            <button className="btn btn-danger" disabled={disabled || busy} onClick={async () => {
              setBusy(true);
              setOpen(false);
              try { await onConfirm(); } finally { setBusy(false); }
            }}>确认{label}</button>
          </div>
        </dialog>, document.querySelector('.app-shell') ?? document.body,
      )}
    </>
  );
}
