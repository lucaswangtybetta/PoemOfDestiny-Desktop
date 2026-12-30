import { callAppTool, type AppRpcClient } from '../app-rpc';
import type { BootstrapData } from '../app-model';
import type { ChatRow, ChatRowView } from '../chat-rows';

export type EditScope = { cardId: string; chatSlot: string; revision: string };

// ST 的 saveChat 可以提交对 chat[i].mes 的原地编辑。和 REST 一样，仅允许单条已提交消息，
// 用原存档、修订号、turnId 和旧正文做比较，不能把重排后的行按位置写回。
export async function saveContextEdit(
  app: AppRpcClient | null, data: BootstrapData, view: ChatRowView, buffer: ChatRow[],
  locked: boolean, accept: (scope: EditScope, next: BootstrapData) => void,
) {
  const turns = new Map(data.storyTurns.map(t => [t.turnId, t]));
  let edit;
  for (const [i, target] of view.targets.entries()) {
    if (!target || target.kind === 'greeting') continue;
    const turn = turns.get(target.turnId);
    if (!turn || turn.index !== target.index) throw Error('聊天记录已变化，请刷新后重试');
    const previous = target.kind === 'user' ? turn.userMessage : turn.narrative;
    const row = view.rows[i];
    if (row.mes === previous) continue;
    if (edit || typeof row.mes !== 'string' || typeof previous !== 'string' || !row.mes.trim() ||
        row.is_user !== (target.kind === 'user') || row.is_system || (row.swipe_id ?? 0) !== 0) {
      throw Error('一次只能编辑一条已提交的聊天消息');
    }
    edit = { target, previous, text: row.mes };
  }
  // 替换整行或移除一行时，原对象的 mes 并没有变化，不能据此报告保存成功。
  // 生成期间宿主会临时加入输入行，仍允许只保存附加数据。
  if (!edit && locked) return;
  if (buffer.length !== view.rows.length || view.rows.some((row, i) => buffer[i] !== row)) {
    throw Error('聊天顺序已变化，无法保存正文');
  }
  if (!edit) return;
  const cardId = data.config.activeCardId;
  if (!app || !cardId || !data.storyRevision || locked || data.pendingSwipe) {
    throw Error('存档或聊天顺序已变化，无法保存正文');
  }
  const scope = { cardId, chatSlot: data.activeChatSlot || 'default', revision: data.storyRevision };
  const { target, previous, text } = edit;
  const result = await callAppTool(app, 'story_app_edit_turn', {
    turnId: target.turnId,
    [target.kind === 'user' ? 'userMessage' : 'narrative']: text,
    expected: { ...scope, index: target.index, previous },
  });
  const receipt = result.structuredContent;
  if (result.isError || receipt?.saved !== true || !receipt.config || !Array.isArray(receipt.storyTurns)) {
    throw Error(receipt?.unsupported ? '消息包含无法安全改写的内容' : '消息未保存，请刷新后重试');
  }
  accept(scope, receipt as unknown as BootstrapData);
}
