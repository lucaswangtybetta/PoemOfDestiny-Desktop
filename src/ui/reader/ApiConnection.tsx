import React, { useRef } from 'react';
import { serviceOf, services } from '../../core/api-services';
import './api-connection.css';

type Props = {
  planner?: boolean;
  disabled?: boolean;
  value: string;
  change: (value: string) => void;
};

export function ApiAddress({ planner, value, disabled, change }: Props) {
  const provider = serviceOf(value);
  const custom = useRef(provider === 'custom' ? value : '');
  const address = planner ? '接口地址' : 'API 地址';
  return <div className="api-address">
    <label>服务商
      <select aria-label={planner ? '提示词服务商' : 'API 服务商'} value={provider} className="input" disabled={disabled}
        onChange={event => {
          if (provider === 'custom') custom.current = value;
          const chosen = services.find(s => s.id === event.target.value);
          change(chosen?.url ?? (serviceOf(custom.current) === 'custom' ? custom.current : ''));
        }}>
        <option value="custom">自定义</option>
        {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
    <label>{address}
      <input aria-label={address} value={value} disabled={disabled} type="url" className="input" required
        placeholder="https://api.example.com/v1" maxLength={planner ? 600 : 1024}
        onChange={e => change(e.target.value)} autoComplete="off" spellCheck={false} />
    </label>
  </div>;
}

type ModelProps = Props & {
  models: string[];
  loading: boolean;
  canLoad: boolean;
  needsKey: boolean;
  keyReady: boolean;
  load: () => void;
  clear: () => void;
};

export function ApiModel({ planner, value, change, models, loading, canLoad, load, clear, disabled, needsKey, keyReady }: ModelProps) {
  const read = planner ? '获取模型' : '读取模型';
  const choose = planner ? '选择提示词模型' : '选择可用模型';
  const manual = planner ? '模型名称' : 'API 模型 ID';
  // Keep an existing model when refreshing a list, even if the server only returns its first page.
  const showList = models.length > 0;
  const known = models.includes(value);
  return <div className="api-model">
    <div className="api-find" data-ready={keyReady && canLoad && !showList}>
      <span role="status">{loading ? '正在读取服务商的模型列表…'
        : showList ? (known ? '已选定模型。' : '已读取 ' + models.length + ' 个模型，请从下方选择。')
        : !canLoad ? '选择服务商或填写接口地址。'
        : needsKey && !keyReady ? '先填写密钥，再点击「' + read + '」。'
        : value ? '可直接使用当前模型，或重新读取列表。'
        : '点击「' + read + '」，然后从列表中选择模型。'}</span>
      <button className="btn api-read" type="button" disabled={disabled || !canLoad || (needsKey && !keyReady)}
        onClick={load}>{loading ? '读取中…' : read}</button>
    </div>
    {showList ? <>
      <div className="api-select-line">
        <label>{planner ? '模型名称' : '模型 ID'}
          <select aria-label={choose} className="input" disabled={disabled} value={value} onChange={e => change(e.target.value)}>
            <option value="" disabled>请选择模型</option>
            {value && !known && <option value={value}>{value}（当前填写）</option>}
            {models.map(id => <option value={id} key={id}>{id}</option>)}
          </select>
        </label>
        <button type="button" className="btn" disabled={disabled} onClick={clear}>手动填写</button>
      </div>
    </> : <label>{planner ? '模型名称' : '模型 ID'}
      <input className="input" aria-label={manual} value={value} onChange={e => change(e.target.value)}
        placeholder="也可直接填写模型 ID" maxLength={planner ? 160 : 256}
        disabled={disabled} required={planner} spellCheck={false} autoComplete="off" />
    </label>}
  </div>;
}
