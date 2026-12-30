import React, { useState } from 'react';
import { CodexWriterControls } from './CodexWriterControls';
import { writerLabel, type PlatformWriter, type ReaderWriterSettings } from '../../core/reader-writer';
import { PluginConnection } from './management/PluginConnection';

type Props = React.ComponentProps<typeof CodexWriterControls> & {
  settings?: ReaderWriterSettings;
  phone?: boolean;
  showActiveWriter?: boolean;
};

export function writerName(settings?: ReaderWriterSettings) {
  if (settings?.codexOnline === undefined) return '';
  if (settings.provider === 'openai') return settings.apiReady ? 'API · 已就绪' : 'API · 待设置';
  const online = settings.provider === 'antigravity' ? settings.antigravityOnline : settings.codexOnline;
  return writerLabel(settings.provider) + (online ? ' · 已连接' : ' · 已断开');
}

// A remote reader chooses a saved route only. URLs, credentials and API
// parameters never enter this form or its payload.
export function SharedWriterPicker({settings, phone, showActiveWriter, ...props}: Props) {
  const [busy, setBusy] = useState(false);
  const [connecting,setConnecting] = useState(false);
  const [pending,setPending] = useState<PlatformWriter>();
  const [expanded,setExpanded] = useState(false);
  const [error, setError] = useState('');
  if (settings?.codexOnline === undefined) return <div className="reader-field">使用电脑端的写手设置</div>;
  const {provider, revision, apiReady, codexOnline, antigravityOnline} = settings;
  const selected = pending ?? provider;
  const online = selected==='codex' ? codexOnline : antigravityOnline;
  const locked = busy || connecting || props.disabled;
  async function change(next: ReaderWriterSettings['provider'], connected=false) {
    if (locked) return;
    setError('');
    if(!connected && next!=='openai' && !(next==='codex'?codexOnline:antigravityOnline)){
      setPending(next);
      return;
    }
    setPending(undefined);
    setExpanded(next!=='openai');
    if(next===provider && !connected)return;
    setBusy(true);
    try {
      const updated = await props.callTool('story_app_select_saved_writer', {provider:next, revision}, {throwOnError:true});
      if (!updated) throw new Error('切换未完成，请刷新后查看。');
      props.setStatusMsg(next !== 'openai' ? '已切换到 ' + writerLabel(next) + ' 写手。' : '已启用保存的正文 API。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '切换失败，请检查电脑上的连接。');
    } finally { setBusy(false); }
  }
  return <div className="reader-writer-picker">
    <label className="reader-field writer-provider"><span>正文写手</span>
      <select className="input composer-tool-select" aria-label="当前写手" disabled={locked}
        value={selected} onChange={e => void change(e.target.value as ReaderWriterSettings['provider'])}>
        <option value="openai" disabled={!apiReady}>{apiReady ? '已保存的 API' : 'API · 待设置'}</option>
        <option value="codex">Codex · {codexOnline ? '已连接' : '未连接'}</option>
        {antigravityOnline !== undefined && <option value="antigravity">
          Antigravity · {antigravityOnline ? '已连接' : '未连接'}</option>}
      </select>
    </label>
    {!apiReady && phone && selected==='openai' && <p className="writer-api-hint">使用独立 API 时，请先在电脑的 API 设置中保存正文接口。</p>}
    {selected!=='openai' && (!online || pending || connecting) &&
      <PluginConnection key={selected} appRef={props.appRef} disabled={locked} platform={selected} phone={phone}
        online={!!online} activate={()=>change(selected,true)} setBusy={setConnecting} />}
    {error && <div role="alert">{error}</div>}
    {(phone || expanded || showActiveWriter) && !pending && !connecting && !busy && provider !== 'openai' && (provider === 'codex' ? codexOnline : antigravityOnline) &&
      <CodexWriterControls key={provider} {...props} platform={provider} writerRevision={revision} disabled={locked} />}
  </div>;
}
