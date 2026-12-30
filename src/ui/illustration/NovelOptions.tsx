import React, { useEffect, useState } from 'react';
import type { ArtSettings } from '../../core/floor-art';
import {
  isNovelOfficial, modelTitle, novelModelIds, novelSamplers, schedules, v5Medium, type ArtModels,
} from '../../core/novelai';
import type { AppRpcClient } from '../app-rpc';
import { artError, artRequest } from './client';
import './novel-options.css';

type Options = ArtSettings['novelai'];
const sizes = [[832, 1216, '竖幅'], [1024, 1024, '方形'], [1216, 832, '横幅']] as const;
const presetNames = { karras: 'Karras', native: 'Native', exponential: 'Exponential', polyexponential: 'Polyexponential' };

export function NovelOptions({ app, value, change, apiKey, pending, setPending, credential }: {
  app: AppRpcClient; value: Options; change: (patch: Partial<Options>) => void;
  apiKey?: string; pending: string; setPending: (op: string) => void; credential: React.ReactNode;
}) {
  const [catalog, setCatalog] = useState<ArtModels>();
  const [manual, setManual] = useState(!novelModelIds.includes(value.model));
  const [error, setError] = useState('');
  const medium = value.model === v5Medium;
  const v5 = value.model.startsWith('nai-diffusion-5-');
  const official = isNovelOfficial(value.baseUrl);
  const models = catalog?.models ?? novelModelIds;
  const sampler = medium ? 'k_euler_ancestral' :
    novelSamplers.find(([, title]) => value.sampler.toLowerCase() === title.toLowerCase())?.[0] ?? value.sampler;

  useEffect(() => { setCatalog(undefined); setError(''); }, [value.baseUrl, apiKey]);

  async function read() {
    if (pending) return;
    setError('');
    setPending('novelModels');
    try {
      const result = await artRequest<ArtModels>(app, { op: 'catalog', name: 'novelai',
        baseUrl: value.baseUrl, key: official ? undefined : apiKey });
      setCatalog(result);
      setManual(false);
    } catch (e) { setError(artError(e)); }
    finally { setPending(''); }
  }
  const numeric = (field: 'width' | 'height' | 'steps' | 'promptGuidance' | 'promptGuidanceRescale' | 'seed',
    title: string, min: number, max: number, step: number) => {
    const fixed = medium && (field === 'steps' || field === 'promptGuidanceRescale');
    return <label>{title}<input type="number" min={min} max={max} step={step}
      required={field !== 'seed'} disabled={fixed} value={fixed ? (field === 'steps' ? 14 : 0) : value[field] ?? ''}
      placeholder={field === 'seed' ? '随机' : ''} onChange={e =>
        change({ [field]: e.target.value === '' && field === 'seed' ? null : Number(e.target.value) })} /></label>;
  };
  return <div className="art-novel">
    <div className="art-grid">
      <label>NovelAI 地址<input type="url" required maxLength={600} value={value.baseUrl}
        onChange={e => change({ baseUrl: e.target.value })} /></label>
      {credential}
    </div>
    <div className="art-row">
      <small role="status">{catalog ? (catalog.source === 'official' ? '已读取官方公开目录' :
        catalog.source === 'service' ? '已读取服务商目录' : '官方目录暂不可用，已切换到内置列表') +
        ' · ' + models.length + ' 个选项' : official ? '可读取官方模型目录，实际权限以账号为准。' :
          '自定义服务可读取模型列表，也可手动填写。'}</small>
      <button type="button" disabled={!value.baseUrl.trim()} onClick={() => void read()}>
        {pending === 'novelModels' ? '正在读取…' : '读取绘图模型'}</button>
    </div>
    {error && <small role="alert" className="art-alert">{error}</small>}
    <div className="art-key">
      <label>绘图模型{manual ?
        <input required aria-label="绘图模型" maxLength={120} value={value.model} onChange={e => change({ model: e.target.value })} /> :
        <select required aria-label="绘图模型" value={value.model} onChange={e => change({ model: e.target.value })}>
          {!models.includes(value.model) && <option value={value.model}>{value.model || '请选择模型'}（当前填写）</option>}
          {models.map(id => <option value={id} key={id}>{modelTitle(id)}</option>)}
        </select>}
      </label>
      <button type="button" onClick={() => setManual(!manual)}>{manual ? '从列表选择' : '手动填写'}</button>
    </div>
    {medium && <small>中档固定使用 14 步、Euler Ancestral 和默认负面设置。切回高档会恢复原来的参数。</small>}
    <div className="nai-sizes" role="group" aria-label="常用画幅">
      {sizes.map(([width, height, title]) => <button type="button" key={title}
        aria-pressed={value.width === width && value.height === height} onClick={() => change({width, height})}>
        {title}<small>{width} × {height}</small>
      </button>)}
    </div>
    <details className="nai-advanced">
      <summary>绘图参数 · {value.width} × {value.height} · {medium ? 14 : value.steps} 步</summary>
      <div className="art-grid">
        <label>采样器<select aria-label="采样器" disabled={medium} value={sampler} onChange={e => change({ sampler: e.target.value })}>
          {!novelSamplers.some(([id]) => id === sampler) && <option value={sampler}>{sampler}</option>}
          {novelSamplers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>噪声调度<select aria-label="噪声调度" disabled={medium} value={medium ? 'karras' : value.noiseSchedule ?? 'karras'}
          onChange={e => change({ noiseSchedule: e.target.value as Options['noiseSchedule'] })}>
          {schedules.map(id => <option key={id} value={id}>{presetNames[id]}</option>)}
        </select></label>
        {numeric('width', '宽度', 64, 2048, 64)}
        {numeric('height', '高度', 64, 2048, 64)}
        {numeric('steps', '步数', 1, 50, 1)}
        {numeric('seed', '种子', 0, 4294967295, 1)}
        {numeric('promptGuidance', '引导强度', 0.1, 30, 0.1)}
        {numeric('promptGuidanceRescale', '引导重缩放', 0, 1, 0.01)}
        <label>品质词<select aria-label="品质词" value={!value.addQualityTags ? 'none' : v5 && value.lightQuality ? 'light' : 'standard'}
          onChange={e => change({ addQualityTags: e.target.value !== 'none', lightQuality: e.target.value === 'light' })}>
          <option value="standard">标准</option>{v5 && <option value="light">轻量</option>}<option value="none">关闭</option>
        </select></label>
        <div className="art-tools">
          <label><input type="checkbox" checked={value.decrisper} onChange={e => change({ decrisper: e.target.checked })} />动态阈值</label>
          {v5 && <label><input type="checkbox" checked={!!value.furry} onChange={e => change({ furry: e.target.checked })} />Furry 模式</label>}
        </div>
        <label>正向前缀<textarea rows={2} maxLength={2000} value={value.prefix} onChange={e => change({ prefix: e.target.value })} /></label>
        <label>正向后缀<textarea rows={2} maxLength={2000} value={value.suffix} onChange={e => change({ suffix: e.target.value })} /></label>
        <label className="art-wide">负面提示词<textarea rows={3} disabled={medium} maxLength={4000}
          value={medium ? '' : value.negative} onChange={e => change({ negative: e.target.value })} /></label>
      </div>
    </details>
    <small>宽高按 64 的倍数填写。读取目录不会出图，实际生成可能消耗账户额度。</small>
  </div>;
}
