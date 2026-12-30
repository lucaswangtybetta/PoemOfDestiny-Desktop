// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useState } from 'react';
import type { TavernConfig } from '../../core/types';
import type { AppToolCall } from '../app-model';

type Props = {
  feature: 'illustration' | 'breakline';
  config: TavernConfig;
  callTool: AppToolCall;
  disabled?: boolean;
};

// Leaving a route out of setup hides its composer entry, not its settings.
// Let the player restore the entry here without repeating the guide.
export function FeatureNotice({ feature, config, callTool, disabled }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const field = feature === 'illustration' ? 'readerIllustrationEnabled' : 'readerBreaklineEnabled';
  const label = feature === 'illustration' ? '生图' : '破线发送';
  if (config[field] !== false) return null;
  async function enable() {
    setPending(true);
    setError('');
    try {
      const saved = await callTool('story_app_update_config', { [field]: true }, { throwOnError: true });
      if (!saved?.config[field]) throw Error('设置未能保存，请重试。');
    } catch (e) {
      setError(e instanceof Error ? e.message : '设置未能保存，请重试。');
    } finally { setPending(false); }
  }
  return <div className="reader-feature-notice">
    <span>{label}已关闭。开启后会恢复{feature === 'illustration' ? '楼层生图和生图建档入口' : '输入框旁的粉色按钮'}。</span>
    <button type="button" className="btn" disabled={pending || disabled} onClick={() => void enable()}>
      {pending ? '开启中…' : '开启' + label}
    </button>
    {error && <span role="alert">{error}</span>}
  </div>;
}
