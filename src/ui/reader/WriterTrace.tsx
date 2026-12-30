import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CodexWriterStatus, WriterTrace } from '../../core/types';
import type { AppClient } from '../app-model';
import { callAppTool } from '../app-rpc';
import './writer-trace.css';

interface Props {
  writer: CodexWriterStatus;
  appRef: React.RefObject<AppClient|null>;
}

export function WriterTraceButton({writer,appRef}:Props) {
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" className="btn pod-trace-open" onClick={()=>setOpen(true)}>
      本轮收发 · 反重力{writer.floor ? ' · 第 ' + writer.floor + ' 楼' : ''}
    </button>
    {open && createPortal(<TraceDialog writer={writer} appRef={appRef} close={()=>setOpen(false)} />,
      document.querySelector('.app-shell') ?? document.body)}
  </>;
}

function TraceDialog({writer,appRef,close}:Props & { close:()=>void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const match = useRef<HTMLElement>(null);
  const [trace,setTrace] = useState<WriterTrace>();
  const [error,setError] = useState(false);
  const [reply,setReply] = useState(false);
  const [query,setQuery] = useState('');
  const [index,setIndex] = useState(0);
  const id = writer.submissionId;
  useLayoutEffect(()=>{
    const node = dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    let current = true;
    const app = appRef.current;
    if (!app) {setError(true); return;}
    void callAppTool(app,'story_app_get_writer_trace',{submissionId:id}).then(res=>{
      if (!current) return;
      if (res.isError || typeof res.structuredContent?.prompt !== 'string') setError(true);
      else setTrace(res.structuredContent as unknown as WriterTrace);
    }).catch(()=>{if(current)setError(true);});
    return ()=>{current=false;};
  },[id,appRef,writer.phase]);
  const raw = trace ? (reply ? trace.reply ?? '' : trace.prompt) : '';
  const start = query ? raw.indexOf(query,index) : -1;
  const summary = trace?.delivery;
  useLayoutEffect(()=>{
    if (start>=0) match.current?.scrollIntoView({block:'center'});
  },[start,query,reply]);
  function search(text:string) { setIndex(0);setQuery(text); }
  function next() {
    const at = raw.indexOf(query,start+query.length);
    setIndex(at<0 ? 0 : at);
  }
  return <dialog className="pod-trace" aria-label="反重力本轮收发" ref={dialog} onCancel={close}>
    <header><strong>本轮收发</strong><span>{writer.model} · {writer.reused?'续写更新':'完整上下文'}</span>
      <button type="button" onClick={close} aria-label="关闭本轮收发">关闭</button></header>
    {error ? <p role="alert">本轮记录已失效或连接中断，请关闭后重试。</p> : !trace ? <p>正在读取本轮记录…</p> : <>
      <div className="trace-detail">{summary ? <>
        {summary.hook} 已交付 {summary.parts} 段 · {summary.bytes.toLocaleString('zh-CN')} 字节
        {trace.bodyChars !== undefined && <> · 正文约 {trace.bodyChars} 字符（含对白，去除标签和空白）</>}
      </> : '本机已组装，尚未收到完整分段回执'}</div>
      <nav>
        <button type="button" aria-pressed={!reply} onClick={()=>{setReply(false);search('');}}>发送原文</button>
        <button type="button" aria-pressed={reply} disabled={!trace.reply} onClick={()=>{setReply(true);search('');}}>返回原文</button>
        <form onSubmit={e=>{e.preventDefault();next();}}>
          <input aria-label="查找收发原文" placeholder="查找人称、字数或自定义内容" maxLength={160}
            value={query} onChange={e=>search(e.target.value)} />
          <button disabled={start<0}>{query && start<0?'未找到':'下一处'}</button>
        </form>
      </nav>
      {!reply && summary && <details><summary>查看触发消息</summary>{summary.trigger}</details>}
      <pre key={String(reply)} tabIndex={0}>{start<0 ? raw : <>
        {raw.slice(0,start)}<mark ref={match}>{query}</mark>{raw.slice(start+query.length)}
      </>}</pre>
      <small>只在本机内存中保留最近一轮。这里显示酒馆交给反重力的资料和公开回复，平台内部处理不可见。</small>
    </>}
  </dialog>;
}
