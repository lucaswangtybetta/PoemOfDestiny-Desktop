import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodexTurns } from '../src/agy/codex-turn.js';
import { commitStoryTurn } from '../src/agy/commit-turn.js';
import { clearTurnHandoff } from '../src/core/story-turn-handoff.js';
import { TavernStorage } from '../src/core/storage.js';
import { getActiveStoryKey, StoryLogStore } from '../src/core/story-log.js';
import type { RegexScript } from '../src/core/types.js';

const filter = (placement: number, findRegex: string, replaceString: string, minDepth?: number, maxDepth?: number): RegexScript => ({
  scriptName: 'History filter', placement: [placement], promptOnly: true, findRegex, replaceString, minDepth, maxDepth, disabled: false,
});

describe('Codex story turns', () => {
  let dir: string;
  let storage: TavernStorage;
  let log: StoryLogStore;
  let engine: CodexTurns;
  let key: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-story-test-'));
    storage = new TavernStorage(dir);
    log = new StoryLogStore(dir);
    engine = new CodexTurns(storage, log);
    const importedAt = new Date().toISOString();
    storage.saveCard({
      id: 'station', name: '车站', description: 'STATION_PROFILE', personality: '', scenario: '',
      firstMessage: '月台上灯光亮起', messageExample: '', systemPrompt: '', postHistoryInstructions: '',
      creatorNotes: '', tags: [], importedAt,
    });
    storage.savePreset({
      id: 'book', name: '旅行', importedAt, samplingMeta: {},
      prompts: [{ identifier: 'charDescription', name: '角色描述', role: 'system', content: '', enabled: true,
        marker: true, injectionPosition: 0, injectionDepth: 0, injectionOrder: 0, isSectionHeader: false },
        { identifier: 'style', name: '车票', role: 'system', content: 'DESCRIPTION_RULE', enabled: true,
        marker: false, injectionPosition: 0, injectionDepth: 0, injectionOrder: 0, isSectionHeader: false }],
      regexScripts: [
        filter(1, '/^HISTORIC.*$/g', 'PAST_INPUT', 1),
        filter(2, '/<think>[\\s\\S]*?<\\/think>/gi', ''),
        filter(2, '/<options>.*?<\\/options>/gi', ''),
        filter(2, '/<summary>.*?<\\/summary>/gi', '', undefined, 10),
        filter(2, '/^.*(<summary>.*?<\\/summary>)$/g', '$1', 11),
        filter(2, '/REDUNDANT/g', ''),
      ],
    });
    const config = storage.saveConfig({ enabled: true, activeCardId: 'station', activePresetId: 'book', userName: '旅客' });
    key = getActiveStoryKey(config);
  });
  afterEach(() => {
    if (path.dirname(dir) === os.tmpdir() && path.basename(dir).startsWith('codex-story-test-')) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('filters by individual message depth, without changing the stored narrative', () => {
    for (let n = 1; n <= 6; n++) {
      log.appendTurn(key, { userMessage: 'HISTORIC_' + n,
        narrative: '<think>HIDDEN</think>REDUNDANTbody_' + n + '<options>OPTIONS</options><summary>memo_' + n + '</summary>' });
    }
    const input = 'HISTORIC_CURRENT';
    const body = engine.pull({userMessage: input}).content[0].text;
    for (const text of ['STATION_PROFILE', 'DESCRIPTION_RULE', input, 'PAST_INPUT', 'body_2', 'body_6', 'memo_1']) {
      expect(body).toContain(text);
    }
    for (const text of ['HISTORIC_1', 'HIDDEN', 'OPTIONS', 'body_1', 'memo_2', 'memo_6', 'REDUNDANT', 'invoke_subagent']) {
      expect(body).not.toContain(text);
    }
    expect(log.readTurns(key)[0].narrative).toContain('REDUNDANTbody_1');
  });

  it('freezes pages, preserves the staged action and rejects duplicate commits across processes', async () => {
    const data = storage.getSession('default');
    data.stagedSidePaneInput = '上车';
    data.stagedSubmissionId = 'ticket';
    data.stagedScriptPromptScope = { cardId: 'station', chatSlot: 'default', turnId: null, text: '上车', submissionId: 'ticket' };
    data.stagedScriptPrompts = [{ id: 'tag', content: 'TICKET_PROMPT' }];
    data.statData = { note: '连'.repeat(18000) };
    storage.saveSession(data);
    expect(() => engine.pull({userMessage: '离开'})).toThrow(/不同/);
    const {turnId, contextParts} = engine.pull({}).structuredContent;
    expect(contextParts).toBeGreaterThan(1);
    const page = engine.pull({turnId, contextPart: 2});
    expect(engine.pull({turnId, contextPart: 2})).toEqual(page);
    expect(() => engine.pull({turnId, contextPart: contextParts + 1})).toThrow(/contextPart/);
    const joined = Array.from({length: contextParts}, (_, i) => engine.pull({turnId, contextPart: i + 1}).content[0].text).join('');
    expect(joined).toContain('TICKET_PROMPT');
    const writer = (args: Parameters<typeof commitStoryTurn>[0]) => commitStoryTurn(args, storage, log);
    const commit = { turnId, narrative: '灯光亮起。', userMessage: 'forged' };
    const other = new CodexTurns(new TavernStorage(dir), new StoryLogStore(dir));
    expect((await engine.commit(commit, writer)).ok).toBe(true);
    await expect(other.commit(commit, writer)).rejects.toThrow(/已提交/);
    expect(log.readTurns(key).map(t => t.userMessage)).toEqual(['上车']);
    expect(storage.getSession('default').stagedSidePaneInput).toBeUndefined();
    expect(() => engine.pull({turnId, contextPart: 1})).toThrow(/已提交/);
  });

  it('invalidates old turn IDs on cancel, re-issue, preset changes and out-of-band edits', async () => {
    const issue = () => engine.pull({userMessage:'买票'}).structuredContent.turnId;
    const first = issue();
    const session = storage.getSession('default');
    clearTurnHandoff(session);
    storage.saveSession(session);
    expect(() => engine.pull({turnId:first})).toThrow(/已取消/);
    const old = issue();
    const current = issue();
    expect(() => engine.pull({turnId:old})).toThrow();
    storage.saveConfig({activePresetId: null});
    expect(() => engine.pull({turnId:current})).toThrow();
    const next = issue();
    log.appendTurn(key, {narrative: '另一个窗口已写入'});
    await expect(engine.commit({turnId:next, narrative:'迟到的回执'}, args => commitStoryTurn(args, storage, log))).rejects.toThrow(/存档/);
    expect(log.readTurns(key)).toHaveLength(1);
  });
});
