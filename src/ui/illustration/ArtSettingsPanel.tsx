// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { isReaderPhone } from '../companion-client';
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ApiAddress, ApiModel } from '../reader/ApiConnection';
import { serviceOf } from '../../core/api-services';
import type { ArtModels } from '../../core/novelai';
import type { SetupForm } from '../reader/welcome/setup-form';
import { defaultBuilderInstruction, defaultInstruction, type ArtScope, painters, type ArtProfile, type ArtSettings, type Painter, type ScriptEntry, type ScriptMode } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { ReaderIcon } from '../ReaderMenu';
import { artError, artRequest, withComfyDefaults } from './client';
import { WardrobePanel } from './WardrobePanel';
import { ImageLibrary } from './ImageLibrary';
import './illustration.css';
import { NovelOptions } from './NovelOptions';
import { ComfyWorkflowPicker } from './ComfyWorkflowPicker';

type Keys = Partial<Record<'planner' | 'novelai', string>>;
const flags = { default: '使用默认密钥', tavern: '已配置', none: '未配置' };

const pages = [['settings', '生图参数'], ['character', '角色生图档案'], ['outfit', '服装生图档案'], ['gallery', '生图图库']] as const;

function SequencePreview({ app, mode, count }: { app: AppRpcClient; mode: ScriptMode; count: number }) {
  const [entries, setEntries] = useState<ScriptEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const label = mode === 'builder' ? '生图建档' : '获取生图提示词';
  if (!count) return <details className="art-sequence">
    <summary>{label} · 默认指令</summary>
    <textarea aria-label={label + '默认指令'} readOnly rows={4}
      value={mode === 'builder' ? defaultBuilderInstruction : defaultInstruction} />
  </details>;
  const roles = { system: '系统', user: '用户', assistant: '助手' };
  const selected = entries[index];
  async function read() {
    setError('');
    setIndex(0);
    try { setEntries(await artRequest<ScriptEntry[]>(app, { op: 'sequence', mode })); }
    catch (e) { setEntries([]); setError(artError(e)); }
  }
  return <details className="art-sequence" onToggle={e => { if (e.currentTarget.open) void read(); }}>
    <summary>{label} · 默认编排 {entries.length || count} 条</summary>
    {error ? <span role="alert" className="art-alert">{error}</span> : !selected ? '读取中…' : <>
      <select aria-label={label + '条目'} value={index} onChange={e => setIndex(Number(e.target.value))}>
        {entries.map((entry, i) => <option key={i} value={i}>{i + 1}. {entry.title} · {roles[entry.role]}</option>)}
      </select>
      <textarea aria-label={label + '原文'} readOnly rows={7} value={selected.content} spellCheck={false} />
    </>}
  </details>;
}

// API设置 uses this same form without the save-specific archive pages.
export function ArtSettingsPanel({ app, scope, showArchive, setup }: {
  app: AppRpcClient; scope?: ArtScope; showArchive?: boolean; setup?: SetupForm;
}) {
  const phone = isReaderPhone();
  const form = useRef<HTMLFormElement>(null);
  const [page, setPage] = useState<typeof pages[number][0]>(showArchive ? 'character' : 'settings');
  const [profile, setProfile] = useState<ArtProfile>();
  const [draft, setDraft] = useState<ArtSettings>();
  const [keys, setKeys] = useState<Keys>({});
  const [models, setModels] = useState<string[]>([]);
  const [pending, setPending] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [pickerKey, setPickerKey] = useState(0);
  function adopt(value: ArtProfile) {
    if (!value.settings.comfyui) throw new Error('酒馆后台仍是旧版本，请重启酒馆服务后再打开生图设置。');
    const loaded = withComfyDefaults(value);
    setProfile(loaded);
    const fresh = setup && loaded.inherited && loaded.keys.planner === 'none';
    setDraft(fresh ? { ...loaded.settings, planner: { ...loaded.settings.planner, baseUrl: '', model: '' } } : loaded.settings);
    setKeys({});
  }
  useEffect(() => {
    if (phone) return;
    let current = true;
    void artRequest<ArtProfile>(app, { op: 'settings' }).then(value => { if (current) adopt(value); })
      .catch(e => { if (current) setError(artError(e)); });
    return () => { current = false; };
  }, [app, retry, phone]);
  useEffect(() => {
    if (!setup || !pending) return;
    setup.busy(true);
    return () => setup.busy(false);
  }, [setup, pending]);
  useImperativeHandle(setup?.ref, () => ({
    async save() {
      if (!draft || !profile || pending || !form.current?.reportValidity()) return false;
      if (serviceOf(draft.planner.baseUrl) !== 'custom' && !hasPlannerKey) {
        setError('请填写提示词模型的密钥，再获取模型。');
        return false;
      }
      if (!draft.planner.model.trim()) {
        setError('请先选择或填写提示词模型。');
        return false;
      }
      if (draft.painter === 'comfyui' && !draft.comfyui.illustration) {
        setError('请检测并选择正文插图工作流，或先关闭生图，稍后再设置。');
        return false;
      }
      if (draft.painter === 'novelai' && !keys.novelai?.trim() &&
          (keys.novelai === '' || profile.keys.novelai === 'none' ||
           draft.novelai.baseUrl.replace(/\/+$/, '') !== profile.settings.novelai.baseUrl.replace(/\/+$/, ''))) {
        setError('请填写 NovelAI 密钥，或选择本机 ComfyUI。');
        return false;
      }
      return !dirty || !!(await submit('save'));
    },
  }));
  const nav = scope && <nav className="art-switch art-pages" aria-label="生图设置分页">
    {pages.filter(([key]) => !phone || key !== 'settings').map(([key, name]) => <button key={key} type="button" disabled={!!pending}
      aria-pressed={page === key} onClick={() => setPage(key)}>{name}</button>)}
  </nav>;
  if (scope && page !== 'settings') return <div className="art-ui art-settings art-archive">
    {nav}
    {phone && <small>在楼层底部点生图建档、获取生图提示词，再点正文中的生图。接口和模型在电脑端设置。</small>}
    {page === 'gallery'
      ? <ImageLibrary key={JSON.stringify([scope.cardId, scope.chatSlot])} app={app} scope={scope} />
      : <WardrobePanel key={JSON.stringify([scope.cardId, scope.chatSlot, page])} kind={page} app={app} scope={scope} />}
  </div>;
  if (!profile || !draft) return <div className="art-ui art-settings">{error ? <>
    <p role="alert">{error}</p><button type="button" onClick={() => { setError(''); setRetry(n => n + 1); }}>重试</button>
  </> : '正在读取生图设置…'}</div>;

  const settings = draft;
  const channel = settings.painter;
  const saved = profile;
  const plan = settings.planner;
  const hasPlannerKey = keys.planner !== undefined ? !!keys.planner.trim() : saved.keys.planner !== 'none' &&
    plan.baseUrl.trim().replace(/\/+$/, '') === saved.settings.planner.baseUrl.replace(/\/+$/, '');
  const useDefault = plan.source !== 'custom';
  const hasSequence = useDefault && saved.sequences.prompt > 0;
  const busy = !!pending;
  const dirty = settings !== saved.settings || Object.keys(keys).length > 0;
  function edit(patch: Partial<ArtSettings>) {
    setError('');
    setStatus('');
    setDraft({ ...settings, ...patch });
  }
  function planner(patch: Partial<ArtSettings['planner']>) {
    if ('baseUrl' in patch) {
      setModels([]);
      setKeys(previous => { const next = { ...previous }; delete next.planner; return next; });
    }
    edit({ planner: { ...settings.planner, ...patch } });
  }
  function novel(patch: Partial<ArtSettings['novelai']>) {
    if ('baseUrl' in patch) setKeys(previous => { const next = { ...previous }; delete next.novelai; return next; });
    edit({ novelai: { ...settings.novelai, ...patch } });
  }
  function credential(name: 'planner' | 'novelai') {
    const changedUrl = settings[name].baseUrl.trim().replace(/\/+$/, '') !== saved.settings[name].baseUrl.replace(/\/+$/, '');
    const origin = saved.keys[name] === 'none' ? (name === 'planner' ? '填写模型密钥，免密服务可留空' : '填写 NovelAI 密钥')
      : changedUrl ? '地址已更改，请重新填写' : flags[saved.keys[name]] ?? flags.default;
    const change = (value?: string) => {
      const next = { ...keys };
      if (value === undefined) delete next[name];
      else next[name] = value;
      setKeys(next);
      if (name === 'planner') setModels([]);
      setStatus('');
      setError('');
    };
    return <div className="art-key">
      <label>{name === 'planner' ? '模型密钥' : 'NovelAI 密钥'}
        <input type="password" autoComplete="new-password" maxLength={4096} value={keys[name] ?? ''}
          onChange={e => change(e.target.value || undefined)}
          placeholder={keys[name] === '' ? '保存后停用此密钥' : origin} />
      </label>
      {keys[name] !== undefined ? <button type="button" onClick={() => change()}>撤销</button> :
        !changedUrl && saved.keys[name] !== 'none' && <button type="button" onClick={() => change('')}>停用</button>}
    </div>;
  }

  async function submit(op: 'save' | 'models' | 'reset') {
    if (busy) return;
    if (op === 'reset' && !window.confirm('恢复默认生图设置？自定义参数和密钥将被清除，已有插图、插图位置、角色和服装档案都会保留。')) return;
    // Let the service supply its own default identifier, including when a reader
    // started before this page was updated is still running.
    const params = useDefault ? { ...settings, planner: { ...plan, source: undefined } } : settings;
    setPending(op);
    setStatus('');
    setError('');
    try {
      if (op === 'models') {
        if (serviceOf(plan.baseUrl) !== 'custom' && !hasPlannerKey) throw new Error('请先填写模型密钥。');
        const result = await artRequest<ArtModels>(app, {
          op: 'catalog', name: 'planner', baseUrl: plan.baseUrl, key: keys.planner,
        });
        setModels(result.models);
      } else {
        const value = await artRequest<ArtProfile>(app, op === 'reset' ? { op } : { op, settings: params, keys });
        adopt(value);
        if (op === 'reset') setPickerKey(k => k + 1);
        setModels([]);
        setStatus(op === 'reset' ? '已恢复默认生图设置。' : '生图设置已保存。');
        return true;
      }
    } catch (e) { setError(artError(e)); }
    finally { setPending(''); }
  }

  const style = settings[channel];
  const styleFields = ['prefix', 'suffix', 'negative'] as const;
  return <form ref={form} className="art-ui art-settings" autoComplete="off"
    onSubmit={e => { e.preventDefault(); if (!setup) void submit('save'); }}>
    {nav}
    <fieldset disabled={busy}>
      <section>
        <div className="art-row"><h3><i>01</i>提示词模型</h3></div>
        <div className="art-grid">
          <ApiAddress planner value={plan.baseUrl} change={baseUrl => planner({ baseUrl, model: '' })} />
          {credential('planner')}
          <label>{hasSequence ? '插图数量上限' : '每次提取'}<select value={plan.count} onChange={e => planner({ count: Number(e.target.value) })}>
            <option value="0">{hasSequence ? '自动 · 按默认编排' : '自动 · 按篇幅取景'}</option>
            {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n} 处插图</option>)}
          </select></label>
          <ApiModel planner models={models} value={plan.model} change={model => planner({model})} clear={() => setModels([])}
            canLoad={!!plan.baseUrl.trim()} keyReady={hasPlannerKey} needsKey={serviceOf(plan.baseUrl) !== 'custom'}
            loading={pending === 'models'} load={() => void submit('models')} />
        </div>
        {!setup && <>
        <label>提示词来源<select value={useDefault ? 'default' : 'custom'} onChange={e => planner({ source: e.target.value as typeof plan.source })}>
          <option value="default">默认</option>
          <option value="custom">自定义指令</option>
        </select></label>
        {useDefault ? <>
          <small>点击楼层底部的「生图建档」会读取本楼正文和已启用的角色名单。点击角色姓名旁的「生图建档」只会读取该角色的资料。展开下方条目可查看默认提示词。</small>
          <SequencePreview app={app} mode="builder" count={saved.sequences.builder} />
          <SequencePreview app={app} mode="prompt" count={saved.sequences.prompt} />
        </> : <>
        <details>
          <summary>取景指令</summary>
          <textarea rows={4} aria-label="取景指令" value={plan.instruction} required maxLength={8000} onChange={e => planner({ instruction: e.target.value })} />
          <button type="button" className="art-flat" onClick={() => planner({ instruction: defaultInstruction })}>恢复默认指令</button>
        </details>
        <details>
          <summary>生图建档指令</summary>
          <textarea rows={4} aria-label="生图建档指令" value={plan.builderInstruction} required maxLength={8000}
            onChange={e => planner({ builderInstruction: e.target.value })} />
          <button type="button" className="art-flat" onClick={() => planner({ builderInstruction: defaultBuilderInstruction })}>恢复默认生图建档指令</button>
        </details>
        <small>楼层操作会附上本楼正文、场景和已启用的角色及服装名称。在角色资料库点「生图建档」只附上所选角色的资料。</small>
        </>}
        <small>楼层的「生图建档」提取人物外貌和服装，也可以在角色姓名旁单独点「生图建档」。「获取生图提示词」把生图按钮插入正文，点击后直接出图。</small>
        </>}
      </section>
      <section>
        <div className="art-row">
          <h3><i>02</i>出图渠道</h3>
          <div className="art-switch" role="group" aria-label="默认出图渠道">{Object.entries(painters).map(([id, name]) =>
            <button key={id} type="button" aria-pressed={id === channel}
              onClick={() => edit({ painter: id as Painter })}>{name}</button>)}</div>
        </div>
        {channel === 'novelai' ?
          <NovelOptions app={app} value={settings.novelai} change={novel} apiKey={keys.novelai}
            credential={credential('novelai')} pending={pending} setPending={setPending} />
          : <ComfyWorkflowPicker key={pickerKey} app={app} settings={settings} edit={edit}
          pending={pending} setPending={setPending} />}
        {!setup && channel === 'comfyui' && <div className="art-grid" key={channel}>
          <div className="art-row art-wide">
            <strong>出图提示词</strong>
            <button type="button" className="art-flat"
              disabled={styleFields.every(field => style[field] === saved.comfyDefaults[field])}
              onClick={() => edit({ comfyui: { ...settings.comfyui, ...saved.comfyDefaults } })}>
              恢复默认提示词
            </button>
          </div>
          {styleFields.map(field =>
            <label key={field} className={field === 'negative' ? 'art-wide' : ''}>
              {{ prefix: '正向前缀', suffix: '正向后缀', negative: '负面提示词' }[field]}
              <textarea value={style[field]} spellCheck={false} rows={5} maxLength={field === 'negative' ? 4000 : 2000}
                onChange={e => edit({ [channel]: { ...style, [field]: e.target.value } })} />
            </label>)}
          <small className="art-wide">前缀和后缀会加到本次正向提示词。新选的工作流有唯一可识别的负面输入时会自动使用这里的负面提示词。可在「负面提示词与种子」里手动指定节点或选「沿用工作流」。</small>
        </div>}
      </section>
    </fieldset>
    <footer className="art-footer">
      {error ? <div className="art-alert" role="alert">{error}</div> : status && <div className="art-status" role="status">{status}</div>}
      {!setup && <div className="art-row">
        <button type="button" className="art-flat" disabled={busy || (!dirty && profile.inherited)} onClick={() => void submit('reset')}>恢复默认设置</button>
        <small>{dirty ? '有未保存的改动' : profile.inherited ? '使用默认设置' : '自定义设置'}</small>
        <button type="submit" className="art-primary" disabled={busy}><ReaderIcon name="save" />{pending === 'save' ? '保存中…' : '保存设置'}</button>
      </div>}
    </footer>
  </form>;
}
