interface ReaderActivity {
  canMessage: boolean;
  rollingBack: boolean;
  updateFlowLocked: boolean;
  waiting: boolean;
  editingPlayer: boolean;
  editingTurn: boolean;
  editingField?: boolean;
  editingOpening: boolean;
  jumpingGreeting: boolean;
  pendingSwipe: boolean;
}

// 这里只决定渲染时哪些操作可用。事件到达时仍需读取 sendingRef、swiping 等实时值。
// 等待回复时允许起草下一条消息，保留至此和编辑正文也有独立的禁用条件。
export function readerControls(activity: ReaderActivity) {
  const {
    canMessage, rollingBack, updateFlowLocked, waiting, editingPlayer, editingTurn,
    editingOpening, jumpingGreeting, pendingSwipe,
  } = activity;
  const busy = rollingBack || updateFlowLocked;
  const blockHistory = busy || editingPlayer;
  const blockSlots = blockHistory || waiting || !!activity.editingField;
  const blockSend = !canMessage || blockSlots;
  return {
    canMessage, rollingBack, waiting,
    blockHistory, blockSlots, blockSend,
    blockDraft: !canMessage || busy,
    blockEnter: editingPlayer || rollingBack || !!activity.editingField,
    blockPlayerEdit: busy || waiting || editingTurn || editingOpening || pendingSwipe,
    blockPlayerSubmit: !canMessage || busy || waiting || pendingSwipe,
    showRestore: pendingSwipe && !blockSend,
    allowArrows: canMessage && !busy && !waiting && !editingOpening && !editingTurn && !jumpingGreeting,
  };
}

export type ReaderControls = ReturnType<typeof readerControls>;
