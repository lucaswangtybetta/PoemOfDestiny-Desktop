import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { StoryLogStore } from '../src/core/story-log.js';
import { TavernStorage } from '../src/core/storage.js';
import { resolveTableDatabaseConfig } from '../src/core/types.js';
import { captureTableFloorSnapshot } from '../src/core/table-db-engine.js';
import { loadOrCreateStoryTableDb } from '../src/agy/table-db-runner.js';
import { createExtensionSettingsWriter } from '../src/ui/compat/extension-settings-writer.js';
import { saveContextEdit } from '../src/ui/compat/context-chat-edit.js';
import { createStApiFetch } from '../src/ui/st-api-proxy.js';
import { buildChatRows } from '../src/ui/chat-rows.js';
import { callAppTool, type AppRpcClient } from '../src/ui/app-rpc.js';
import type { BootstrapData } from '../src/ui/app-model.js';

describe('ST REST writes through the real app gateway', () => {
  const tmp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tmp, 'tavern-rest-save-'));
  const client = new Client({ name: 'rest-save', version: '1' });
  let plugin: typeof import('../src/agy/mcp-server.js');
  const app: AppRpcClient = { callServerTool: args => client.callTool(args) as any };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await callAppTool(app, name, args);
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    return result.structuredContent as unknown as BootstrapData;
  };
  let data: BootstrapData;
  let cardId: string;
  let log: StoryLogStore;
  const settings: Record<string, unknown> = { other: { keep: 1 } };
  const write = createExtensionSettingsWriter(settings);
  const saveSettings = vi.fn((patch: Record<string, unknown>) => write(app, patch));
  const view = () => buildChatRows({
    opening: 'Hello', characterName: 'Pilot', userName: 'User', activeGreetingIndex: 0,
    greetings: ['Hello'], turns: data.storyTurns, savedSnapshots: new Map(), recentSnapshots: new Map(),
  });
  const api = createStApiFetch(fetch, {
    getApp: () => app, readWorldInfo: async () => null, saveWorldInfo: async () => {},
    getActiveCard: () => ({ id: cardId, name: 'Pilot' }), getChatSlots: () => [],
    getChatBuffer: () => view().rows,
    getExtensionSettings: () => settings, saveExtensionSettings: saveSettings,
    getChatState: () => ({
      cardId, chatSlot: data.activeChatSlot!, revision: data.storyRevision!,
      targets: view().targets, variables: data.chatVariables ?? {},
    }),
    acceptChatEdit: (_scope, next) => { data = next; },
    acceptChatVariables: (_scope, variables) => { data = { ...data, chatVariables: variables }; },
  }, 'https://local.test/');
  const post = (route: string, body: unknown = {}) => api('/api/' + route, { method: 'POST', body: JSON.stringify(body) });
  const get = async () => (await post('chats/get')).json();
  const save = (chat: unknown[], extra = {}) => post('chats/save', {
    chat, ch_name: 'Pilot', file_name: 'default.jsonl', avatar_url: 'Pilot.png', ...extra,
  });

  beforeAll(async () => {
    vi.stubEnv('TAVERN_DATA_DIR', dir);
    plugin = await import('../src/agy/mcp-server.js');
    const [host, transport] = InMemoryTransport.createLinkedPair();
    await Promise.all([plugin.server.connect(host), client.connect(transport)]);
    data = await call('story_app_import_card', {
      filename: 'pilot.json', setActive: true, jsonText: JSON.stringify({ name: 'Pilot', first_mes: 'Hello' }),
    });
    cardId = data.config.activeCardId!;
    log = new StoryLogStore(dir);
    for (let i = 1; i <= 205; i++) {
      log.appendTurn(cardId, { userMessage: 'u' + i, narrative: 'n' + i, statData: { floor: i } });
    }
    data = await call('story_app_bootstrap');
  });
  afterAll(async () => {
    await client.close();
    await plugin?.server.close();
    vi.unstubAllEnvs();
    if (path.dirname(fs.realpathSync(dir)) === tmp) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('stores extension metadata per chat and rejects stale paired changes atomically', async () => {
    const initial = data.chatVariables ?? {};
    const args = { cardId, chatSlot: 'default', previous: initial, variables: initial,
      metadata: { previous: {}, value: { plugin: { note: 'a' } } } };
    await call('story_app_set_chat_variables', args);
    const stale = await callAppTool(app, 'story_app_set_chat_variables', {
      ...args, variables: { changed: true }, metadata: { previous: {}, value: { plugin: 'b' } },
    });
    expect(stale.isError).toBe(true);
    const next = await call('story_app_bootstrap');
    expect(next.chatMetadata).toEqual(args.metadata.value);
    expect(next.chatVariables).toEqual(initial);
    try {
      const other = await call('story_app_new_chat_slot');
      expect(other.chatMetadata).toBeUndefined();
      expect((await callAppTool(app, 'story_app_set_chat_variables', args)).isError).toBe(true);
    } finally {
      data = await call('story_app_switch_chat_slot', { slotId: 'default' });
    }
    expect(data.chatMetadata).toEqual(args.metadata.value);
  });

  it('saves extension fields by stable row and rolls back the entire batch on a stale write', async () => {
    const rowKey = JSON.stringify(['assistant', data.storyTurns.at(-1)!.turnId]);
    const note = { extra: { note: 'one' }, custom: { values: [1, 2] } };
    const args = { cardId, chatSlot: 'default', previous: {}, variables: {},
      messages: [{ key: rowKey, previous: null, value: note }] };
    await call('story_app_set_chat_variables', args);
    const conflict = await callAppTool(app, 'story_app_set_chat_variables', {
      ...args, variables: { stale: true }, messages: [
        { key: JSON.stringify(['greeting', 0]), previous: null, value: { custom: true } },
        { key: rowKey, previous: null, value: { extra: { note: 'late' } } },
      ],
    });
    expect(conflict.isError).toBe(true);
    const next = await call('story_app_bootstrap');
    expect(next.messageFields).toEqual({ [rowKey]: note });
    expect(next.chatVariables).toEqual({});
    await call('story_app_set_chat_variables', { ...args, messages: [{ key: rowKey, previous: note, value: null }] });
    expect((await call('story_app_bootstrap')).messageFields).toEqual({});
  });

  it('waits for a real settings write and reads a request-only marker back', async () => {
    const patch = { probe: { enabled: true } };
    expect((await post('settings/save', { extension_settings: patch })).ok).toBe(true);
    expect(saveSettings).toHaveBeenCalledWith(patch);
    expect(new TavernStorage(dir).getExtensionSettings()).toMatchObject(patch);
    const response = await (await post('settings/get')).json();
    expect(JSON.parse(response.settings).extension_settings).toEqual({ ...patch, other: { keep: 1 } });
  });

  it('edits only one committed row behind a truncated bootstrap, preserving all older turns', async () => {
    const before = log.readTurns(cardId);
    expect(data.storyTurns).toHaveLength(200);
    const chat = await get();
    chat.at(-1).mes = 'only in REST body';
    expect((await save(chat)).ok).toBe(true);
    const after = new StoryLogStore(dir).readTurns(cardId);
    expect(after.at(-1)).toEqual({ ...before.at(-1), narrative: 'only in REST body' });
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
    expect((await get()).at(-1).mes).toBe('only in REST body');
  });

  it('rejects a replaced or removed row even when the original row objects are untouched', async () => {
    const current = view();
    const accept = vi.fn();
    const replaced = [...current.rows];
    replaced[replaced.length - 1] = { ...replaced.at(-1)!, mes: 'replacement' };
    await expect(saveContextEdit(app, data, current, replaced, false, accept)).rejects.toThrow();
    await expect(saveContextEdit(app, data, current, current.rows.slice(0, -1), false, accept)).rejects.toThrow();
    expect(accept).not.toHaveBeenCalled();
  });

  it('saves one in-place context edit, rejecting reorders, concurrent edits and stale revisions', async () => {
    const current = view();
    const before = data;
    const latest = current.rows.at(-1)!;
    latest.mes = 'edited through context';
    const accept = vi.fn((_scope: unknown, next: BootstrapData) => { data = next; });
    const save = (buffer = current.rows) => saveContextEdit(app, before, current, buffer, false, accept);
    await expect(save([...current.rows].reverse())).rejects.toThrow();
    const another = current.rows.at(-2)!;
    another.mes = 'second edit';
    await expect(save()).rejects.toThrow();
    another.mes = another.message;
    expect(accept).not.toHaveBeenCalled();
    await save();
    expect(log.readTurns(cardId).at(-1)?.narrative).toBe('edited through context');
    latest.mes = 'late';
    await expect(save()).rejects.toThrow();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(log.readTurns(cardId).at(-1)?.narrative).toBe('edited through context');
  });

  it('rejects unsupported fields and incomplete writes with no side effects', async () => {
    const chat = await get();
    chat.at(-1).mes = 'must not stick';
    chat.at(-1).extra = { unsupported: true };
    const revision = log.getFileRevision(cardId);
    expect((await save(chat)).ok).toBe(false);
    expect((await post('settings/save', { extension_settings: { lost: 1 }, other: 1 })).ok).toBe(false);
    expect(log.getFileRevision(cardId)).toEqual(revision);
    expect(settings.lost).toBeUndefined();
  });

  it('serializes large REST patches and direct settings writes, and never publishes failed chunks', async () => {
    const big = '文'.repeat(260_000);
    const blocked = vi.fn<AppRpcClient['callServerTool']>(async () => ({ isError: true, content: [] }));
    await expect(write({ callServerTool: blocked }, { partial: big })).rejects.toThrow();
    // 中文分片超过网关的字节上限时，还会拆成多个并发传输块，失败后不能发出最终保存动作。
    expect(blocked).toHaveBeenCalled();
    expect(blocked.mock.calls.map(([req]) => req.arguments?.action)).not.toContain('story_app_save_extension_settings');
    expect(settings.partial).toBeUndefined();
    const rest = write(app, { big });
    settings.direct = 10;
    await Promise.all([rest, write(app)]);
    expect(new TavernStorage(dir).getExtensionSettings()).toMatchObject({ big, direct: 10, other: { keep: 1 } });
    saveSettings.mockRejectedValueOnce(Error('disk unavailable'));
    expect((await post('settings/save', { extension_settings: { direct: 20 } })).status).toBe(500);
    expect(settings.direct).toBe(10);
  });

  it('checks all row identities, scope and fields before the first write', async () => {
    const chat = await get();
    const revision = log.getFileRevision(cardId);
    for (const target of [{ file_name: 'other' }, { ch_name: 'Other' }, { avatar_url: 'other.png' }, { force: true }]) {
      expect((await save(chat, target)).ok).toBe(false);
    }
    for (const mutate of [
      (rows: any[]) => rows.pop(),
      (rows: any[]) => rows.splice(1, 2, rows[2], rows[1]),
      (rows: any[]) => { rows[1].mes = 'opening'; },
      (rows: any[]) => { rows.at(-1).variables = [{ stat_data: { changed: 1 } }]; },
      (rows: any[]) => { rows[0].chat_metadata.variables.test = 1; rows[2].mes = 'two'; },
      (rows: any[]) => { rows[2].mes = 'one'; rows[4].mes = 'two'; },
      (rows: any[]) => { rows.at(-1).mes = 'new<memory_summary>hidden</memory_summary>'; },
    ]) {
      const copy = structuredClone(chat);
      mutate(copy);
      expect((await save(copy)).ok).toBe(false);
    }
    expect(log.getFileRevision(cardId)).toEqual(revision);
    expect((await call('story_app_bootstrap')).chatVariables).toEqual({});
  });

  it('preserves newer direct changes during queued REST writes and applies successive patches in order', async () => {
    const state = { plugin: { value: 1 } };
    const persist = createExtensionSettingsWriter(state);
    const first = persist(app, { plugin: { value: 2 } });
    const queued = persist(app, { plugin: { value: 3 } });
    state.plugin.value = 4;
    await Promise.all([first, queued, persist(app)]);
    expect(state.plugin.value).toBe(4);
    expect(new TavernStorage(dir).getExtensionSettings().plugin).toEqual({ value: 4 });
    await Promise.all([persist(app, { plugin: { value: 5 } }), persist(app, { plugin: { value: 6 } })]);
    expect(state.plugin.value).toBe(6);
  });

  it('rejects a delayed edit after another window changes the revision or switches slots', async () => {
    const old = await get();
    old.at(-1).mes = 'delayed';
    log.editTurn(cardId, data.storyTurns.at(-1)!.turnId, 'other window');
    expect((await save(old)).status).toBe(409);
    data = await call('story_app_bootstrap');
    const chat = await get();
    chat.at(-1).mes = 'wrong slot';
    const revision = log.getFileRevision(cardId);
    const other = await call('story_app_new_chat_slot');
    try {
      expect((await save(chat)).status).toBe(409);
      expect(log.getFileRevision(cardId)).toEqual(revision);
      expect((await call('story_app_bootstrap')).storyTurns).toEqual([]);
    } finally {
      data = await call('story_app_switch_chat_slot', { slotId: 'default' });
    }
    expect(other.activeChatSlot).not.toBe('default');
    expect(data.storyTurns.at(-1)?.narrative).toBe('other window');
  });

  it('keeps chat variables separate from candidate text, MVU data and table locks across A → B → A', async () => {
    const storage = new TavernStorage(dir);
    storage.saveConfig({ tableDatabase: resolveTableDatabaseConfig({ enabled: true }) });
    const read = () => loadOrCreateStoryTableDb(storage, cardId, cardId);
    const tables = read();
    const uid = tables.sheetOrder[0];
    tables.sheets[uid].content.push(['1', 'A', 'A', 'A']);
    tables.lastProcessedOrdinalBySheet[uid] = 206;
    captureTableFloorSnapshot(tables, 206);
    tables.lockedRowsBySheet[uid] = ['1'];
    storage.saveStoryTableDatabase(cardId, tables);
    const metadata = await get();
    metadata[0].chat_metadata.variables = { marker: 'slot' };
    expect((await save(metadata)).ok).toBe(true);
    expect((await call('story_app_bootstrap')).chatVariables).toEqual({ marker: 'slot' });
    const chat = await get();
    chat.at(-1).mes = 'edited A';
    // 另一插件读取同一视图并不会使第一个插件的快照过期。
    await get();
    expect((await save(chat)).ok).toBe(true);
    const user = await get();
    user.at(-2).mes = 'updated input';
    expect((await save(user)).ok).toBe(true);
    const a = data.storyTurns.at(-1)!;
    const swipe = (turnId: string, direction: string) =>
      call('story_app_swipe_reply', { cardId, chatSlot: 'default', turnId, direction });
    const delayed = await get();
    delayed.at(-1).mes = 'stale edit';
    await swipe(a.turnId, 'right');
    const b = log.appendTurn(cardId, { userMessage: 'updated input', narrative: 'B', statData: { floor: 999 } });
    expect((await save(delayed)).status).toBe(409);
    expect(log.readTurns(cardId).at(-1)?.narrative).toBe('B');
    expect(read().lockedRowsBySheet[uid]).not.toContain('1');
    data = await swipe(b.turnId, 'left');
    expect(data.storyTurns.at(-1)).toMatchObject({ turnId: a.turnId, narrative: 'edited A', userMessage: 'updated input' });
    expect(data.statData).toMatchObject({ floor: 205 });
    expect(data.chatVariables).toEqual({ marker: 'slot' });
    expect(read().lockedRowsBySheet[uid]).toEqual(['1']);
  });

  it('does not rewrite a damaged archive even after a tolerant bootstrap cached its valid rows', async () => {
    const file = path.join(dir, 'stories', cardId + '.jsonl');
    const original = fs.readFileSync(file);
    const damaged = Buffer.concat([Buffer.from('{"partial":\n'), original]);
    try {
      fs.writeFileSync(file, damaged);
      data = await call('story_app_bootstrap');
      const chat = await get();
      chat.at(-1).mes = 'do not rewrite';
      expect((await save(chat)).ok).toBe(false);
      expect(fs.readFileSync(file).equals(damaged)).toBe(true);
    } finally {
      fs.writeFileSync(file, original);
      data = await call('story_app_bootstrap');
    }
  });

  it('checks the file revision again before replacing the log', () => {
    const before = log.readTurns(cardId);
    const id = before.at(-1)!.turnId;
    expect(() => log.editTurn(cardId, id, 'stale', 'obsolete')).toThrow('存档已变更');
    expect(() => log.editTurnUserMessage(cardId, 'missing', 'stale', 'obsolete')).toThrow('目标回复');
    expect(new StoryLogStore(dir).readTurns(cardId)).toEqual(before);
    expect(fs.readdirSync(path.join(dir, 'stories')).some(file => file.endsWith('.tmp'))).toBe(false);
  });
});
