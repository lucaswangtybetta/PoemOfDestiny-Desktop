// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import path from 'node:path';
import { assembleSessionStart, splitIntoInjectChunks } from '../core/prompt-assembler.js';
import { applyRegexScripts, resolveRegexScripts } from '../core/regex-engine.js';
import { buildStoryInput } from '../core/story-input.js';
import { countHistoryMessages, estimateContextTokens, getActiveStoryKey, type StoryLogStore } from '../core/story-log.js';
import { beginTurnHandoff } from '../core/story-turn-handoff.js';
import { readableMvuData } from '../core/mvu-data.js';
import type { TavernStorage } from '../core/storage.js';
import type { Lorebook, TavernConfig } from '../core/types.js';
import { matchesPromptSnapshot } from './submission-scope.js';
import { contentDigest, computeLeaseContentKey, computeLeaseSignature, computeStaticPromptDigest } from '../core/writer-lease.js';
import type { CommitStoryTurnInput, CommitStoryTurnResult } from './commit-turn.js';

type Pull = { userMessage?: string; turnId?: string; contextPart?: number };
type Page = { turnId: string; pages: string[]; index: number; keys: string[] };

export function activeBooks(storage: TavernStorage, config: TavernConfig) {
  const ids = new Set(config.activeLorebookIds);
  const chatBook = config.chatLorebookIdsByStoryKey?.[getActiveStoryKey(config)];
  if (chatBook) ids.add(chatBook);
  return [...ids].map(id => storage.getLorebook(id)).filter((book): book is Lorebook => !!book);
}

/** Keep the exact compiled prompt fixed across MCP pages, including randomized macros and lore. */
export class CodexTurns {
  private current?: Page;
  constructor(private storage: TavernStorage, private log: StoryLogStore) {}
  // A helper can persist a fresh MVU snapshot after a floor has been displayed. That changes
  // the JSONL file stamp, not the identity or text of the story the writer is continuing.
  historyDigest(key: string) {
    const turns = this.log.readTurns(key);
    return contentDigest(JSON.stringify(turns.map(({statData,statDataReplaced,...story}) => story)));
  }

  sameHistory(key: string, scope: {revision?:string; historyDigest?:string}) {
    const revision = this.log.getFileRevision(key)?.revision;
    if (!revision) return false;
    if (revision === scope.revision) return true;
    return !!scope.historyDigest && scope.historyDigest === this.historyDigest(key);
  }

  private check(turnId?: string | null) {
    const config = this.storage.getConfig();
    const session = this.storage.getSession('default');
    const key = getActiveStoryKey(config);
    const scope = session.readerTurn;
    if (!turnId || !config.enabled || !session.lastTurnPersona || session.lastIssuedCommitId !== turnId ||
        !scope || scope.storyKey !== key || scope.presetId !== config.activePresetId ||
        scope.submittedId !== session.stagedSubmissionId || !this.sameHistory(key, scope)) {
      throw new Error('本轮已提交、已取消或存档已变化。请核对阅读器，不要重发旧正文。');
    }
    return session;
  }

  pull(args: Pull, extraBooks: Lorebook[] = []) {
    const part = args.contextPart ?? 1;
    if (args.turnId || part > 1) {
      this.check(args.turnId);
      if (args.turnId !== this.current?.turnId || !this.current) throw new Error('本进程没有对应的上下文快照。请重新开始本轮。');
      return this.page(this.current, part);
    }
    const snapshot = this.compile(args.userMessage, extraBooks);
    this.current = {turnId:snapshot.turnId, pages:splitIntoInjectChunks(snapshot.text, 18000),
      index:snapshot.floor, keys:snapshot.keys};
    return this.page(this.current, 1);
  }

  forWriter(submissionId: string, extraBooks: Lorebook[], apiInputBudget?: number) {
    return this.compile(undefined, extraBooks, submissionId, apiInputBudget);
  }

  private compile(userMessage: string | undefined, extraBooks: Lorebook[], writerId?: string, apiInputBudget?: number) {
    const {storage, log} = this;
    const config = storage.getConfig();
    const card = config.activeCardId ? storage.getCard(config.activeCardId) : null;
    if (!config.enabled || !card) throw new Error('请先在阅读器中启用演绎并选择角色卡。');
    const preset = config.activePresetId ? storage.getPreset(config.activePresetId) : null;
    const session = storage.getSession('default');
    if (session.readerWriterId !== writerId || (writerId && writerId !== session.stagedSubmissionId)) {
      throw new Error('本轮由侧栏的独立写手处理，或发送已取消。请先核对阅读器。');
    }
    const storyKey = getActiveStoryKey(config);
    const revision = log.getFileRevision(storyKey)?.revision;
    const staged = session.stagedSidePaneInput?.trim();
    const scope = session.stagedScriptPromptScope;
    if (staged && (!scope || scope.text !== staged || scope.submissionId !== session.stagedSubmissionId ||
        !matchesPromptSnapshot(config, log, scope))) throw new Error('阅读器暂存的输入与当前楼层不符，请先撤回或重新发送。');
    if (staged && userMessage?.trim() && userMessage.trim() !== staged) {
      throw new Error('阅读器已有不同的待处理输入。如需使用该输入，请省略 userMessage。');
    }
    const input = staged || userMessage?.trim();
    if (!input) throw new Error('请提供 userMessage 或先从阅读器提交本轮行动。');
    const turns = log.readTurns(storyKey);
    const historyDigest = this.historyDigest(storyKey);
    const scripts = resolveRegexScripts(storage.getGlobalRegexScripts(), preset, card);
    const {userInput, history, scanMessages} = buildStoryInput(turns, input, config, card, storyKey);
    const promptInput = applyRegexScripts(userInput, scripts, {
      target: 'prompt', placement: 1, depth: 0,
      macroCtx: {char: card.name, user: config.userName || 'User', vars: session.variables, statData: session.statData},
    });
    session.turnCount = turns.length;
    const active = activeBooks(storage, config);
    const books = [...active, ...extraBooks];
    const header = (statData: Record<string,unknown>) => '[Story state]\n' + JSON.stringify({
      card: card.name, preset: preset?.name, floor: turns.length + 1,
      books: [card.embeddedLorebook, ...books].filter(Boolean).map(b => b!.name),
      state: session.state, stat_data: readableMvuData(statData),
    });
    const bundle = assembleSessionStart({
      messageStates: turns.slice(-10).flatMap(t => [
        {is_user: true, statData: undefined},
        ...(!t.userOnly ? [{is_user: false, statData: t.statData}] : []),
      ]),
      config, card, preset, session, lorebooks: books, recentTurnTexts: scanMessages,
      presetMacros: staged ? scope?.presetMacros : undefined,
      currentUserInput: promptInput, scriptInjectedPrompts: staged ? session.stagedScriptPrompts : undefined,
      regexScripts: scripts, greetingDepth: countHistoryMessages(history) + 1,
      resumedStoryBlock: (depthPrompts, fixed) => {
        // Count the rest of the prompt only once. The history formatter always keeps
        // the most recent whole turn, leaving the exact tokenizer limit to the provider.
        const historyBudget = apiInputBudget === undefined ? {} : {
          maxContextTokens: Math.max(0, apiInputBudget - estimateContextTokens(
            [header(fixed.statData), fixed.padding, ...fixed.parts].join('\n\n---\n\n'))),
          maxContextBytes: Infinity,
        };
        return log.formatForForkResume(history, card.name, config.legacyUserName || config.userName || 'User',
          {memoryPlugin: config.memoryPlugin, depthOffset: 1, depthPrompts, ...historyBudget}, scripts);
      },
      deliveryInstructions: '',
    });
    const stateHeader = header(bundle.statData);
    const signature = writerId ? computeLeaseSignature({
      storyKey, cardId:card.id, presetId:preset?.id, contextEpoch:session.storyContextEpoch,
      personaKey:JSON.stringify([config.userName, config.legacyUserName, config.userPersona]),
      extra:JSON.stringify([config.activeGreetingIndices?.[storyKey] ?? 0, scripts, computeStaticPromptDigest(config),
        bundle.presetVariableKey, bundle.presetSections?.map(section => section.id)]),
      contentKey:computeLeaseContentKey({card, preset, lorebooks:active}),
    }) : '';
    // The assembler can take time. Keep scoped writes from a concurrently running browser intact.
    const fresh = storage.getSession('default');
    const latest = storage.getConfig();
    if (getActiveStoryKey(latest) !== storyKey || latest.activePresetId !== config.activePresetId ||
        fresh.readerWriterId !== writerId || fresh.stagedSubmissionId !== session.stagedSubmissionId || !this.sameHistory(storyKey,{revision,historyDigest})) {
      throw new Error('准备上下文时存档已变化，请重新读取。');
    }
    const turnId = beginTurnHandoff(fresh, config, storyKey, input);
    fresh.readerTurn = {storyKey, revision, historyDigest, presetId: config.activePresetId, submittedId: fresh.stagedSubmissionId};
    fresh.activeSubmissionId = fresh.stagedSubmissionId;
    fresh.lastTurnSource = staged ? 'ui' : 'chat';
    fresh.lastTurnImTarget = undefined;
    fresh.turnCount = turns.length;
    fresh.variables = bundle.variables;
    for (const key of bundle.triggeredLorebookKeys) (fresh.injectedLorebookTurns ??= {})[key] = turns.length + 1;
    if (bundle.stats.initializedMvu) fresh.statData = bundle.statData;
    storage.saveSession(fresh);
    return {turnId, text:stateHeader + '\n\n' + bundle.systemMessage, stateHeader, promptInput, signature,
      config, revision, historyDigest, storyKey, floor:turns.length + 1, keys:bundle.triggeredLorebookKeys,
      presetSections:bundle.presetSections ?? []};
  }

  private page(snapshot: Page, part: number) {
    const {turnId, pages, index, keys} = snapshot;
    if (!Number.isInteger(part) || part < 1 || part > pages.length) throw new Error('Invalid contextPart');
    const next = part < pages.length ? JSON.stringify({pullTurnContext: true, turnId, contextPart: part + 1}) : '';
    const header = 'Floor #' + index + ' · turnId=' + turnId + ' · ' + part + '/' + pages.length +
      (next ? ' · Next story_get_state ' + next : ' · Last part');
    return {content: [{type: 'text' as const, text: header + '\n' + pages[part - 1]}],
      structuredContent: {turnId, floor: index, contextPart: part, contextParts: pages.length, triggeredLorebookKeys: keys}};
  }

  async commit(args: CommitStoryTurnInput, write: (args: CommitStoryTurnInput) => Promise<CommitStoryTurnResult>, writerId?: string) {
    if (!args.narrative?.trim()) throw new Error('正文为空。');
    // Serialize duplicate commit attempts from separate stdio instances. The original JSONL writer
    // still owns swipes, MVU, snapshots and consumption of the single-use handoff.
    const lock = path.join(this.storage.rootDir, '.reader-commit.lock');
    let fd: number;
    try { fd = fs.openSync(lock, 'wx'); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      throw new Error('另一回合正在写入，请先检查最新楼层。');
    }
    try {
      const session = this.check(args.turnId);
      if (session.readerWriterId !== writerId) throw new Error('该写手已取消或本轮由另一个写手处理。');
      const result = await write({...args, userMessage: session.lastUserInputForCommit});
      if (result.ok) this.current = undefined;
      return result;
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }
}
