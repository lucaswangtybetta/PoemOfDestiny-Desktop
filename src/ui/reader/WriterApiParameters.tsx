import React, { useState } from 'react';
import {
  defaultApiParameters, maxReplyCount, standardContextLimit,
  type WriterApiParameters as ApiParameters,
} from '../../core/reader-writer';

type Props = { api: ApiParameters; disabled: boolean; edit: (patch: Partial<ApiParameters>) => void };
const sampling = [
  ['temperature', '温度', 0, 2],
  ['frequencyPenalty', '频率惩罚', -2, 2],
  ['presencePenalty', '存在惩罚', -2, 2],
  ['topP', 'Top P', 0, 1],
] as const;
const compact = (n: number | null) => !n ? '默认' : n % 10000 ? n.toLocaleString() : n / 10000 + ' 万';

export function WriterApiParameters({api, disabled, edit}: Props) {
  const limit = api.contextUnlocked ? Math.max(defaultApiParameters.contextTokens, api.contextTokens) : standardContextLimit;
  const [editing, setEditing] = useState<string>();
  // Avoid inserting trailing zeros while someone types a decimal or a minus sign.
  function displayNumber(key: typeof sampling[number][0]) {
    const value = api[key];
    if (value == null) return '';
    return editing === key || Number(value.toFixed(2)) !== value ? value : value.toFixed(2);
  }
  return <>
    <label className="writer-api-stream">
      <input type="checkbox" checked={api.stream} disabled={disabled} onChange={e => edit({stream:e.target.checked})} />
      流式传输，边生成边显示
    </label>
    <details className="writer-api-options">
      <summary>生成参数 <span>{compact(api.contextTokens)} / {compact(api.maxTokens)} · {api.replyCount || '—'} 条</span></summary>
      <div className="writer-api-line">
        <label className="writer-api-stream">
          <input type="checkbox" checked={api.contextUnlocked} disabled={disabled}
            onChange={e => edit({contextUnlocked:e.target.checked,
              contextTokens:e.target.checked ? api.contextTokens : Math.min(api.contextTokens, standardContextLimit)})} />
          解锁上下文上限
        </label>
        <button type="button" className="writer-key-toggle" disabled={disabled}
          onClick={() => edit(defaultApiParameters)}>恢复默认</button>
      </div>
      <div className="writer-api-number">
        <span>上下文长度（Token）</span>
        <input className="input" type="number" aria-label="上下文长度" min="1"
          max={api.contextUnlocked ? undefined : limit} disabled={disabled} value={api.contextTokens || ''}
          onChange={e => edit({contextTokens:e.target.valueAsNumber || 0})} />
        <input type="range" aria-label="上下文滑块" min="1" max={limit} value={api.contextTokens} disabled={disabled}
          onChange={e => edit({contextTokens:e.target.valueAsNumber})} />
      </div>
      <label className="writer-api-number">
        最大回复长度（Token）
        <input className="input" type="number" aria-label="最大回复长度" min="1" placeholder="模型默认"
          value={api.maxTokens ?? ''} disabled={disabled}
          onChange={e => edit({maxTokens:e.target.value === '' ? null : e.target.valueAsNumber})} />
      </label>
      <label className="writer-api-number">
        每次生成的回复数
        <input className="input" type="number" aria-label="每次生成的回复数" min="1" max={maxReplyCount}
          value={api.replyCount || ''} disabled={disabled}
          onChange={e => edit({replyCount:e.target.valueAsNumber || 0})} />
      </label>
      <div className="writer-api-hint">{api.replyCount > 1
        ? '共生成 ' + api.replyCount + ' 条，选中一条才写入剧情。多条回复可能增加费用。'
        : '填 1 只生成一条，直接写入剧情。填 2 或以上可先选再保存。'}</div>
      <div className="writer-api-sampling">
        {sampling.map(([key,label,min,max]) => <div className="writer-api-number" key={key}>
          <span>{label}</span>
          <input className="input" aria-label={label} type="number" min={min} max={max} step="0.01"
            placeholder="模型默认" value={displayNumber(key)} disabled={disabled}
            onFocus={() => setEditing(key)} onBlur={() => setEditing(undefined)}
            onChange={e => edit({[key]:e.target.value === '' ? null : e.target.valueAsNumber})} />
          <input type="range" aria-label={label + '滑块'} min={min} max={max} step="0.01"
            value={api[key] ?? defaultApiParameters[key]} disabled={disabled}
            onChange={e => edit({[key]:e.target.valueAsNumber})} />
        </div>)}
      </div>
      <label className="writer-api-field">回复上限参数名
        <select className="input" disabled={disabled || api.maxTokens == null} value={api.tokenField}
          onChange={e => edit({tokenField:e.target.value as ApiParameters['tokenField']})}>
          <option value="max_tokens">max_tokens</option>
          <option value="max_completion_tokens">max_completion_tokens</option>
        </select>
      </label>
      <div className="writer-api-hint">上下文长度用于安排历史，实际容量取决于模型。回复长度和采样参数留空时，沿用服务默认值。</div>
    </details>
  </>;
}
