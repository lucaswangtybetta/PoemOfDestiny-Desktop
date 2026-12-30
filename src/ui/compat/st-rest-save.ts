import { callAppTool, type AppRpcClient } from '../app-rpc';
import type { BootstrapData } from '../app-model';
import type { ChatRowTarget } from '../chat-rows';
import { stableStringify } from '../stable-json';

type Fields = Record<string, unknown>;
export interface StChatState {
  cardId: string;
  chatSlot: string;
  revision: string;
  targets: Array<ChatRowTarget | null>;
  variables: Fields;
}

export interface StSaveDeps {
  getApp: () => AppRpcClient | null;
  getActiveCard: () => { id: string; name: string; avatar?: string } | null;
  getChatBuffer: () => Fields[];
  getChatState?: () => StChatState | null;
  acceptChatEdit?: (scope: StChatState, next: BootstrapData) => void;
  acceptChatVariables?: (scope: StChatState, variables: Fields) => void;
  getExtensionSettings?: () => Fields;
  saveExtensionSettings?: (patch: Fields) => Promise<void>;
}

const record = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: Fields, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const failed = (status: number, error: string) => Response.json({ ok: false, error }, { status });
const stale = () => failed(409, '存档或聊天内容已变化，请重新读取 /api/chats/get');
const ok = () => Response.json({ result: 'ok' });

function unsafeKeys(value: unknown): boolean {
  return !!value && typeof value === 'object' && Object.entries(value).some(([key, child]) =>
    key === '__proto__' || key === 'prototype' || key === 'constructor' || unsafeKeys(child));
}

export async function saveStSettings(deps: StSaveDeps, body: Fields) {
  const patch = body.extension_settings;
  if (!record(patch) || !Object.keys(patch).length || unsafeKeys(patch)) return failed(400, '需要有效的 extension_settings');
  if (!only(body, ['extension_settings'])) return failed(422, '仅支持保存扩展设置');
  if (('regex' in patch && !Array.isArray(patch.regex)) ||
      ('prompt_template' in patch && !record(patch.prompt_template))) return failed(422, '扩展设置格式不正确');
  if (!deps.saveExtensionSettings) return failed(503, '扩展设置不可写');
  try {
    await deps.saveExtensionSettings(patch);
    return ok();
  } catch (err) {
    return failed(500, err instanceof Error ? err.message : '扩展设置未保存');
  }
}

// 仅保留当前可写视图。请求体必须带回读取时的标记，不能用旧数组下标猜测当前候选。
// 聊天变量独立于 JSONL 修订号，单独保存读取时的值用于宿主比较。
export function createStChatRoutes(deps: StSaveDeps) {
  let snapshot: { token: string; scope: StChatState; rowsJson: string; header: Fields } | undefined;

  function matchesTarget(body: Fields, scope: StChatState) {
    const card = deps.getActiveCard();
    return card?.id === scope.cardId &&
      (body.file_name === undefined || body.file_name === scope.chatSlot || body.file_name === scope.chatSlot + '.jsonl') &&
      (body.ch_name === undefined || body.ch_name === card.name) &&
      (body.avatar_url === undefined || body.avatar_url === (card.avatar || card.name + '.png'));
  }

  function get(body: Fields) {
    const card = deps.getActiveCard();
    const scope = deps.getChatState?.();
    const buffer = deps.getChatBuffer();
    const header = {
      user_name: 'User', character_name: card?.name ?? 'Character', create_date: new Date().toISOString(),
    };
    if (!scope || !scope.revision || scope.targets.length !== buffer.length) {
      snapshot = undefined;
      return Response.json([{ ...header, chat_metadata: {} }, ...buffer]);
    }
    if (!matchesTarget(body, scope)) return stale();
    // 按线上 JSON 留底，避免行上插件附加的函数导致 structuredClone 失败。
    // 多个插件读取相同视图时共用一个标记，后一次读取不能让前一个插件的编辑失效。
    const rows = buffer.map((row, i) => ({ ...row, tavernRowId: i }));
    const rowsJson = JSON.stringify(rows);
    if (!snapshot || snapshot.rowsJson !== rowsJson || stableStringify(snapshot.scope) !== stableStringify(scope)) {
      const token = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
      snapshot = { token, scope: JSON.parse(JSON.stringify(scope)), rowsJson, header };
    }
    const first = { ...snapshot.header, chat_metadata: { variables: scope.variables, tavernSnapshot: snapshot.token } };
    return Response.json([first, ...rows]);
  }

  async function save(body: Fields) {
    const chat = body.chat;
    if (!Array.isArray(chat) || !record(chat[0]) || !record(chat[0].chat_metadata) || unsafeKeys(body)) {
      return failed(400, '需要带聊天头的 chat 数组');
    }
    if (!only(body, ['chat', 'file_name', 'ch_name', 'avatar_url', 'force', 'new_chat']) ||
        (body.new_chat ?? false) !== false || (body.force ?? false) !== false) {
      return failed(422, '不支持新建、强制覆盖或额外字段');
    }
    const base = snapshot;
    const current = deps.getChatState?.();
    const { chat_metadata: metadata, ...header } = chat[0];
    if (!base || !current || metadata.tavernSnapshot !== base.token || !matchesTarget(body, current) ||
        stableStringify(base.scope) !== stableStringify(current)) return stale();
    const rows: Fields[] = JSON.parse(base.rowsJson);
    if (chat.length !== rows.length + 1 || !only(metadata, ['variables', 'tavernSnapshot']) ||
        !record(metadata.variables) || !only(header, Object.keys(base.header)) ||
        Object.entries(header).some(([key, value]) => value !== base.header[key] &&
          !(value === 'unused' && (key === 'character_name' || key === 'user_name')))) {
      return failed(422, '不支持结构变化或额外聊天元数据');
    }

    // 先完整校验再发一次动作。跨多个写入点的请求无法原子提交，不能保存前半段后才报错。
    const variables = metadata.variables;
    const changedVars = stableStringify(variables) !== stableStringify(base.scope.variables);
    let edit: Fields | undefined;
    const { cardId, chatSlot, revision } = current;
    for (const [i, old] of rows.entries()) {
      const row = chat[i + 1];
      if (!record(row) || typeof row.mes !== 'string' || typeof old.mes !== 'string' ||
          (row.message !== old.message && row.message !== row.mes) ||
          stableStringify({ ...row, mes: old.mes, message: old.message }) !== stableStringify(old)) {
        return failed(422, '仅支持原位置的消息正文编辑');
      }
      if (row.mes === old.mes) continue;
      const target = current.targets[i];
      if (edit || changedVars || !target || target.kind === 'greeting') {
        return failed(422, '一次只能编辑一条已提交消息或聊天变量');
      }
      edit = {
        turnId: target.turnId,
        [target.kind === 'user' ? 'userMessage' : 'narrative']: row.mes,
        expected: { cardId, chatSlot, revision, index: target.index, previous: old.mes },
      };
    }
    const app = deps.getApp();
    if (!app) return failed(503, '侧栏未连接');
    if (!edit && !changedVars) return failed(422, '缺少可保存的修改');
    try {
      const result = edit
        ? await callAppTool(app, 'story_app_edit_turn', edit)
        : await callAppTool(app, 'story_app_set_chat_variables', {
            cardId, chatSlot, revision, previous: base.scope.variables, variables,
          });
      const receipt = result.structuredContent;
      if (result.isError || !receipt) return failed(500, '聊天未保存，请重新读取后重试');
      if (receipt.unsupported) return failed(422, '此消息包含无法安全改写的内容');
      if (receipt.saved !== true) return stale();
      if (snapshot === base) snapshot = undefined;
      if (edit) deps.acceptChatEdit?.(base.scope, receipt as unknown as BootstrapData);
      else deps.acceptChatVariables?.(base.scope, variables);
      return ok();
    } catch {
      return failed(500, '未收到聊天保存确认');
    }
  }

  return { get, save };
}
