import React, { useLayoutEffect, useRef, useState } from 'react';
import type { FloorView } from './floor-view';
import type { TurnListProps } from './TurnList';
import { fieldNames } from '../../core/floor-fields';
import type { FieldDraft } from './useReaderEdits';

interface EditorProps {
  title: string;
  label: string;
  text: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void | Promise<void>;
  field?: FieldDraft;
  later?: number;
  player?: {
    ref: React.Ref<HTMLDivElement>;
    confirm: boolean;
    later: number;
    hasDraft: boolean;
    disabled: boolean;
    busy: boolean;
  };
}

// 放在滚动列表外，避免编辑长文时卸载美化组件或改变历史楼层的高度。
function FloorEditor({
  title,
  label,
  text,
  onChange,
  onCancel,
  onSubmit,
  player,
  field,
  later,
}: EditorProps) {
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [saving, setSaving] = useState(false);
  const busy = saving || player?.busy;
  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const range = field?.selection;
    if (!range || text !== field.original) return;
    // The browser normalizes CRLF, the JSON source offsets on disk do not.
    const offset = (n: number) => text.slice(0, n).replace(/\r\n/g, '\n').length;
    const start = offset(range.start);
    const end = offset(range.end);
    if (input.scrollHeight > input.clientHeight) {
      const full = input.value;
      input.value = full.slice(0, start);
      const top = input.scrollHeight;
      input.value = full;
      input.setSelectionRange(start, end);
      input.scrollTop = top > input.clientHeight ? top - input.clientHeight * 0.42 : 0;
    } else input.setSelectionRange(start, end);
  }, []);

  const submit = async () => {
    if (busy || submitting.current || player?.disabled) return;
    if (player) return onSubmit();
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      await onSubmit();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A running reader may serve a newly built UI before it reloads the field schema.
      // Keep the draft and never retry a scoped edit as an unconditional whole-floor write.
      const oldReader =
        field?.kind === 'body' &&
        ((message.includes('invalid_enum_value') && message.includes('"kind"')) ||
          message.includes('Unknown app action: story_app_edit_floor_field'));
      setError(
        oldReader
          ? '当前酒馆窗口版本较旧，正文尚未保存。请先复制草稿，再在 Codex 输入 /pod 打开新版酒馆。'
          : message,
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className={field ? 'floor-editor field-quick-edit' : 'floor-editor'}
      role="region"
      aria-label={title}
      ref={player?.ref}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          onCancel();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          // 修改玩家发言会回滚后续楼层，不能用普通保存快捷键触发。
          if (!player) void submit();
        }
      }}
    >
      <div className="floor-editor-bar">
        <span title={title}>{title}</span>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || player?.disabled}
          aria-keyshortcuts={player ? undefined : 'Control+s Meta+s'}
          onClick={() => void submit()}
        >
          {player ? (player.confirm ? '确认重Roll' : '修改并重Roll') : saving ? '保存中…' : '保存'}
        </button>
        <button type="button" className="btn" disabled={busy} aria-keyshortcuts="Escape" onClick={onCancel}>
          取消
        </button>
      </div>
      {error && (
        <div className="floor-editor-note field-error" role="alert">
          {error}
        </div>
      )}
      {field && (
        <div className="floor-editor-note field-hint">
          {field.path && <strong>{field.path} · </strong>}
          {field.kind === 'status'
            ? later
              ? '仅更新本楼原文和状态快照，后续楼层保持原样。'
              : '保存将同步本楼状态和当前状态栏。'
            : field.kind === 'scene'
              ? '此处是场景开始时的记录。结束时间在「状态变更」中修改。'
              : field.kind === 'body'
                ? '只修改正文。场景、状态和摘要保持原样，角色对白的标签请保留。'
                : field.kind === 'memory'
                  ? '保存后将使用新摘要作为本楼记忆。'
                  : '只修改本楼已存的原文。'}
        </div>
      )}
      {player && (
        <div className="floor-editor-note" role={player.confirm ? 'alert' : 'status'}>
          {player.hasDraft
            ? '请先保存或清空底部草稿。'
            : player.confirm
              ? `将撤回本楼和后续 ${player.later} 楼，确认后立即重新生成。`
              : '重Roll 会撤回原回复，使用当前玩家身份发送。'}
        </div>
      )}
      <textarea
        className="textarea"
        ref={textarea}
        aria-label={label}
        defaultValue={text}
        spellCheck={field ? false : undefined}
        readOnly={busy}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </div>
  );
}

export function renderFloorEditor(view: FloorView, turns: TurnListProps, greeting: number | null) {
  const { edits, activeCard, callTool, setStatusMsg, onEdited } = view;
  const { textDraft, editingTurnId, playerEdit, setPlayerEdit } = edits;
  const update = (value: string) => {
    textDraft.current = value;
  };
  if (edits.editingOpening && greeting !== null && activeCard) {
    return (
      <FloorEditor
        key="opening"
        title={'#0 · 开场白 · ' + activeCard.name}
        label="开场白正文"
        text={textDraft.current}
        onChange={update}
        onCancel={() => edits.setEditingOpening(false)}
        onSubmit={async () => {
          if (await callTool('story_app_edit_greeting', { index: greeting, content: textDraft.current })) {
            edits.setEditingOpening(false);
            setStatusMsg('已保存开场白修改');
            onEdited(0);
          }
        }}
      />
    );
  }
  if (!editingTurnId) return null;
  const position = turns.entries.findIndex(({ turn }) => turn.turnId === editingTurnId);
  const field = edits.fieldEdit;
  if (field) {
    const name = fieldNames[field.kind];
    const index = field.expected.index;
    const cancel = () => edits.setFieldEdit(null);
    const dataChanged =
      view.data.config.activeCardId !== field.expected.cardId ||
      (view.data.activeChatSlot || 'default') !== field.expected.chatSlot ||
      !!view.data.pendingSwipe;
    return (
      <FloorEditor
        key={field.turnId + ':' + field.kind + ':' + field.ordinal}
        field={field}
        later={turns.entries.length - position - 1}
        title={'#' + index + ' · ' + (field.kind === 'body' ? '正文快改' : name + '原文')}
        label={name + '原文'}
        text={textDraft.current}
        onChange={update}
        onCancel={cancel}
        onSubmit={async () => {
          if (position < 0 || turns.controls.waiting || dataChanged) {
            throw new Error('此楼已变化或正在生成。已保留草稿，请核对存档后再保存。');
          }
          const { kind, ordinal, turnId, expected, original } = field;
          const raw = textDraft.current;
          if (raw === original || raw === original.replace(/\r\n/g, '\n')) {
            cancel();
            return;
          }
          const receipt = await callTool(
            'story_app_edit_floor_field',
            { turnId, kind, ordinal, original, expected, raw },
            { throwOnError: true },
          );
          if (!receipt?.saved || receipt.editedFloor?.turnId !== turnId)
            throw new Error('没有收到本层保存回执。已保留草稿，请核对保存结果。');
          cancel();
          setStatusMsg('已保存第 #' + index + ' 楼的' + name);
          const row = turns.storedChat.findIndex((item) => !item.is_user && item.tavernTurnIndex === index);
          if (row >= 0) onEdited(row);
        }}
      />
    );
  }
  if (position < 0) return null;
  const { turn, includeUserFull } = turns.entries[position];
  if (playerEdit && includeUserFull) {
    const later = turns.entries.length - position - 1;
    return (
      <FloorEditor
        key={'user:' + turn.turnId}
        title={`#${turn.index} · 我的发言`}
        label="我的发言"
        text={playerEdit.text}
        onChange={(text) => setPlayerEdit({ ...playerEdit, text, confirm: false })}
        onCancel={() => setPlayerEdit(null)}
        onSubmit={() => turns.submitPlayerEdit(turn, later)}
        player={{
          ref: edits.playerEditor,
          confirm: playerEdit.confirm,
          later,
          hasDraft: turns.hasDraft,
          busy: turns.controls.rollingBack,
          disabled: turns.controls.blockPlayerSubmit || !playerEdit.text.trim() || turns.hasDraft,
        }}
      />
    );
  }
  if (playerEdit || turn.userOnly) return null;
  return (
    <FloorEditor
      key={'reply:' + turn.turnId}
      title={`#${turn.index} · ${view.quickEdit ? '整楼原文' : (activeCard?.name ?? '角色')}`}
      label={view.quickEdit ? '整楼原文' : '本层正文'}
      text={textDraft.current}
      onChange={update}
      onCancel={() => edits.setEditingTurnId(null)}
      onSubmit={async () => {
        if (await callTool('story_app_edit_turn', { turnId: turn.turnId, narrative: textDraft.current })) {
          edits.setEditingTurnId(null);
          setStatusMsg(`已保存第 #${turn.index} 楼修改`);
          // 一楼可同时有玩家与正文两行，助手按原消息行编号接收编辑事件。
          const index = turns.storedChat.findIndex(
            (row) => !row.is_user && row.tavernTurnIndex === turn.index,
          );
          onEdited(index >= 0 ? index : Math.max(0, turns.storedChat.length - 1));
        }
      }}
    />
  );
}
