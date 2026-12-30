// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { toolFor } from '../ComposerShortcuts';
import type { DockedLauncher } from '../useComposerClearance';
import { variableMode } from '../preset-variables';
import { getCompanionBootMeta } from '../../companion-client';
import presetStyle from './preset-step.css?raw';
import { mountPreset, type PresetPage, type PresetReport, type PresetState } from './preset-mount';
import { mountFramedPrime } from './preset-frame';
export type { PresetPage, PresetState } from './preset-mount';

type Props = {
  launchers: readonly DockedLauncher[];
  page: PresetPage;
  state: (status: PresetState) => void;
};

// Keep the original script and its shadow DOM intact. Its own controls own
// every change, including custom pages, validation, editors and persistence.
// A native modal makes siblings inert, so host the whole tree inside it.
export function PresetStep({ launchers, page, state }: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const [retry, setRetry] = useState(0);
  const [message, setMessage] = useState('');
  const assistant = launchers.find(item => toolFor(item.label) === '预设助手');
  const source = assistant?.disabled || assistant?.source instanceof HTMLIFrameElement ? undefined : assistant?.source;
  const activeTab = useRef<PresetPage>(page);
  const session = useRef<ReturnType<typeof mountPreset>>(undefined);

  useLayoutEffect(() => {
    const container = mount.current!;
    const report: PresetReport = (next, text = '') => {
      setMessage(text);
      state(next);
    };
    report('waiting');
    const direct = source && mountPreset(container, source, activeTab.current, report, presetStyle, variableMode);
    const helper = direct ?? (getCompanionBootMeta()?.podPanel ?
      mountFramedPrime(container, activeTab.current, report) : undefined);
    if (!helper) {
      const timer = window.setTimeout(() => report('missing',
        '暂时没有找到预设助手。请检查当前预设和助手脚本，也可以沿用现有设置。'), 2500);
      return () => window.clearTimeout(timer);
    }
    session.current = helper;
    return () => {
      session.current = undefined;
      helper.dispose();
    };
  }, [source, retry, state]);

  useLayoutEffect(() => {
    if (activeTab.current !== page) {
      activeTab.current = page;
      session.current?.open(page);
    }
  }, [page]);

  return <div className="quick-helper">
    <div ref={mount} className="quick-helper-mount" hidden={!!message} />
    {message ? <div className="quick-empty">
      <p role="status">{message}</p>
      <button type="button" className="qs-quiet" onClick={() => setRetry(n => n + 1)}>重新加载助手</button>
    </div> : <span className="quick-loading" role="status">正在读取预设助手…</span>}
  </div>;
}
