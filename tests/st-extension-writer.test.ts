import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { handlePreInvocation } from '../src/agy/hook-pre-invocation.js';
import { handleSessionStart, type HookOutput } from '../src/agy/hook-session-start.js';
import { handleStopHook } from '../src/agy/hook-stop.js';
import { StoryLogStore } from '../src/core/story-log.js';
import { TavernStorage } from '../src/core/storage.js';
import { formatWriterDispatch } from '../src/core/story-turn-handoff.js';

const original = '原始玩家输入';
const prompts = [
  { id: 'helper', content: 'HELPER_ONLY' },
  { id: 'a', content: 'FIRST_BEFORE', native: true, position: 'before_char' },
  { id: 'b', content: 'SECOND_BEFORE', native: true, position: 'before_char' },
  { id: 'c', content: 'AFTER_CARD', native: true, position: 'after_char' },
  { id: 'd', content: 'BEFORE_REPLY', native: true, position: 'in_chat', depth: 2, role: 'assistant' },
  { id: 'e', content: 'TAIL_SYSTEM', native: true, position: 'in_chat', depth: 0, role: 'system' },
  { id: 'f', content: 'TAIL_USER', native: true, position: 'in_chat', depth: 0, role: 'user' },
  { id: 'g', content: 'TAIL_ASSISTANT', native: true, position: 'in_chat', depth: 0, role: 'assistant' },
  { id: 'i', content: 'INSERT_SYSTEM', native: true, position: 'in_chat', depth: 1, role: 'system', preserveOrder: true },
  { id: 'j', content: 'INSERT_USER', native: true, position: 'in_chat', depth: 1, role: 'user', preserveOrder: true },
  { id: 'k', content: 'MAX_DEPTH', native: true, position: 'in_chat', depth: 10000 },
  { id: 'h', content: 'SCAN_ONLY', native: true, position: 'none', should_scan: true },
];
const textOf = (output: HookOutput) => output.injectSteps?.map(s => s.systemMessage.systemMessage).join('\n') ?? '';

function assertInjections(text: string) {
  for (const { content } of prompts.slice(0, -1)) expect(text.split(content), content).toHaveLength(2);
  expect(text).not.toContain('SCAN_ONLY');
  expect(text).not.toContain('UNWANTED_LORE');
  expect(text.split('MATCHED_LORE')).toHaveLength(2);
  expect(text).toMatch(/FIRST_BEFORE.*SECOND_BEFORE.*AFTER_CARD.*MAX_DEPTH.*assistant · depth=2.*BEFORE_REPLY.*INSERT_SYSTEM.*INSERT_USER.*TAIL_ASSISTANT.*TAIL_USER.*TAIL_SYSTEM/s);
}

describe('ST extensions at the AGY generation boundary', () => {
  let dir: string;
  let storage: TavernStorage;
  let log: StoryLogStore;
  let client: Client;
  let server: (typeof import('../src/agy/mcp-server.js'))['server'];
  const pre = (lastUserInput: string) =>
    textOf(handlePreInvocation({ conversationId: 'root', lastUserInput, invocationNum: 1 }, storage));
  const tool = (name: string, args: Record<string, unknown>) => client.callTool(name.startsWith('story_app_')
    ? { name: 'story_app_call', arguments: { action: name, params: args } } : { name, arguments: args });
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await tool(name, args);
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    return result.structuredContent as Record<string, any>;
  };
  const stage = async (promptsOnly = false) => {
    const submissionId = randomUUID();
    const expected = { cardId: 'card', chatSlot: 'default', turnId: log.readTurns('card').at(-1)?.turnId ?? null };
    const res = await call('story_app_stage_director_input', {
      text: original, submissionId, expected, promptsOnly, injectedPrompts: prompts,
    });
    expect(res.promptCount).toBe(prompts.length);
    return submissionId;
  };
  const dispatch = (id: string) => pre(`第 #1 楼 · 开始演绎 [${id}]`);
  const boot = () => textOf(handleSessionStart({
    conversationId: 'writer', rootConversationId: 'root',
    lastUserInput: formatWriterDispatch(storage.getSession('default').lastIssuedCommitId!),
  }, storage));

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-st-prompts-'));
    vi.resetModules();
    vi.stubEnv('TAVERN_DATA_DIR', dir);
    vi.stubEnv('TAVERN_APP_HTML', path.resolve('src/ui/index.html'));
    vi.stubEnv('USERPROFILE', dir);
    const logs = path.join(dir, '.gemini', 'antigravity', 'brain', 'writer', '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), '{"type":"GENERIC","input_tokens":1200}\n');
    storage = new TavernStorage(dir);
    log = new StoryLogStore(dir);
    storage.saveCard({
      id: 'card', name: '角色', description: 'CARD_BODY', personality: '', scenario: '', firstMessage: '开场',
      messageExample: '', systemPrompt: '', postHistoryInstructions: '', creatorNotes: '', tags: [],
      importedAt: new Date().toISOString(), embeddedLorebook: {
        id: 'book', name: '书', tokenBudget: 2048, scanDepth: 1, maxRecursionSteps: 0,
        importedAt: new Date().toISOString(), recursiveScanning: false,
        entries: ['SCAN_ONLY', 'TAIL_SYSTEM', original].map((key, i) => ({
          uid: String(i), keys: [key], comment: '', secondaryKeys: [], selective: false, selectiveLogic: 0,
          enabled: true, constant: false, position: 'after_char', order: 10, scanDepth: 1,
          content: ['MATCHED_LORE', 'UNWANTED_LORE', 'INPUT_LORE'][i],
        })),
      },
    });
    storage.saveConfig({ enabled: true, activeCardId: 'card', directorMode: true });
    ({ server } = await import('../src/agy/mcp-server.js'));
    client = new Client({ name: 'st-prompts', version: '1' });
    const [host, app] = InMemoryTransport.createLinkedPair();
    await server.connect(host);
    await client.connect(app);
    pre('/pod');
  });

  afterEach(async () => {
    await client?.close();
    await server?.close();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(['fresh', 'cached', 'stateless'])('ordinary %s window consumes only the matching input', async mode => {
    storage.saveConfig({ directorMode: false, statelessPerTurn: mode === 'stateless' });
    await stage(true);
    if (mode !== 'fresh') {
      const started = textOf(handleSessionStart({ conversationId: 'root' }, storage));
      expect(started).not.toContain('FIRST_BEFORE');
    }
    const text = pre(original);
    assertInjections(text);
    if (mode === 'fresh') expect(text).toMatch(/MAX_DEPTH.*BEFORE_REPLY.*开场.*INSERT_SYSTEM/s);
    expect(text).toContain('INPUT_LORE');
    expect(storage.getSession('default').lastUserInputForCommit).toBe(original);
    expect(pre('下一轮')).not.toContain('FIRST_BEFORE');
  });

  it.each(['plain_text_stop_hook', 'mcp_tool'] as const)('regenerates once through %s and leaves the old candidate intact', async writerCommitMode => {
    storage.saveConfig({ writerCommitMode });
    log.appendTurn('card', { userMessage: '上轮玩家', narrative: '上轮角色' });
    const old = log.appendTurn('card', { userMessage: original, narrative: '首条候选' });
    const swipe = (turnId: string, direction: string) =>
      call('story_app_swipe_reply', { cardId: 'card', chatSlot: 'default', turnId, direction });
    expect((await swipe(old.turnId, 'right')).swipe.prompt).toBe(original);
    expect(dispatch(await stage())).not.toContain('FIRST_BEFORE');
    const writer = boot();
    assertInjections(writer);
    expect(writer).toMatch(/SECOND_BEFORE.*CARD_BODY.*AFTER_CARD.*上轮玩家.*BEFORE_REPLY.*上轮角色.*原始玩家输入.*TAIL_ASSISTANT/s);
    expect(writer).not.toContain('首条候选');
    expect(boot()).toBe('');
    const turnId = storage.getSession('default').lastIssuedCommitId;
    if (writerCommitMode === 'mcp_tool') {
      const previousRevision = log.getFileRevision('card')!.revision;
      const receipt = await call('story_commit_turn', { turnId, narrative: '重抽结果' });
      expect(receipt.storyScope).toEqual({ cardId: 'card', chatSlot: 'default', previousRevision });
      expect(receipt.storyRevision).toBe(log.getFileRevision('card')!.revision);
    } else {
      const transcriptPath = path.join(dir, 'reply.jsonl');
      fs.writeFileSync(transcriptPath, JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: '重抽结果' }) + '\n');
      const payload = { conversationId: 'writer', rootConversationId: 'root', transcriptPath, terminationReason: 'NO_TOOL_CALL' };
      await handleStopHook(payload, storage);
      await handleStopHook(payload, storage);
    }
    const turns = log.readTurns('card');
    expect(turns).toHaveLength(2);
    expect(turns[1]).toMatchObject({ userMessage: original, narrative: '重抽结果' });
    expect((await swipe(turns[1].turnId, 'left')).swipe.count).toBe(2);
    expect(log.readTurns('card')[1].narrative).toBe('首条候选');
  });

  it('gives the reused writer a single delta and keeps scan-only prompts out of it', async () => {
    pre('开篇');
    boot();
    expect(dispatch(await stage())).toContain('Turn Router · Reuse');
    const pull = async () => (await call('story_get_state', { pullTurnContext: true })).turnDelta.text;
    const delta = await pull();
    assertInjections(delta);
    expect(delta).toContain('INPUT_LORE');
    expect(delta).toMatch(/BEFORE_REPLY.*原始玩家输入.*TAIL_ASSISTANT/s);
    expect(await pull()).not.toContain('FIRST_BEFORE');
    expect(storage.getSession('default').stagedScriptPrompts).toBeUndefined();
  });

  it('rejects stale snapshots at staging, dispatch and writer startup', async () => {
    const old = await stage();
    log.appendTurn('card', { userMessage: '另一窗口', narrative: '新楼' });
    expect((await tool('story_app_stage_director_input', {
      text: original, submissionId: randomUUID(), injectedPrompts: prompts,
      expected: { cardId: 'card', chatSlot: 'default', turnId: null },
    })).isError).toBe(true);
    expect(dispatch(old)).toBe('');
    expect(dispatch(await stage())).toContain('Turn Router');
    storage.saveConfig({ activeChatSlots: { card: 'another' } });
    expect(boot()).toBe('');
    expect(storage.getSession('default').pendingDirectorScriptPrompts).toBeUndefined();
  });

  it('cancels only the correct ordinary submission and discards mismatched direct input', async () => {
    storage.saveConfig({ directorMode: false });
    const first = await stage(true);
    const latest = await stage(true);
    const cancel = (submissionId: string) => call('story_app_cancel_submission', { submissionId });
    expect((await cancel(first)).canceled).toBe(false);
    expect((await cancel(latest)).canceled).toBe(true);
    expect(pre(original)).not.toContain('FIRST_BEFORE');
    await stage(true);
    expect(pre('其他消息')).not.toContain('FIRST_BEFORE');
    expect(pre(original)).not.toContain('FIRST_BEFORE');
  });

  it('only keeps the IM route until commit for a matched non-director input', async () => {
    storage.saveConfig({ directorMode: false });
    const imTarget = { provider: 'telegram', chatId: 'synthetic' };
    const send = async () => {
      const submissionId = randomUUID();
      await call('story_app_stage_director_input', {
        text: original, submissionId, source: 'im', imTarget,
        expected: { cardId: 'card', chatSlot: 'default', turnId: null }, injectedPrompts: prompts,
      });
      return submissionId;
    };
    await call('story_app_cancel_submission', { submissionId: await send() });
    expect(storage.getSession('default').lastTurnImTarget).toBeUndefined();
    const submissionId = await send();
    assertInjections(pre(original));
    expect(storage.getSession('default')).toMatchObject({ activeSubmissionId: submissionId, lastTurnImTarget: imTarget });
    expect(storage.getSession('default').stagedScriptPromptScope).toBeUndefined();
  });
});
