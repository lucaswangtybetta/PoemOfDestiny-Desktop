// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useLayoutEffect, useRef } from 'react';
import type { TabKey } from '../app-model';
import { ReaderIcon } from '../ReaderMenu';
import { readerSettingsFor } from './reader-settings';

const headings: Record<Exclude<TabKey, 'chat'>, string> = {
  plugins: 'Plugins', desktop: 'Desktop', about: 'About',
  cards: 'Character Cards', personas: 'Player', lorebooks: 'World Lore', presets: 'Presets',
  memory: 'Memory', api: 'API Settings', illustration: 'Illustration', breakline: 'Breakline API', lan: 'Local Network', state: 'System',
};

type FrameProps = {
  localReader: boolean;
  tab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  children: React.ReactNode;
};

// Preserve the player drafts and extension slots when the reader changes pages.
export function ReaderSettingsFrame({ localReader, tab, onSelectTab, children }: FrameProps) {
  const body = useRef<HTMLDivElement>(null);
  const readerSettings = readerSettingsFor(localReader);
  const page = readerSettings.find(([key]) => key === tab);
  useLayoutEffect(() => {
    if (page) body.current?.querySelectorAll(':scope > .main-scroll').forEach(node => { node.scrollTop = 0; });
  }, [page]);

  if (!localReader) return <>{children}</>;
  return (
    <div className="destiny-settings" hidden={!page} data-page={tab}>
      <nav className="destiny-directory" aria-label="设置分类">
        <div className="destiny-caption" lang="en">Settings</div>
        {readerSettings.map(([key, label]) => (
          <button type="button" key={key} aria-current={key === tab ? 'page' : undefined}
            onClick={() => onSelectTab(key)}>
            <ReaderIcon name={key} />{label}
          </button>
        ))}
      </nav>
      <div className="destiny-page" ref={body}>
        {page && <header className="destiny-page-title">
          <h1>{page[1]}</h1>
          <span className="destiny-caption" lang="en">{headings[page[0]]}</span>
        </header>}
        {children}
      </div>
    </div>
  );
}
