import { useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { ChatRowView } from '../chat-rows';

export type MessageBlock = { text?: string; revision: number };

// updateMessageBlock 只刷新阅读器，存档仍由 saveChat 负责。按行重建正文节点，
// 即便正则产生了相同的空占位 HTML，扩展也能在函数返回时挂载新控件。
export function useMessageBlocks(view: ChatRowView, scope: string, enabled: boolean, allowRefresh = enabled) {
  const blocks = useMemo(() => new Map<number, MessageBlock>(), [view]);
  const latest = useRef({ view, scope, blocks, enabled, allowRefresh });
  useLayoutEffect(() => { latest.current = { view, scope, blocks, enabled, allowRefresh }; });
  const [, redraw] = useReducer((v: number) => v + 1, 0);
  function renderRow(id: number, text?: string) {
    const current = latest.current;
    if (current.scope !== scope || !Number.isInteger(id)) return;
    const target = view.targets[id];
    const active = current.view.targets[id];
    if (!target || !active || target.kind !== active.kind) return;
    if (target.kind === 'greeting' ? active.kind !== 'greeting' || target.greetingIndex !== active.greetingIndex
      : active.kind === 'greeting' || target.turnId !== active.turnId) return;
    const revision = (current.blocks.get(id)?.revision ?? 0) + 1;
    flushSync(() => {
      current.blocks.set(id, { text, revision });
      redraw();
    });
  }
  function updateMessageBlock(id: number, message: { mes?: string; extra?: { display_text?: string } },
    { rerenderMessage = true } = {}) {
    const text = message?.extra?.display_text ?? message?.mes;
    if (latest.current.enabled && rerenderMessage && typeof text === 'string') renderRow(id, text);
  }
  async function refreshOneMessage(id: number, element?: Element | ArrayLike<Element>) {
    // The character viewer restores its DOM on teardown. Let that finish before
    // remounting the original row, preserving its display text and field editor.
    await Promise.resolve();
    if (!latest.current.allowRefresh || !Number.isInteger(id)) return;
    const row = document.querySelector('#chat > .mes[mesid="' + id + '"]');
    const requested = element && ('length' in element ? element[0] : element);
    if (!row || (element && row !== requested)) return;
    renderRow(id, latest.current.blocks.get(id)?.text);
  }
  return { blocks, updateMessageBlock, refreshOneMessage };
}
