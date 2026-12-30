import { useRef, useState } from 'react';
import type { FieldChange } from '../../core/floor-fields';
import type { TextSpan } from '../../core/text-ranges';

export type FieldDraft = Omit<FieldChange, 'raw'> & {
  turnId: string;
  expected: { cardId: string; chatSlot: string; index: number; revision: string };
  selection?: TextSpan;
  path?: string;
};

// 挂在 AppView 上。切换到其他标签可以卸载楼层和输入框，但不能丢失编辑草稿。
// 卡片、存档或可见楼层范围变化时，AppView 按原有条件关闭对应编辑器。
export function useReaderEdits() {
  const [editingNarrativeId, setNarrative] = useState<string | null>(null);
  const [fieldEdit, setFieldEdit] = useState<FieldDraft | null>(null);
  function setEditingTurnId(id: string | null) {
    setFieldEdit(null);
    setNarrative(id);
  }
  const [playerEdit, setPlayerEdit] = useState<{
    turnId: string;
    original: string;
    text: string;
    lastTurnId: string;
    confirm: boolean;
  } | null>(null);
  const editingTurnId = playerEdit?.turnId ?? fieldEdit?.turnId ?? editingNarrativeId;
  const playerEditor = useRef<HTMLDivElement>(null);
  // 长正文输入时保留跨标签草稿，不必每次按键都重新渲染所有楼层。
  const textDraft = useRef('');
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const [editingOpening, setEditingOpening] = useState<boolean>(false);
  const [showSavedOpening, setShowSavedOpening] = useState(false);
  const [jumpingGreeting, setJumpingGreeting] = useState<boolean>(false);
  const [jumpGreetingInput, setJumpGreetingInput] = useState<string>('');
  return {
    playerEdit,
    setPlayerEdit,
    playerEditor,
    editingTurnId,
    editingNarrativeId,
    setEditingTurnId,
    editingOpening,
    setEditingOpening,
    textDraft,
    editTrigger,
    fieldEdit,
    setFieldEdit,
    showSavedOpening,
    setShowSavedOpening,
    jumpingGreeting,
    setJumpingGreeting,
    jumpGreetingInput,
    setJumpGreetingInput,
  };
}

export type ReaderEdits = ReturnType<typeof useReaderEdits>;
