import { useLayoutEffect, useMemo, type RefObject } from 'react';
import { callAppTool } from './app-rpc';
import type { AppClient, BootstrapData } from './app-model';
import type { useScopedVariables } from './useScopedVariables';
import type { ChatRowView } from './chat-rows';
import { createMessageFields } from './compat/message-fields';
import { stableStringify } from './stable-json';

type Fields = Record<string, unknown>;
type Variables = ReturnType<typeof useScopedVariables>;

// 元数据是扩展可直接修改的工作副本。variables 仍归原有聊天变量通道，不能把扩展字段混入提示词。
export function useChatMetadata(
  app: RefObject<AppClient | null>, data: BootstrapData | null, vars: Variables, view: ChatRowView, chatReset: number,
) {
  const cardId = data?.config.activeCardId ?? '';
  const chatSlot = data?.activeChatSlot ?? 'default';
  const state = useMemo(() => ({
    active: false,
    messages: createMessageFields(data?.messageFields),
    timer: undefined as number | undefined,
    previous: data?.chatMetadata ?? {},
    draft: structuredClone(data?.chatMetadata ?? {}) as Fields,
    source: undefined as Fields | undefined,
    revision: 0,
    tail: Promise.resolve(),
  }), [cardId, chatSlot, data?.panelPreview, chatReset]);
  useLayoutEffect(() => state.messages.bind(view), [state, view]);
  // A → B → A 仍是两次打开。旧上下文持有旧的工作副本，不能因档名相同而恢复写权限。
  useLayoutEffect(() => {
    state.active = true;
    return () => {
      state.active = false;
      window.clearTimeout(state.timer);
    };
  }, [state]);

  function read() {
    const current = vars.scopedVarsRef.current.chat;
    if (current !== state.source || !('variables' in state.draft)) {
      state.revision++;
      state.source = current;
      state.draft.variables = structuredClone(current ?? {});
    }
    return state.draft;
  }

  function save(fieldsOnly = false) {
    const { variables, ...metadata } = JSON.parse(JSON.stringify(read()));
    const messages = state.messages.snapshot();
    const revision = state.revision;
    const persist = async () => {
      if (!variables || typeof variables !== 'object' || Array.isArray(variables)) throw Error('聊天变量格式错误');
      const previous = state.source ?? {};
      const changed = !fieldsOnly && stableStringify(previous) !== stableStringify(variables);
      const batch = messages();
      if (!changed && !batch.changes.length && (fieldsOnly || stableStringify(metadata) === stableStringify(state.previous))) return;
      if (state.active && state.revision === revision) await vars.flushChatVariables(cardId, chatSlot, state.source);
      if (!state.active || !app.current || !cardId || state.revision !== revision || vars.readChatVariables(cardId, chatSlot) !== state.source) {
        throw Error('存档或聊天变量已变化，请重试');
      }
      const res = await callAppTool(app.current, 'story_app_set_chat_variables', {
        ...(batch.changes.length ? { messages: batch.changes } : {}),
        cardId, chatSlot, previous, variables: fieldsOnly ? previous : variables,
        ...(!fieldsOnly && { metadata: { previous: state.previous, value: metadata } }),
      });
      if (res.isError || res.structuredContent?.saved !== true) throw Error('聊天元数据未保存');
      batch.accept();
      if (!fieldsOnly) state.previous = metadata;
      if (changed) {
        vars.acceptChatVariables({ cardId, chatSlot, variables: previous }, variables);
        if (state.revision === revision) state.source = variables;
      }
    };
    const work = state.tail.then(persist);
    state.tail = work.catch(() => {});
    return work;
  }
  function saveDebounced() {
    if (!state.active) return;
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => {
      state.timer = undefined;
      void save().catch(error => console.warn('聊天元数据未保存', error));
    }, 450);
  }
  function flushBeforeSwitch() {
    const requested = state.timer !== undefined;
    window.clearTimeout(state.timer);
    state.timer = undefined;
    return save(!requested);
  }
  return { read, save, saveDebounced, flushBeforeSwitch, isCurrent: () => state.active };
}
