// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { writerLabel } from '../../core/reader-writer';
import React, { useEffect, useId, useRef, useState } from 'react';
import { freshReaderWriter } from '../../core/types';
import { ArtSettingsPanel } from '../illustration/ArtSettingsPanel';
import { FeatureNotice } from './FeatureNotice';
import { ReaderIcon } from '../ReaderMenu';
import { SharedWriterPicker } from './SharedWriterPicker';
import { ReaderWriterControls } from './ReaderWriterControls';
import './api-settings.css';
import { WriterTraceButton } from './WriterTrace';

type Props = Omit<React.ComponentProps<typeof ReaderWriterControls>, 'breakline' | 'returnAfterSave'> & {
  children?: React.ReactNode;
  showActiveWriter?: boolean;
};

const sections = [
  ['writer', '正文写手'],
  ['illustration', '生图 API'],
] as const;
type Section = typeof sections[number][0];
type Navigation = { current?: Section } & Partial<Record<Section, boolean>>;

export function ApiSettings({ children, showActiveWriter, ...writer }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const [nav, setNav] = useState<Navigation>({});
  const { settings, config, appRef } = writer;
  const provider = settings?.provider === 'openai'
    ? ['OpenAI 兼容 API', settings.api?.model].filter(Boolean).join(' · ')
    : writerLabel(settings?.provider) + (freshReaderWriter(config) ? ' · 每轮新写手' : ' · 复用同一写手');

  // Load only the chosen form. Keep drafts while switching between the two
  // sections, but never leave a password field mounted in a closed popover.
  useEffect(() => {
    const menu = root.current?.closest('[popover]');
    if (!menu) return;
    const close = (event: Event) => {
      if (event.target === menu && (event as ToggleEvent).newState === 'closed') setNav({});
    };
    menu.addEventListener('beforetoggle', close);
    return () => menu.removeEventListener('beforetoggle', close);
  }, []);

  function select(current?: Section) {
    setNav(previous => current ? { ...previous, current, [current]: true } : { ...previous, current });
    if (!current) root.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
    const scroll = root.current?.closest<HTMLElement>('.reader-menu-api, .main-scroll');
    if (scroll) scroll.scrollTop = 0;
  }

  return <div className="api-settings" ref={root} data-api-section={nav.current}>
    {!nav.current && settings?.codexOnline !== undefined && <SharedWriterPicker {...writer} showActiveWriter={showActiveWriter} />}
    {!nav.current && writer.status?.hasTrace && writer.status.provider === 'antigravity' &&
      <WriterTraceButton key={writer.status.submissionId} writer={writer.status} appRef={appRef} />}
    <div className="api-sections" role="group" aria-label="API分类">
      {nav.current && <button type="button" className="api-back" title="返回API设置" aria-label="返回API设置"
        onClick={() => select()}><ReaderIcon name="back" /></button>}
      {sections.map(([key, label]) => (
        <button type="button" className="api-section" key={key} aria-expanded={nav.current === key}
          aria-controls={id + key} onClick={() => select(key)}>
          <ReaderIcon name={key} />
          <span>{label}</span>
          {!nav.current && <>
            <small aria-hidden="true">{key === 'writer' ? provider : '提示词模型与出图渠道'}</small>
            <ReaderIcon name="down" />
          </>}
        </button>
      ))}
    </div>
    <div id={id + 'writer'} className="api-writer" hidden={nav.current !== 'writer'}>
      {nav.writer && <><ReaderWriterControls {...writer} />{children}</>}
    </div>
    <div id={id + 'illustration'} className="api-illustration" hidden={nav.current !== 'illustration'}>
      {nav.illustration && (appRef.current
        ? <><FeatureNotice feature="illustration" config={config} callTool={writer.callTool} disabled={writer.disabled} />
          <ArtSettingsPanel app={appRef.current} /></>
        : <p role="alert">尚未连接本机阅读器，请刷新后重试。</p>)}
    </div>
  </div>;
}
