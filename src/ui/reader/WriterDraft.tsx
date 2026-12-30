import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CodexWriterStatus, WriterDraftStage } from '../../core/types';
import type { AppClient, AppToolCall } from '../app-model';
import { callAppTool } from '../app-rpc';
import { copyTextWithFallback } from '../CompanionWebSettings';
import { ReaderIcon } from '../ReaderMenu';
import { writerProgress } from './CodexWriterControls';
import './writer-draft.css';

const titles = {
  starting:'准备落笔', waiting:'等待落笔', thinking:'正在构思', body:'正在落笔', summary:'整理摘要',
  changes:'更新状态', finishing:'正在收尾', reconnecting:'重新连接', saving:'保存本楼',
  failed:'本轮未完成', canceled:'已停止', choosing:'选择回复', complete:'已保存',
} satisfies Record<WriterDraftStage | Exclude<CodexWriterStatus['phase'], 'writing'>, string>;

function WriterClock({writer}: {writer: CodexWriterStatus}) {
  const [now, setNow] = useState(Date.now);
  const running = writer.phase === 'writing' || writer.phase === 'starting' || writer.phase === 'saving';
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  const seconds = Math.max(0, Math.floor(((running ? now : writer.updatedAt ?? now) - writer.startedAt) / 1000));
  const pad = (n: number) => String(n).padStart(2,'0');
  return <span className="draft-clock" title="本轮用时">
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="8" cy="8" r="6.4"/><path d="M8 4v4l3 1.5" strokeLinecap="round"/>
    </svg>
    {pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}
  </span>;
}

interface DraftProps {
  writer?: CodexWriterStatus;
  staging?: boolean;
  app: AppClient | null;
  callTool: AppToolCall;
  restore: () => void;
}

export function WriterDraftCard({writer, staging, app, callTool, restore}: DraftProps) {
  const card = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [copy, setCopy] = useState('复制草稿');
  const phase = writer?.phase ?? 'starting';
  const stage = phase === 'writing' ? writer?.draftStage ?? 'waiting' : phase;
  const failed = phase === 'failed';
  const active = phase === 'writing' || phase === 'starting' || phase === 'saving';
  const preview = writer?.preview;
  const sections = writer?.finishedSections ?? [];
  const label = staging ? '取消发送' : failed ? '恢复输入'
    : phase === 'choosing' ? '放弃候选并恢复输入' : '停止生成并恢复输入';
  const action = phase === 'choosing' ? '放弃候选' : staging || failed ? label : '停止生成';
  const icon = stage === 'thinking' ? 'breakline' : stage === 'summary' ? 'chat' : stage === 'changes' ? 'state'
    : failed ? 'replay' : stage === 'saving' ? 'save' : stage === 'reconnecting' ? 'refresh' : 'writer';
  const multiple = (writer?.requestedCount ?? 1) > 1;

  // Follow the main transcript, not a second scroll box. Once the reader scrolls
  // back, only returning to the end should re-enable following the new lines.
  useLayoutEffect(() => {
    const stream = card.current?.closest('.chat-stream');
    if (!stream) return;
    const scroll = () => { follow.current = stream.scrollHeight - stream.clientHeight - stream.scrollTop < 48; };
    stream.addEventListener('scroll', scroll, {passive:true});
    return () => stream.removeEventListener('scroll', scroll);
  }, []);
  useLayoutEffect(() => {
    const stream = card.current?.closest('.chat-stream');
    if (follow.current && stream && phase !== 'choosing') stream.scrollTop = stream.scrollHeight;
  }, [preview, stage, phase, sections.length]);

  return <div className="story-paper writer-draft" ref={card} data-writer-phase={phase}
    data-writer-stage={stage} data-active={active}>
    <div className="draft-ribbon">
      <span className="draft-sigil" aria-hidden="true"><ReaderIcon name={icon}/></span>
      <strong className="draft-title" role="status" title={writerProgress(writer)}>
        {writer?.target === 'breakline' && <span className="draft-route">破线发送</span>}
        {titles[stage]}{active && <span className="draft-pulse" aria-hidden="true"><i/><i/><i/></span>}
      </strong>
      {writer?.floor != null && <span className="draft-floor">第 {writer.floor} 楼</span>}
      {preview && <span className="draft-count">{preview.length.toLocaleString()} 字符</span>}
      <span className="draft-rule" aria-hidden="true"/>
      {writer && <WriterClock writer={writer}/>}
      {phase !== 'complete' && phase !== 'canceled' && <button type="button" className="draft-stop"
        title={label} aria-label={label} disabled={phase === 'saving'} onClick={() => void restore()}>
        {failed ? <ReaderIcon name="replay"/> : <i aria-hidden="true"/>}{action}
      </button>}
    </div>
    {phase === 'writing' && (multiple || writer?.streaming === false) && <div className="draft-hint">
      {multiple && (writer?.streaming ? '正在生成 ' + writer.requestedCount + ' 条回复，当前预览第 1 条。' : '正在生成 ' + writer?.requestedCount + ' 条回复。')}
      {writer?.streaming === false && '已关闭流式接收，完成后显示整篇正文。'}
    </div>}
    {phase === 'choosing' && writer && <>
      <div className="draft-hint">只会保存你选中的回复和对应的状态变更。</div>
      <WriterChoices key={writer.submissionId} writer={writer} app={app} callTool={callTool}/>
    </>}
    {preview && <div className="story-prose writer-live-preview">{preview}</div>}
    {!failed && (sections.length > 0 || stage === 'summary' || stage === 'changes') &&
      <div className="draft-sections">
        {(['summary','changes'] as const).map(section => {
          const current = stage === section;
          if (!current && !sections.includes(section)) return null;
          return <span key={section} data-section={section} data-current={current}>
            <ReaderIcon name={section === 'summary' ? 'chat' : 'state'}/>
            {section === 'summary' ? '剧情摘要' : '状态变更'}
            {current ? <i aria-hidden="true"/> : <ReaderIcon name="check"/>}
          </span>;
        })}
      </div>}
    {failed && <div className="draft-error" role="alert">
      <span>{writer?.message || '写手未完成本轮，请恢复输入后重试。'}{preview && ' 上方草稿未写入存档。'}</span>
      {preview && <button type="button" onClick={async () => {
        setCopy(await copyTextWithFallback(preview) ? '已复制' : '请手动复制');
      }}>{copy}</button>}
    </div>}
  </div>;
}

type Props = {
  writer: CodexWriterStatus;
  app: AppClient | null;
  callTool: AppToolCall;
};

export function WriterChoices({writer, app, callTool}: Props) {
  const {submissionId, choiceCount:count = 0, requestedCount} = writer;
  const [index, setIndex] = useState(0);
  const [reply, setReply] = useState<{index:number; text:string}>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, retry] = useState(0);
  const text = reply?.index === index ? reply.text : '';
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = container.current;
    const stream = node?.closest('.chat-stream');
    if (node && stream && node.getBoundingClientRect().top < stream.getBoundingClientRect().bottom) {
      node.parentElement?.scrollIntoView({block:'nearest',behavior:'instant'});
    }
  }, [text]);
  // Read only the candidate on screen. Changing pages never calls the model.
  useEffect(() => {
    if (!app) return;
    let active = true;
    setError('');
    void callAppTool(app, 'story_app_get_reader_choice', {submissionId,index}).then(result => {
      const value = result.structuredContent?.text;
      if (result.isError || typeof value !== 'string') throw new Error('无法读取候选回复，请刷新后再试。');
      if (active) setReply({index,text:value});
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [app,submissionId,index,revision]);

  async function choose() {
    if (busy || !text) return;
    setBusy(true);
    setError('');
    try {
      await callTool('story_app_choose_reader_reply', {submissionId,index}, {throwOnError:true});
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法保存选中的回复，请刷新后查看本轮进度。');
    } finally { setBusy(false); }
  }
  return <div className="writer-choices" ref={container}>
    {count !== requestedCount && <div className="writer-api-caution">
      请求了 {requestedCount} 条，服务返回的完整可用回复有 {count} 条。
    </div>}
    <div className="writer-choice-nav">
      <button className="btn btn-xs" type="button" disabled={busy || index === 0}
        onClick={() => setIndex(index - 1)}>上一条</button>
      <span aria-live="polite">{index + 1} / {count}</span>
      <button className="btn btn-xs" type="button" disabled={busy || index + 1 === count}
        onClick={() => setIndex(index + 1)}>下一条</button>
    </div>
    {error && <div role="alert">{error} {!text && <button type="button" className="btn btn-xs"
      onClick={() => retry(revision + 1)}>重新读取</button>}</div>}
    {text ? <div className="writer-choice-text" key={index} tabIndex={0}>{text}</div>
      : !error && <div className="muted">正在读取回复…</div>}
    <button type="button" className="btn btn-primary" disabled={!text || busy}
      onClick={() => void choose()}>{busy ? '保存中…' : '采用这条回复'}</button>
  </div>;
}
