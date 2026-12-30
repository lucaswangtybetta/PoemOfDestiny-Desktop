// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { getActiveStoryKey, type StoryLogStore } from '../core/story-log.js';
import type { WriterTarget } from '../core/reader-writer.js';
import { createDraftStream } from './writer-draft.js';
import { publicWriterText, writerPreview } from './writer-text.js';
import type { WriterTrace } from '../core/types.js';
import { floorFields } from '../core/floor-fields.js';
import type { TavernStorage } from '../core/storage.js';
import { freshReaderWriter, type CodexWriterCatalog, type CodexWriterStatus, type Lorebook, type SessionRuntime, type TavernConfig } from '../core/types.js';
import { computeStaticPromptDigest, resolveLeasePolicy } from '../core/writer-lease.js';
import { filterSensitiveWordsToBopomofo } from '../core/bopomofo-filter.js';
import type { PresetSection } from '../core/preset-macros.js';
import type { CommitStoryTurnInput, CommitStoryTurnResult } from './commit-turn.js';
import { writerLabel, type PlatformWriter, type ReaderWriterProvider } from '../core/reader-writer.js';
import type { CodexTurns } from './codex-turn.js';
import { CodexWriterThread, writerInstructions, type WriterThread, type WriterProgress } from './codex-writer-client.js';
import { currentWriter, readerWriterSettings, saveReaderWriter } from './reader-writer-settings.js';
import { apiPromptBudget, writeWithApi } from './openai-writer.js';
import { buildTurnDelta } from './turn-delta.js';

/** The shared engine never launches a host when a connector is supplied.
 * The optional legacy reader adapter is retained for existing offline fixtures. */
export interface WriterConnector {
  readonly online: boolean;
  createThread(): WriterThread;
  listModels(): Promise<CodexWriterCatalog>;
}

interface Options {
  connector?: WriterConnector;
  antigravity?: WriterConnector;
  storage: TavernStorage;
  log: StoryLogStore;
  turns: CodexTurns;
  prepare: () => Promise<Lorebook[]>;
  commit: (input: CommitStoryTurnInput, activeWriterId: string) => Promise<CommitStoryTurnResult>;
  progress: (status: CodexWriterStatus) => void;
  refresh: () => void;
  createThread?: () => WriterThread;
  loadModels?: () => Promise<CodexWriterCatalog>;
}

interface Lease {
  provider: PlatformWriter;
  thread: WriterThread;
  round: number;
  tokens: number;
  window: number;
  storyKey: string;
  revision: string;
  historyDigest: string;
  signature: string;
  seen: string[];
  stateHeader: string;
  presetSections: PresetSection[];
}

type Task = {
  provider: ReaderWriterProvider;
  id: string; storyKey: string; thread?: WriterThread;
  api?: Parameters<typeof writeWithApi>[0];
  pending?: {turnId: string; candidates: string[]; tokens: number};
  controller: AbortController;
};

// Keep all large untouched MVU branches in the writer's context. Send changed values and
// deletions with unambiguous path segments. Arrays are atomic so index changes cannot drift.
export function writerStateUpdate(previous: string, next: string) {
  const read = (s: string) => JSON.parse(s.slice(s.indexOf('\n') + 1));
  const updates: Array<{path: string[]; value?: unknown; removed?: boolean}> = [];
  const visit = (a: any, b: any, path: string[]) => {
    if (a === b) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!Object.hasOwn(b, key)) updates.push({path:[...path,key], removed:true});
        else visit(Object.hasOwn(a,key) ? a[key] : undefined, b[key], [...path,key]);
      }
    } else if (JSON.stringify(a) !== JSON.stringify(b)) updates.push({path,value:b});
  };
  visit(read(previous), read(next), []);
  const delta = '[状态相对上次输入的更新，未列出的沿用原值，removed 表示删除]\n' + JSON.stringify(updates);
  return delta.length < next.length ? delta : next;
}

function canKeep(lease: Lease, config: TavernConfig) {
  const limits = resolveLeasePolicy(config, 'writer');
  return !freshReaderWriter(config) && lease.thread.alive &&
    (!limits.maxTurns || lease.round < limits.maxTurns) &&
    (!limits.maxContextTokens || lease.tokens < limits.maxContextTokens) &&
    (!lease.window || lease.tokens < lease.window - 16000);
}

/** The loopback reader, not a tab, owns the writer. Closing or reloading a tab never resubmits. */
export class ReaderWriter {
  private job?: Task;
  private lease?: Lease;
  private last?: CodexWriterStatus;
  private lastKey?: string;
  // Last local handoff only. Never put the prompt in SSE, bootstrap or a save.
  private trace?: {id:string; key:string; floorId?:string; revision?:string; data:WriterTrace};
  private catalog?: {provider:PlatformWriter; expires:number; result:Promise<CodexWriterCatalog>};

  constructor(private deps: Options) {}

  settings(target: WriterTarget = 'primary') {
    const connector = this.deps.connector;
    const profile = readerWriterSettings(this.deps.storage.rootDir, target, !!connector);
    return target === 'primary' && connector
      ? { ...profile, codexOnline: connector.online, antigravityOnline: this.deps.antigravity?.online ?? false, apiReady: !!profile.api }
      : profile;
  }

  get active() { return !!this.job; }

  readTrace(id: string): WriterTrace {
    const trace = this.trace;
    if (!trace || trace.id !== id || this.last?.submissionId !== id ||
        trace.key !== getActiveStoryKey(this.deps.storage.getConfig()) ||
        (trace.floorId && !this.deps.log.checkLatestSnapshot(trace.key,trace.floorId))) {
      throw Error('本轮收发记录已失效。仅保留当前存档最近一次反重力发送。');
    }
    return {...trace.data};
  }

  connectorChanged() {
    this.catalog = undefined;
    this.sync();
    this.deps.refresh();
  }

  private requireConnector(provider: PlatformWriter) {
    const connector = provider === 'antigravity' ? this.deps.antigravity : this.deps.connector;
    if (connector?.online || (provider === 'codex' && !this.deps.connector)) return connector;
    const name = writerLabel(provider);
    throw new Error(name + ' 插件未连接。请在 ' + name + ' 启用命定之诗插件并打开 /pod，或在 API设置中选择已有接口。');
  }

  // Mobile readers can switch between existing profiles but never set keys or URLs.
  selectSavedProvider(provider: ReaderWriterProvider, revision: string) {
    if (!this.deps.connector) throw new Error('当前版本不支持跨端切换写手。');
    const saved = currentWriter(this.deps.storage.rootDir, revision, 'primary', true);
    if (provider !== 'openai') this.requireConnector(provider);
    else if (!saved.api) throw new Error('请先在电脑端保存正文 API。');
    if (provider === saved.provider) return;
    this.configure({ provider, revision, api: provider === 'openai' ? saved.api : undefined });
  }

  configure(input: Parameters<typeof saveReaderWriter>[1], target: WriterTarget = 'primary') {
    if (this.job || this.deps.storage.getSession('default').readerWriterId) {
      throw new Error('请先等待写作完成或恢复输入，再修改写手设置。');
    }
    if (input.provider !== 'openai') this.requireConnector(input.provider);
    saveReaderWriter(this.deps.storage.rootDir, input, target);
    if (target === 'breakline') {
      this.deps.refresh();
      return;
    }
    // A retained Codex context must never span any turns written by an API.
    this.reset();
  }

  models(provider: PlatformWriter = this.settings().provider === 'antigravity' ? 'antigravity' : 'codex') {
    const connector = this.requireConnector(provider);
    if (this.catalog?.provider === provider && this.catalog.expires > Date.now()) return this.catalog.result;
    const result = connector?.listModels() ?? this.deps.loadModels?.() ?? new CodexWriterThread().listModels();
    this.catalog = {provider, expires:Date.now() + 300_000, result};
    void result.catch(() => { if (this.catalog?.result === result) this.catalog = undefined; });
    return result;
  }

  async selectModel(model: string, effort: string, expected?: PlatformWriter, revision?: string) {
    const initial = this.settings();
    const provider = initial.provider;
    if (provider === 'openai') throw new Error('当前正在使用 API 写手。');
    if ((expected && provider !== expected) || (revision !== undefined && initial.revision !== revision))
      throw new Error('写手已经切换，请重新选择模型。');
    const catalog = await this.models(provider);
    const chosen = catalog.models.find(m => m.id === (model || catalog.defaultModel));
    if (!chosen || (chosen.efforts.length ? !chosen.efforts.includes(effort) : effort !== '')) {
      throw new Error('该写手模型或思考强度不可用，请重新选择。');
    }
    if (this.job) throw new Error('请等待本轮写作完成后再更换模型。');
    if (this.settings().revision !== initial.revision) throw new Error('写手已经切换，请重新选择模型。');
    this.requireConnector(provider);
    if (provider === 'antigravity') {
      const current = this.deps.storage.getConfig();
      this.deps.storage.saveConfig({antigravityWriterModel:model, antigravityWriterEffort:effort});
      if (current.antigravityWriterModel !== model || current.antigravityWriterEffort !== effort) this.reset();
    } else this.deps.storage.saveConfig({codexWriterModel:model, codexWriterEffort:effort});
  }

  status(config: TavernConfig, session: SessionRuntime): CodexWriterStatus | undefined {
    const id = session.readerWriterId;
    if (id && id !== this.last?.submissionId) {
      const target = session.readerWriterTarget ?? 'primary';
      const { provider } = this.settings(target);
      return {submissionId:id, provider, target, mode:provider === 'openai' || freshReaderWriter(config) ? 'fresh' : 'reuse', phase:'failed',
        startedAt:session.stagedSidePaneInputAt || Date.now(),
        message:'阅读器已重启，上一轮未完成。请恢复输入后重新发送。'};
    }
    if (this.lastKey !== getActiveStoryKey(config)) return undefined;
    if (this.last?.phase === 'failed' && !id) return undefined;
    return this.last;
  }

  send(id: string, writerRevision = '', target: WriterTarget = 'primary') {
    if (this.job) throw new Error('另一个写手正在处理本轮，请等待或取消后再发。');
    const config = this.deps.storage.getConfig();
    // The button fixes this job's destination. Never change the global provider
    // or borrow the primary API's credentials, even at an identical URL.
    const { provider, api, apiKey } = currentWriter(this.deps.storage.rootDir, writerRevision, target, !!this.deps.connector);
    if (target === 'breakline' && (provider !== 'openai' || !api)) {
      throw new Error('请先在「设置 → 破线发送」配置独立 API。');
    }
    if (provider !== 'openai') this.requireConnector(provider);
    else if (!api) throw new Error('请先在 API设置中配置正文写手。');
    const job: Task = {id, provider, storyKey:getActiveStoryKey(config), controller:new AbortController()};
    if (provider === 'openai') {
      this.retire();
      job.api = { api: api!, apiKey };
    }
    this.job = job;
    this.trace = undefined;
    this.lastKey = job.storyKey;
    this.last = {phase:'starting', provider, target, mode:job.api || freshReaderWriter(config) ? 'fresh' : 'reuse',
      submissionId:id, startedAt:Date.now()};
    // Generation has no wall-clock deadline. Only the user, a real transport failure
    // or a change to this submission can end an active writer early.
    // Acknowledge the durable submission immediately. Do not hold a browser RPC open for generation.
    setImmediate(() => { void this.run(job).catch(error => this.fail(job, error)); });
    return this.last;
  }

  private update(job: Task, changes: Partial<CodexWriterStatus>) {
    if (this.job !== job || !this.last) return;
    this.last = {...this.last,...changes, updatedAt:Math.max(Date.now(), (this.last.updatedAt ?? 0) + 1)};
    if (!['writing','saving','failed'].includes(this.last.phase)) {
      delete this.last.preview;
      delete this.last.draftStage;
      delete this.last.finishedSections;
    }
    if (this.last.phase !== 'choosing') delete this.last.choiceCount;
    this.deps.progress(this.last);
  }

  private ensureCurrent(job: Task) {
    const config = this.deps.storage.getConfig();
    const session = this.deps.storage.getSession('default');
    if (job !== this.job || !config.enabled || getActiveStoryKey(config) !== job.storyKey ||
        session.readerWriterId !== job.id || session.stagedSubmissionId !== job.id) {
      throw new Error('本轮已撤销或存档已切换，未保存迟到的正文。');
    }
  }

  private async run(job: Task) {
    this.ensureCurrent(job);
    const {prepare, turns} = this.deps;
    const books = await prepare();
    this.ensureCurrent(job);
    const api = job.api?.api;
    const snapshot = turns.forWriter(job.id, books, api && apiPromptBudget(api));
    const {turnId, floor} = snapshot;
    const stream = createDraftStream(draft => {
      if (this.last?.phase === 'writing') this.update(job, draft);
    }, job.api?.apiKey);
    try {
      if (job.api) {
        const {model, replyCount} = job.api.api;
        this.update(job,{phase:'writing', floor, model, requestedCount:replyCount, reused:false,
          chars:0, streaming:job.api.api.stream, draftStage:'waiting'});
        // Always send a full snapshot to Chat Completions, never a retained-thread delta.
        const result = await writeWithApi(job.api, snapshot.text, job.controller.signal,
          text => stream.progress({text}), () => stream.progress({activity:'thinking'}));
        this.ensureCurrent(job);
        stream.flush();
        if (result.candidates) {
          // The exact patches stay in memory. Commit only the selected reply.
          job.pending = {turnId, candidates:result.candidates, tokens:result.contextTokens};
          this.update(job, {phase:'choosing', choiceCount:result.candidates.length, tokens:result.contextTokens});
          this.deps.refresh();
          return;
        }
        return this.save(job, turnId, result.text, result.contextTokens);
      }
      const {result, lease} = await this.writePlatform(job, snapshot, stream.progress);
      stream.flush();
      return this.save(job, turnId, publicWriterText(result.text), result.contextTokens, lease);
    } finally {
      stream.flush();
    }
  }

  private candidate(id: string, index: number) {
    const job = this.job;
    const pending = job?.pending;
    if (!job || job.id !== id || !pending || !Number.isInteger(index) || !pending.candidates[index]) {
      throw new Error('这条回复已失效，请刷新后查看本轮进度。');
    }
    this.ensureCurrent(job);
    return {job, pending, narrative:pending.candidates[index]};
  }

  previewChoice(id: string, index: number) {
    const {narrative} = this.candidate(id, index);
    return writerPreview(narrative) || '这条回复没有可预览的文字。';
  }

  async choose(id: string, index: number) {
    const {job, pending, narrative} = this.candidate(id, index);
    // Consume before awaiting any writes, including a racing choice from a second tab.
    job.pending = undefined;
    try { await this.save(job, pending.turnId, narrative, pending.tokens); }
    catch (error) { this.fail(job, error); throw error; }
  }

  private async save(job: Task, turnId: string, narrative: string, tokens: number,
    lease?: Omit<Lease, 'historyDigest' | 'revision'>) {
    this.ensureCurrent(job);
    const {storage, turns, commit} = this.deps;
    const {storyKey} = job;
    if (this.trace?.id === job.id) {
      this.trace.data.reply = narrative;
      const body = floorFields(narrative).filter(f=>f.kind==='body').map(f=>f.body).join('');
      if (body) this.trace.data.bodyChars = Array.from(body.replace(/<[^>]*>|\s+/gu,'')).length;
    }
    this.update(job,{phase:'saving', tokens});
    const saved = await turns.commit({turnId,narrative}, input => commit(input, job.id), job.id);
    if (!saved.ok) throw new Error(saved.errorMessage);
    if (this.job !== job) return;
    if (this.trace?.id === job.id) {
      this.trace.floorId = saved.turn.turnId;
      this.trace.revision = saved.storyRevision;
    }
    this.lease = lease && {...lease, historyDigest:turns.historyDigest(storyKey), revision:saved.storyRevision ?? ''};
    const retain = !!this.lease && !!saved.storyRevision && canKeep(this.lease,storage.getConfig());
    if (!retain) this.retire();
    this.update(job,{phase:'complete', floor:saved.turn.index, chars:narrative.length, retained:retain});
    this.job = undefined;
    this.deps.refresh();
  }

  private async writePlatform(job: Task, snapshot: ReturnType<CodexTurns['forWriter']>, progress: WriterProgress) {
    const {storage} = this.deps;
    const {config, storyKey, turnId, floor, signature} = snapshot;
    const provider = job.provider;
    if (provider === 'openai') throw new Error('正文写手类型不一致。');
    const connector = this.requireConnector(provider);
    let previous = this.lease;
    // Any edit, rewind, new branch, manual commit, persona/preset/card change starts a clean context.
    if (previous && (previous.provider !== provider || !canKeep(previous, config) || previous.storyKey !== storyKey ||
        previous.signature !== signature || previous.historyDigest !== snapshot.historyDigest)) {
      this.retire();
      previous = undefined;
    }
    let text = snapshot.text;
    let seen = snapshot.keys;
    if (previous) {
      const delta = buildTurnDelta({storage, storyKey, seenLorebookKeys:previous.seen,
        reader:{input:snapshot.promptInput,staticPromptDigest:computeStaticPromptDigest(config)}});
      if (!delta || delta.turnId !== turnId) throw new Error('故事已变化，无法继续旧写手。');
      // Structural changes retire the lease above. When only live values changed,
      // refresh their actual rendered sections on the same thread, including clears.
      const prior = previous.presetSections;
      const updates = snapshot.presetSections.filter((section, i) => section.text !== prior[i]?.text);
      const rules = updates.length ? ['[预设更新] 以下条目从本轮起完整替换同名旧条目，已删除的要求不再沿用。',
        ...updates.map(section => '【' + section.name + '】\n' + (section.text || '已清空'))].join('\n') : '';
      text = [writerStateUpdate(previous.stateHeader,snapshot.stateHeader),
        rules && filterSensitiveWordsToBopomofo(rules, config.sensitiveWordFilter).text,
        delta.text].filter(Boolean).join('\n\n');
      seen = [...new Set([...previous.seen,...delta.seenLorebookKeys,...seen])];
      // A large world-book activation may not fit in the remaining context.
      if (previous.window && previous.tokens + Buffer.byteLength(text,'utf8') + 8192 >= previous.window) {
        this.retire();
        previous = undefined;
        text = snapshot.text;
        seen = snapshot.keys;
      }
    }
    const round = (previous?.round ?? 0) + 1;
    const thread = job.thread = previous?.thread ?? connector?.createThread() ??
      this.deps.createThread?.() ?? new CodexWriterThread();
    this.update(job,{floor, round, reused:!!previous, writer:previous?.thread.id.slice(-8)});
    if (!previous) await thread.start();
    this.ensureCurrent(job);
    const settings = provider === 'antigravity'
      ? {model:config.antigravityWriterModel || thread.model, effort:config.antigravityWriterEffort ?? ''}
      : {model:config.codexWriterModel || thread.model, effort:config.codexWriterEffort ?? 'low'};
    this.update(job,{phase:'writing', writer:thread.id.slice(-8), ...settings, chars:0, streaming:true, draftStage:'waiting'});
    // CLI sessions do not have separate developer and system message slots.
    if (provider === 'antigravity' && !previous)
      text = [writerInstructions.baseInstructions,writerInstructions.developerInstructions,text].join('\n\n');
    if (provider === 'antigravity') {
      this.trace = {id:job.id,key:storyKey,data:{prompt:text}};
      this.update(job,{hasTrace:true});
    }
    const result = await thread.write(text, progress, settings);
    if (provider === 'antigravity') {
      this.ensureCurrent(job);
      if (!result.delivery || result.delivery.bytes !== Buffer.byteLength(text) || result.delivery.parts < 1) {
        throw Error('反重力插件没有返回完整分段记录，未写入楼层。请确认安装了新版 POD 插件。');
      }
      if (this.trace?.id === job.id) this.trace.data.delivery = result.delivery;
    }
    return { result, lease: {provider, thread, round, tokens:result.contextTokens, window:result.contextWindow,
      signature, storyKey, seen, stateHeader:snapshot.stateHeader, presetSections:snapshot.presetSections} };
  }

  // Keep a failed action recoverable on disk. Never auto-retry it against a changed save.
  private fail(job: Task, error: unknown) {
    if (job !== this.job) return;
    job.controller.abort();
    job.thread?.close();
    this.retire();
    this.update(job,{phase:'failed', message:error instanceof Error ? error.message.slice(0,240) : '写手启动失败。'});
    this.job = undefined;
    this.deps.refresh();
  }

  cancel(id: string) {
    if (this.trace?.id === id) this.trace = undefined;
    if (this.job?.id === id) {
      const job = this.job;
      this.update(job,{phase:'canceled'});
      this.job = undefined;
      job.controller.abort();
      job.thread?.close();
      this.retire();
    } else if (this.last?.submissionId === id && this.last.phase === 'failed') {
      this.last = undefined;
    }
  }
  private retire() {
    this.lease?.thread.close();
    this.lease = undefined;
  }
  reset() {
    if (this.job) throw new Error('请先停止正在生成的写手。');
    this.retire();
    this.last = undefined;
    this.trace = undefined;
    this.deps.refresh();
  }
  sync() {
    const {storage,turns} = this.deps;
    const config = storage.getConfig();
    const key = getActiveStoryKey(config);
    const trace = this.trace;
    if (trace && (trace.key !== key || !config.enabled)) {
      this.trace = undefined;
    } else if (trace?.floorId) {
      const revision = this.deps.log.getFileRevision(key)?.revision;
      if (revision !== trace.revision && !this.deps.log.checkLatestSnapshot(key,trace.floorId)) this.trace = undefined;
      else trace.revision = revision;
    }
    if (!this.trace && this.last?.hasTrace) this.last = {...this.last,hasTrace:false};
    if (this.job && (key !== this.job.storyKey || !config.enabled ||
        storage.getSession('default').readerWriterId !== this.job.id)) this.cancel(this.job.id);
    const lease = this.lease;
    if (!this.job && lease && (!canKeep(lease,config) || key !== lease.storyKey ||
        !turns.sameHistory(key,lease) || !config.enabled)) {
      this.retire();
      if (this.last) this.last = {...this.last, retained:false};
    }
  }
  close() {
    this.trace = undefined;
    if (this.job) this.cancel(this.job.id);
    this.retire();
  }
}

// Public name retained for callers of the compatibility entry point.
export { ReaderWriter as CodexWriter };
