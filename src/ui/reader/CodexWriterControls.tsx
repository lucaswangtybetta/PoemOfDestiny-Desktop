// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_WRITER_CONTEXT_TOKENS, freshReaderWriter, type CodexWriterCatalog, type CodexWriterStatus, type TavernConfig } from '../../core/types';
import type { AppClient, AppToolCall } from '../app-model';
import { writerLabel, type PlatformWriter } from '../../core/reader-writer';
import { callAppTool } from '../app-rpc';

const effortLabels: Record<string, string> = {
  none:'关闭', minimal:'最低', low:'低', medium:'中', high:'高', xhigh:'超高',
  max:'最大', ultra:'极致', persistent:'持续',
};
const effortName = (key: string) => effortLabels[key] || key;

export function writerProgress(writer?: CodexWriterStatus) {
  if (!writer) return '正在连接独立写手…';
  const api = writer.provider === 'openai';
  const name = writer.target === 'breakline' ? '破线发送' : 'API 写手';
  const who = api ? name + (writer.model ? ' · ' + writer.model : '')
    : writer.writer ? writerLabel(writer.provider) + ' 写手 ' + writer.writer + ' · 第 ' + writer.round + ' 轮' : writerLabel(writer.provider) + ' 写手';
  const chars = writer.chars ? ' · ' + writer.chars + ' 字符' : '';
  switch (writer.phase) {
    case 'failed': return (writer.target === 'breakline' ? '破线发送未完成。' : '发送未完成。') + (writer.message || '请恢复输入后重试。');
    case 'canceled': return '已停止生成。';
    case 'starting': return api ? '正在为' + name + '准备剧情资料…' : writer.reused ? '正在唤起' + who + '…' : '正在准备剧情资料和独立写手…';
    case 'writing': return who + (api ? '' : writer.reused ? ' · 沿用上下文' : ' · 新会话') +
      (writer.requestedCount && writer.requestedCount > 1 ? ' · 生成 ' + writer.requestedCount + ' 条，预览第 1 条' : ' · 写作中') + chars;
    case 'choosing': return '请选择一条回复继续剧情。只有选中的回复会更新存档。';
    case 'saving': return who + ' · 正在保存' + chars;
    case 'complete': return who + ' · 已保存第 #' + writer.floor + ' 楼';
  }
}

interface Props {
  platform?: PlatformWriter;
  writerRevision?: string;
  appRef: React.RefObject<AppClient | null>;
  config: TavernConfig;
  status?: CodexWriterStatus;
  disabled: boolean;
  callTool: AppToolCall;
  setStatusMsg: (text:string) => void;
  setupBusy?: (busy: boolean) => void;
}

export function CodexWriterControls({platform='codex',writerRevision,appRef,config,status,disabled,callTool,setStatusMsg,setupBusy}:Props) {
  const root = useRef<HTMLDivElement>(null);
  const agy = platform === 'antigravity';
  const name = writerLabel(platform);
  const [catalog, setCatalog] = useState<CodexWriterCatalog>();
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const load = useCallback(async () => {
    const app = appRef.current;
    if (!app) return;
    setLoadError('');
    try {
      const reply = await callAppTool(app, 'story_app_get_reader_models', {provider:platform});
      const result = reply.structuredContent as unknown as CodexWriterCatalog | undefined;
      if (reply.isError || !result?.models?.length) {
        const error=reply.content?.find(item=>item.type==='text');
        throw new Error(error?.type==='text' ? error.text : '未读到可用模型，请检查登录状态。');
      }
      setCatalog(result);
    } catch (e) { setLoadError(e instanceof Error ? e.message : '无法读取模型'); }
  }, [appRef,platform]);

  // Query only on opening the picker. Listing models creates no writing session.
  useEffect(() => {
    const menu = root.current?.closest('[popover]');
    const opened = () => { if (!menu || menu.matches(':popover-open')) void load(); };
    menu?.addEventListener('toggle', opened);
    opened();
    return () => menu?.removeEventListener('toggle', opened);
  }, [load]);

  const model = (agy ? config.antigravityWriterModel : config.codexWriterModel) || '';
  const selected = catalog?.models.find(m => m.id === (model || catalog.defaultModel));
  const effort = agy ? config.antigravityWriterEffort ?? selected?.defaultEffort ?? '' : config.codexWriterEffort ?? 'low';
  const [saving,setSaving] = useState(false);
  const fresh = freshReaderWriter(config);
  const locked = disabled || saving;
  async function apply(patch?: Partial<TavernConfig>, choice?: {model:string; effort:string}) {
    if (locked) return;
    setSaving(true);
    setupBusy?.(true);
    setSaveError('');
    try {
      const action = choice ? 'story_app_set_reader_model' : patch ? 'story_app_update_config' : 'story_app_reset_reader_writer';
      const ok = await callTool(action, choice ? {...choice, provider:platform, revision:writerRevision} : patch ?? {}, {throwOnError:true});
      if (ok) setStatusMsg(choice || patch ? '写手设置已保存。' : '下一轮会使用全新写手。');
    } catch (error) {
      const message = error instanceof Error ? error.message : '写手设置保存失败，请重试。';
      setSaveError(message);
      setStatusMsg(message);
    } finally { setSaving(false); setupBusy?.(false); }
  }
  function chooseModel(id: string) {
    const next = catalog?.models.find(m => m.id === (id || catalog.defaultModel));
    if (!next) return;
    const nextEffort = next.efforts.includes(effort) ? effort : next.defaultEffort;
    void apply(undefined, {model:id, effort:nextEffort});
  }
  const rounds = config.writerLeaseMaxTurns ?? 8;
  const tokens = config.writerLeaseMaxContextTokens ?? DEFAULT_WRITER_CONTEXT_TOKENS;
  return <div ref={root} className="codex-writer-controls">
    <label className="reader-field"><span>写手模式</span>
      <select aria-label="写手模式" className="input composer-tool-select" disabled={locked}
        value={fresh ? 'fresh' : 'reuse'}
        onChange={e => void apply(e.target.value === 'fresh' ? {statelessPerTurn:true}
          : {statelessPerTurn:false, writerLeaseMaxTurns:rounds === 1 ? 8 : rounds})}>
        <option value="reuse">复用同一写手</option>
        <option value="fresh">每轮新写手</option>
      </select>
    </label>
    <label className="reader-field"><span>写手模型</span>
      <select aria-label="写手模型" className="input composer-tool-select" disabled={locked || !catalog}
        value={model} onChange={e => chooseModel(e.target.value)}>
        <option value="" disabled={!!catalog && !catalog.models.some(m => m.id === catalog.defaultModel)}>
          {catalog ? '默认 · ' + (agy ? catalog.models.find(m=>m.id===catalog.defaultModel)?.name || catalog.defaultModel : catalog.defaultModel) : loadError ? '读取失败' : '读取本机模型…'}
        </option>
        {model && !selected && <option value={model} disabled>{model}{catalog && '（不可用）'}</option>}
        {catalog?.models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </label>
    <label className="reader-field"><span>思考强度</span>
      <select aria-label="思考强度" className="input composer-tool-select" disabled={locked || !selected?.efforts.length}
        value={effort} onChange={e => void apply(undefined, {model, effort:e.target.value})}>
        {!selected?.efforts.includes(effort) && <option value={effort} disabled>
          {selected && !selected.efforts.length ? '模型默认' : effortName(effort) + (selected ? '（不可用）' : '')}
        </option>}
        {selected?.efforts.map(key => <option key={key} value={key}>{effortName(key)} · {key}</option>)}
      </select>
    </label>
    {loadError && <div role="alert">{loadError}</div>}
    {loadError && <button type="button" className="btn" onClick={() => void load()}>重新读取本机模型</button>}
    {saveError && <div role="alert" className="codex-writer-detail">{saveError}</div>}
    {!fresh && <>
      <label className="reader-field"><span>复用上限</span>
        <select aria-label="写手复用轮数" className="input composer-tool-select" disabled={locked} value={rounds}
          onChange={e => void apply({writerLeaseMaxTurns:Number(e.target.value)})}>
          {[...new Set([2,4,8,16,32,rounds,0])].map(n => <option key={n} value={n}>{n ? n+' 轮' : '轮数不限'}</option>)}
        </select>
      </label>
      <label className="reader-field"><span>上下文上限</span>
        <select aria-label="写手上下文上限" className="input composer-tool-select" disabled={locked} value={tokens}
          onChange={e => void apply({writerLeaseMaxContextTokens:Number(e.target.value)})}>
          {[...new Set([50000,100000,150000,200000,400000,tokens,0])].map(n =>
            <option key={n} value={n}>{n ? n/10000+' 万 token' : '模型上限'}</option>)}
        </select>
      </label>
    </>}
    <div className="codex-usage">
      <strong>{name} 独立写手</strong>
      <div>使用本机已登录的 {name} 账号和额度。</div>
      <div>{fresh ? '每轮用新会话，按存档重新读取剧情。' : '同一会话保留前文。达到上限、切换故事或回滚后自动换新。'}</div>
      {!setupBusy && status && <div className="codex-writer-detail" data-phase={status.phase}>
        {writerProgress(status)}
        {status.model && <div>{status.model}{status.effort && ' · ' + effortName(status.effort)}{status.tokens ? ' · '+status.tokens.toLocaleString()+' token' : ''}</div>}
        {!fresh && status.phase === 'complete' && <div>{status.retained ? '写手已保留' : '下一轮启用新写手'}</div>}
      </div>}
    </div>
    {!setupBusy && !fresh && <button type="button" className="btn" disabled={locked || !status?.retained}
      onClick={() => void apply()}>下一轮换新写手</button>}
  </div>;
}
