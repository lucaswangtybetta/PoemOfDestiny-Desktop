import React, { useState } from 'react';
import type { ArtSettings, ComfyInspection, ComfyLibrary, ComfySelection, ComfyUse } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { artError, artRequest } from './client';
import './comfy-workflows.css';

const purposes = { illustration: '正文插图', avatar: '角色头像' };
const nameOf = (path: string) => path.split('/').at(-1)!.replace(/\.json$/i, '');
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
function inputName(label: string) {
  return label.replace(/^CLIPTextEncode /, '文本编码 ').replace(/ · text$/, '');
}

function suggested(info: ComfyInspection) {
  const positive = info.texts.filter(t => t.role === 'positive');
  const possible = positive.length ? positive : info.texts.filter(t => t.role !== 'negative');
  return possible.length === 1 ? possible[0].id : '';
}

function suggestedNegative(info: ComfyInspection, positive: string) {
  const matches = info.texts.filter(t => t.id !== positive && t.role === 'negative');
  return matches.length === 1 ? matches[0].id : undefined;
}

export function ComfyWorkflowPicker({ app, settings, edit, pending, setPending }: {
  app: AppRpcClient; settings: ArtSettings; edit: (change: Partial<ArtSettings>) => void;
  pending: string; setPending: (name: string) => void;
}) {
  const [addresses, setAddresses] = useState<string[]>([]);
  const [library, setLibrary] = useState<ComfyLibrary>();
  const [info, setInfo] = useState<ComfyInspection>();
  const [use, setUse] = useState<ComfyUse>('illustration');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const config = settings.comfyui;
  const selected = config[use];
  const files = library?.files.filter(file => file.path.toLowerCase().includes(query.trim().toLowerCase()));
  const stale = (value?: ComfySelection) => value && library &&
    !library.files.some(f => f.path === value.path && f.revision === value.revision);
  const active = info && selected?.path === info.path && selected.revision === info.revision && selected.output === info.output
    ? selected : undefined;

  function address(url: string) {
    setLibrary(undefined);
    setInfo(undefined);
    setError('');
    edit({ comfyUrl: url, comfyui: { ...config, illustration: undefined, avatar: undefined } });
  }

  function choose(value: ComfySelection | undefined) {
    edit({ comfyui: { ...config, [use]: value } });
  }

  async function inspect(path: string, output?: string, assign = true) {
    setPending('comfyInspect');
    setError('');
    setInfo(undefined);
    try {
      const result = await artRequest<ComfyInspection>(app, { op: 'comfyInspect', url: settings.comfyUrl, path, output });
      setInfo(result);
      if (!assign || result.issues.length) return;
      const previous = selected?.path === path && selected.revision === result.revision ? selected : undefined;
      const available = (id?: string) => result.texts.some(t => t.id === id);
      const positive = previous && available(previous.positive) ? previous.positive : suggested(result);
      if (positive) choose({
        path, revision: result.revision, output: result.output, positive,
        // Keep an explicit "沿用工作流" when revisiting the same output.
        negative: previous && (available(previous.negative) || previous.output === result.output)
          ? previous.negative : suggestedNegative(result, positive),
        merge: previous?.merge ?? 'replace', seed: previous?.seed ?? 'workflow',
      });
    } catch (e) { setError(artError(e)); }
    finally { setPending(''); }
  }

  async function discover() {
    if (pending) return;
    setPending('comfyDiscover');
    setError('');
    setAddresses([]);
    try {
      const current = settings.comfyUrl.trim();
      const { urls } = await artRequest<{ urls: string[] }>(app, {
        op: 'comfyDiscover', url: /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/i.test(current)
          ? current : undefined,
      });
      if (!urls.length) throw new Error('未发现运行中的 ComfyUI。请启动后再检测，或手动填写本机地址。');
      setAddresses(urls);
      const url = urls[0];
      if (url !== current.replace(/\/$/, '')) address(url);
      await detect(url);
    } catch (e) { setError(artError(e)); }
    finally { setPending(''); }
  }

  async function detect(url = settings.comfyUrl.trim()) {
    if (!url) return discover();
    setPending('comfyList');
    setError('');
    setQuery('');
    setLibrary(undefined);
    setInfo(undefined);
    try {
      const result = await artRequest<ComfyLibrary>(app, {
        op: 'comfyList', url, discover: false,
      });
      const changed = result.url !== settings.comfyUrl.replace(/\/$/, '');
      if (changed) address(result.url);
      setLibrary(result);
      if (!changed && selected && result.files.some(f => f.path === selected.path && f.revision === selected.revision))
        await inspect(selected.path, selected.output, false);
    } catch (e) { setError(artError(e)); }
    finally { setPending(''); }
  }

  function switchUse(next: ComfyUse) {
    setUse(next);
    setInfo(undefined);
    setError('');
    setQuery('');
    const saved = config[next];
    if (saved && library?.files.some(f => f.path === saved.path && f.revision === saved.revision))
      void inspect(saved.path, saved.output, false);
  }

  function update(patch: Partial<ComfySelection>) {
    if (!info) return;
    const value: ComfySelection = { path: info.path, revision: info.revision, output: info.output,
      positive: '', seed: 'workflow', merge: 'replace', ...active, ...patch };
    if (!active || value.negative === value.positive) value.negative = suggestedNegative(info, value.positive);
    choose(value);
  }

  return <div className="art-comfy">
    <div className="art-key">
      <label>本机 ComfyUI 地址<input type="url" value={settings.comfyUrl} maxLength={600}
        onChange={e => { setAddresses([]); address(e.target.value); }} placeholder="检测地址或手动填写"
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void detect(); } }} /></label>
      <button type="button" onClick={() => void discover()}>{pending === 'comfyDiscover' ? '检测中…' : '检测地址'}</button>
    </div>
    {addresses.length > 1 && <label>可用的 ComfyUI 服务
      <select value={settings.comfyUrl.replace(/\/$/, '')} onChange={e => {
        const url = e.target.value;
        address(url);
        void detect(url);
      }}>{addresses.map(url => <option key={url} value={url}>{url}</option>)}</select>
    </label>}
    <div className="art-row cw-detection">
      <small role="status">{addresses.length ? '已检测到 ' + addresses.length + ' 个本机服务' :
        '可自动查找本机地址并读取工作流。'}</small>
      <button type="button" disabled={!settings.comfyUrl.trim()} onClick={() => void detect()}>
        {pending === 'comfyList' ? '正在检测…' : '检测工作流'}</button>
    </div>
    <div className="cw-uses" role="group" aria-label="工作流用途">
      {(['illustration', 'avatar'] as const).map(id => {
        const value = config[id];
        return <button type="button" key={id} aria-pressed={use === id} onClick={() => switchUse(id)}
          title={value?.path} aria-label={purposes[id]}>
          <span>{purposes[id]}{stale(value) && <em>请重新选择</em>}</span>
          <strong>{value ? nameOf(value.path) + ' · #' + value.output : id === 'avatar' ? '跟随正文插图' : '尚未选择'}</strong>
        </button>;
      })}
    </div>
    {selected && <div className="art-row cw-selected">
      <small>{selected.path} · 输出 #{selected.output}</small>
      <button type="button" className="art-flat" onClick={() => { choose(undefined); setInfo(undefined); setError(''); }}>
        {use === 'avatar' ? '改为跟随正文' : '取消选择'}
      </button>
    </div>}
    {stale(selected) && <small className="art-alert" role="alert">原文件已修改或无法读取，{purposes[use]}暂不可用。请在列表中重新选择并保存。</small>}
    {error && <div className="art-alert" role="alert">{error}</div>}
    {!library && <small role="status">{pending === 'comfyList' ? '正在读取本机保存的工作流…' :
      '请先启动 ComfyUI。检测不会生成图片，也不会改动原文件。'}</small>}
    {library && <>
      <div className="cw-result" role="status">
        <strong>已连接</strong><span>共 {library.total} 个工作流 · 图片 {library.files.length} 个</span>
        {library.total > library.files.length + library.skipped && <span>已隐藏 {library.total - library.files.length - library.skipped} 个无图片输出的工作流</span>}
        {library.skipped > 0 && <span>有 {library.skipped} 个文件无法读取</span>}
      </div>
      {!library.files.length ? <small>没有可选的图片工作流。请在 ComfyUI 中保存带有「保存图片」或「预览图片」节点的工作流，再点「检测工作流」。</small> :
      <div className="cw-browser">
        <div className="cw-files">
          <input type="search" aria-label="搜索工作流" placeholder="搜索名称或文件夹" value={query}
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
            onChange={e => setQuery(e.target.value)} />
          <div className="cw-list" role="group" aria-label="本机图片工作流">
            {!files?.length && <small>没有匹配的工作流</small>}
            {files?.map((file, i) => {
              const folder = folderOf(file.path);
              const heading = !i ? !!folder : folder !== folderOf(files[i - 1].path);
              return <React.Fragment key={file.path}>
                {heading && <small className="cw-folder">{folder || '根目录'}</small>}
                <button type="button" aria-pressed={file.path === info?.path}
                  title={file.path} onClick={() => void inspect(file.path, file.path === selected?.path && file.revision === selected.revision ? selected.output : undefined)}>
                  <span>{nameOf(file.path)}</span>
                  <small>{file.outputs} 个输出</small>
                </button>
              </React.Fragment>;
            })}
          </div>
        </div>
        <div className="cw-detail">
          {!info ? <div className="cw-empty">
            <strong>{pending === 'comfyInspect' ? '正在核对节点和模型…' : '为' + purposes[use] + '选择工作流'}</strong>
            <small>点击列表中的工作流，确认提示词和图片输出后保存设置。模型、LoRA 和尺寸沿用原工作流。</small>
          </div> : <>
            <div className="cw-heading"><strong>{nameOf(info.path)}</strong>
              <small>{info.format === 'editor' ? '普通工作流' : 'API 格式'} · {info.models} 个模型引用</small>
            </div>
            <label>图片输出<select value={info.output} onChange={e => void inspect(info.path, e.target.value)}>
              {info.outputs.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></label>
            {!!info.issues.length ? <div className="art-alert" role="alert">
              {info.issues.map(issue => <div key={issue}>{issue}</div>)}<small>请修复后重新检测，或选择其他输出。</small>
            </div> : <>
              <label>正向提示词<select value={active?.positive ?? ''} onChange={e => update({ positive: e.target.value })}>
                {!active && <option value="" disabled>请选择接收提示词的节点</option>}
                {info.texts.map(t => <option value={t.id} key={t.id}>{inputName(t.label)}{t.role === 'positive' ? ' · 正向' : ''}</option>)}
              </select></label>
              {active ? <>
                <label>写入方式<select value={active.merge} onChange={e => update({ merge: e.target.value as ComfySelection['merge'] })}>
                  <option value="replace">替换为本次提示词</option>
                  <option value="append">追加到原提示词之后</option>
                  <option value="prepend">放在原提示词之前</option>
                </select></label>
                <details className="cw-advanced">
                  <summary>负面提示词与种子 · {active.negative ? '使用酒馆反向词' : '沿用工作流反向词'}</summary>
                  <label>负面提示词节点<select value={active.negative ?? ''} onChange={e => update({ negative: e.target.value || undefined })}>
                    <option value="">沿用工作流</option>
                    {info.texts.filter(t => t.id !== active.positive).map(t =>
                      <option key={t.id} value={t.id}>{inputName(t.label)}{t.role === 'negative' ? ' · 负向' : ''}</option>)}
                  </select></label>
                  {info.seeds ? <label>种子模式<select value={active.seed} onChange={e => update({ seed: e.target.value as ComfySelection['seed'] })}>
                    <option value="workflow">沿用工作流设置</option>
                    <option value="random">每次随机</option>
                    <option value="fixed">固定为保存时的值</option>
                  </select></label> : <small>种子由工作流控制，保留现有连线。</small>}
                </details>
                <small className="art-status">已选作{purposes[use]} · 只运行所选输出需要的节点</small>
              </> : <small>选择正向提示词后才能使用此工作流。</small>}
            </>}
          </>}
        </div>
      </div>}
    </>}
  </div>;
}
