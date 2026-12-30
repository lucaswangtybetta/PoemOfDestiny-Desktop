// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { defaultApiParameters, validateApiParameters, writerApiEndpoint, writerLabel, type PlatformWriter, type ReaderWriterProvider, type ReaderApiSettings, type ReaderWriterSettings } from '../../core/reader-writer';
import { ApiAddress, ApiModel } from './ApiConnection';
import { serviceOf } from '../../core/api-services';
import { callAppTool } from '../app-rpc';
import { CodexWriterControls, writerProgress } from './CodexWriterControls';
import type { SetupForm } from './welcome/setup-form';
import { WriterApiParameters } from './WriterApiParameters';
import { PluginConnection } from './management/PluginConnection';

type Props = React.ComponentProps<typeof CodexWriterControls> & {
  settings?: ReaderWriterSettings;
  setup?: SetupForm;
  breakline?: boolean;
  returnAfterSave?: () => void;
};

export function ReaderWriterControls({settings, ...props}: Props) {
  // An older service may still be serving a newly built page. Never pretend that
  // it can honor the API choice. Remount drafts when another tab saves a profile.
  if (!settings && props.breakline) return <div role="alert">请重启本机阅读器服务并刷新页面，再配置破线发送。</div>;
  if (!settings) return <>
    <div className="muted">使用 API 写手前，请重启本机阅读器服务并刷新页面。</div>
    <CodexWriterControls {...props} />
  </>;
  const ownsStatus = (props.status?.target === 'breakline') === Boolean(props.breakline);
  return <WriterPicker key={settings.revision} {...props} settings={settings} status={ownsStatus ? props.status : undefined} />;
}

type PickerProps = Props & { settings: ReaderWriterSettings };
type Operation = 'save' | 'models' | 'chat';

function WriterPicker({settings, ...props}: PickerProps) {
  const {appRef, callTool, setStatusMsg, status, breakline, returnAfterSave, setup} = props;
  const apiActive = settings.provider === 'openai' && !!settings.api;
  const [selected, setSelected] = useState<ReaderWriterProvider>(breakline || !settings.revision ? 'openai' : settings.provider);
  const apiView = selected === 'openai';
  const platform: PlatformWriter = selected === 'antigravity' ? 'antigravity' : 'codex';
  const online = platform === 'codex' ? settings.codexOnline : settings.antigravityOnline;
  const [busy, setBusy] = useState<Operation>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [initial] = useState<ReaderApiSettings>(() => ({baseUrl:'', model:'', ...defaultApiParameters, ...settings.api}));
  const [api, setApi] = useState(initial);
  const [clearKey, setClearKey] = useState(false);
  const [enteredKey, setEnteredKey] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const locked = props.disabled || Boolean(busy) || connecting;
  let endpoint = '';
  try { endpoint = writerApiEndpoint(api.baseUrl, 'chat/completions'); } catch { /* Validate on submit. */ }
  const savedKey = settings.hasApiKey && settings.api &&
    writerApiEndpoint(settings.api.baseUrl, 'chat/completions') === endpoint;

  // A closed composer popover stays mounted. Do not leave an unsaved secret in its DOM.
  useEffect(() => {
    const menu = form.current?.closest('[popover]');
    const close = () => {
      if (!menu?.matches(':popover-open') && keyInput.current) {
        keyInput.current.value = '';
        setEnteredKey(false);
        setNotice('');
        setClearKey(false);
      }
    };
    menu?.addEventListener('toggle', close);
    return () => menu?.removeEventListener('toggle', close);
  }, []);

  function edit(patch: Partial<ReaderApiSettings>) {
    if (patch.baseUrl !== undefined) {
      if (keyInput.current) keyInput.current.value = '';
      setClearKey(false);
      setEnteredKey(false);
      setModels([]);
      patch.model = '';
      const provider = serviceOf(patch.baseUrl);
      if (provider === 'gpt' || provider === 'claude') {
        // Leave sampling defaults to models that reject penalties or temperature.
        patch.temperature = patch.topP = patch.frequencyPenalty = patch.presencePenalty = null;
        patch.tokenField = provider === 'gpt' ? 'max_completion_tokens' : 'max_tokens';
        patch.maxTokens = provider === 'gpt' ? null : defaultApiParameters.maxTokens;
      } else if (['gpt', 'claude'].includes(serviceOf(api.baseUrl))) {
        const { temperature, topP, frequencyPenalty, presencePenalty, tokenField, maxTokens } = defaultApiParameters;
        Object.assign(patch, { temperature, topP, frequencyPenalty, presencePenalty, tokenField, maxTokens });
      }
    }
    setApi({...api, ...patch});
    setError('');
    setNotice('');
  }

  useEffect(() => {
    if (!setup || (!busy && !connecting)) return;
    setup.busy(true);
    return () => setup.busy(false);
  }, [setup, busy, connecting]);

  useImperativeHandle(setup?.ref, () => ({
    async save() {
      if (locked) return false;
      if (!apiView && online === false) {
        setError('请先连接 ' + writerLabel(platform) + ' 插件，或选择 API 写手。');
        return false;
      }
      if (!apiView) return (!!settings.revision && settings.provider === platform && !settings.error) || !!(await operate('save', false));
      if (apiActive && !settings.error && api === initial && !clearKey && !keyInput.current?.value) return true;
      return !!(await operate('save'));
    },
  }));

  async function operate(action: Operation, useApi = true, next: PlatformWriter = platform) {
    const app = appRef.current;
    if (locked || !app) return;
    setError('');
    setNotice('');
    setBusy(action);
    try {
      const key = keyInput.current?.value.trim();
      const params = {
        revision: settings.revision,
        ...(useApi ? {api, apiKey:clearKey ? '' : key || undefined} : {}),
      };
      if (useApi) {
        writerApiEndpoint(api.baseUrl, 'chat/completions');
        if (serviceOf(api.baseUrl) !== 'custom' && (!clearKey || setup || action !== 'save') &&
            (clearKey || (!key && !savedKey))) {
          throw new Error('请填写服务商的 API 密钥，再读取模型。');
        }
        if (action !== 'models' && !api.model.trim()) throw new Error('请填写或选择写手模型 ID。');
        const invalid = validateApiParameters(api);
        if (invalid) throw new Error(invalid);
      }
      if (action === 'save') {
        const result = await callTool(breakline ? 'story_app_set_breakline_api' : 'story_app_set_reader_provider', {
          ...params, provider: useApi ? 'openai' : next,
        }, {throwOnError:true});
        if (breakline ? !result?.breaklineSettings?.api : !result?.readerWriterSettings) {
          throw new Error('写手设置未保存，请刷新后重试。');
        }
        if (keyInput.current) keyInput.current.value = '';
        setStatusMsg(breakline ? '已保存破线 API · ' + api.model.trim()
          : useApi ? '已启用 API 写手 · ' + api.model.trim() : '已切换到 ' + writerLabel(next) + ' 写手。');
        returnAfterSave?.();
        return true;
      }
      const actionName = breakline ? 'story_app_probe_breakline_api' : 'story_app_probe_reader_api';
      const reply = await callAppTool(app, actionName, {...params, probe:action}, {timeout:65_000});
      if (reply.isError) throw new Error(reply.content?.find(c => c.type === 'text')?.text || '无法连接写手 API。');
      const result = reply.structuredContent as {ok?: boolean; models?: string[]} | undefined;
      if (action === 'models' && result?.models?.length) setModels(result.models);
      else if (action === 'chat' && result?.ok) setNotice('测试成功，模型已回复。');
      else throw new Error('写手 API 未返回有效结果。');
    } catch (e) {
      setError(e instanceof Error ? e.message : '写手设置操作失败，请重试。');
    } finally { setBusy(undefined); }
  }

  const warning = settings.error && <div role="alert">{settings.error}</div>;
  const feedback = error ? <div role="alert">{error}</div> : notice && <div role="status">{notice}</div>;
  return <div ref={form} className="reader-writer-picker">
    {!breakline && <label className="reader-field writer-provider"><span>正文写手</span>
      <select className="input composer-tool-select" aria-label="正文写手" disabled={locked}
        value={selected} onChange={event => {
          const next = event.target.value as ReaderWriterProvider;
          setSelected(next);
          setError('');
          setNotice('');
          if (next !== 'openai' && (next === 'codex' ? settings.codexOnline : settings.antigravityOnline) !== false &&
              (settings.provider !== next || !settings.revision)) void operate('save',false,next);
        }}>
        <option value="openai">OpenAI 兼容 API</option>
        <option value="codex">
          {settings.codexOnline === undefined ? 'Codex（本机）' : settings.codexOnline ? 'Codex · 已连接' : 'Codex · 未连接'}
        </option>
        {settings.antigravityOnline !== undefined && <option value="antigravity">
          Antigravity · {settings.antigravityOnline ? '已连接' : '未连接'}
        </option>}
      </select>
    </label>}
    {warning}
    {!apiView ? <>
      {(settings.error || error) && online !== false && <button className="btn" type="button" disabled={locked}
        onClick={() => void operate('save', false)}>重新启用 {writerLabel(platform)}</button>}
      {feedback}
      {busy === 'save' ? <p role="status">正在启用 {writerLabel(platform)}…</p>
        : online === false || connecting || (settings.provider !== platform && !error) ?
          <PluginConnection key={platform} platform={platform} appRef={appRef} disabled={locked} online={!!online}
            setBusy={setConnecting} activate={()=>operate('save',false,platform)} />
        : settings.provider === platform && <CodexWriterControls {...props} key={platform}
            platform={platform} writerRevision={settings.revision} setupBusy={setup?.busy} disabled={locked} />}
    </> : <div className="writer-api">
      {(!breakline || apiActive) && <div className="writer-api-current" role="status">{breakline
        ? '已保存破线 API · ' + settings.api?.model
        : apiActive ? '已启用 · ' + settings.api?.model : setup ? '在下方填写 API 地址、密钥和模型。' : settings.provider === 'openai' ? '填写地址和模型，保存后即可使用。' : '保存后切换到 API，当前仍用 ' + writerLabel(settings.provider) + '。'}</div>}
      <ApiAddress value={api.baseUrl} disabled={locked} change={baseUrl => edit({ baseUrl })} />
      {endpoint && <div className="writer-api-hint" title={endpoint}>
        请求路径 {new URL(endpoint).pathname}
        {endpoint.startsWith('http:') && !['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname) &&
          <div className="writer-api-caution">HTTP 会明文传输密钥和剧情，请仅在可信网络使用。</div>}
      </div>}
      <div className="writer-api-field">
        <div className="writer-api-line"><span>API 密钥</span>
          {savedKey && <button className="writer-key-toggle" type="button" disabled={locked} onClick={() => {
            if (keyInput.current) keyInput.current.value = '';
            setEnteredKey(false);
            setClearKey(!clearKey); setModels([]); edit({});
          }}>{clearKey ? '撤销移除' : '移除密钥'}</button>}
        </div>
        <input ref={keyInput} type="password" className="input" aria-label="API 密钥" autoComplete="new-password"
          spellCheck={false} disabled={locked || clearKey} maxLength={4096}
          placeholder={clearKey ? '保存后移除' : savedKey ? '已保存，留空沿用' :
            serviceOf(api.baseUrl) === 'custom' ? '无需密钥的本地服务可留空' : '填写服务商的 API 密钥'}
          onChange={e => { setEnteredKey(!!e.target.value.trim()); setModels([]); setNotice(''); setError(''); }} />
        {settings.hasApiKey && !savedKey && <div className="writer-api-hint">新地址不会使用已存密钥。</div>}
      </div>
      <ApiModel value={api.model} change={model => edit({model})} models={models}
        loading={busy === 'models'} canLoad={!!endpoint} disabled={locked}
        keyReady={enteredKey || (!!savedKey && !clearKey)} needsKey={serviceOf(api.baseUrl) !== 'custom'}
        load={() => void operate('models')} clear={() => setModels([])} />
      {feedback}
      <WriterApiParameters api={api} disabled={locked} edit={edit} />
      <div className="writer-api-hint">每轮将角色卡、预设、世界书、历史、状态和行动发给所填服务。测试只发一句短消息，可能计费。</div>
      <div className="writer-api-actions">
        <button type="button" className="btn" disabled={locked} onClick={() => void operate('chat')}>
          {busy === 'chat' ? '测试中…' : '测试对话'}</button>
        {!setup && <button type="button" className="btn btn-primary" disabled={locked} onClick={() => void operate('save')}>
          {busy === 'save' ? '保存中…' : returnAfterSave ? '保存并返回正文' : breakline ? '保存破线 API'
            : apiActive ? '保存设置' : '保存并启用 API'}</button>}
      </div>
      {apiActive && status && <div className="codex-writer-detail">{writerProgress(status)}
        {status.tokens ? ' · ' + status.tokens.toLocaleString() + ' token' : ''}</div>}
    </div>}
  </div>;
}
