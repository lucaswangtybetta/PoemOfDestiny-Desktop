// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useId } from 'react';

const icons = {
  typography: 'M2 19 8 5l6 14M4 14h8m2-3c3-2 7-1 7 2v6m0-5c-7-1-8 6-3 5l3-2',
  plugins: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0V8Zm7 10v4',
  desktop: 'M3 4h18v13H3zM8 21h8m-4-4v4',
  about: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 8h.01M11 11h1v6h1',
  home: 'M2 11 12 2l10 9M5 9v12h5v-7h4v7h5V9',
  back: 'M21 12H3m8-8-8 8 8 8',
  chat: 'M12 6c-3-2.5-7-2.5-10-1v14c3-1.5 7-1.5 10 1 3-2.5 7-2.5 10-1V5c-3-1.5-7-1.5-10 1Zm0 0v14',
  palette: 'M12 2a10 10 0 0 0 0 20c1.8 0 2.4-1.6 1.7-2.8-1.5-2.7.1-4.7 2.6-4.7h1.8c2.5 0 3.9-1.7 3.9-4C22 5.8 17 2 12 2ZM7 13a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm1-6a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm5-1.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm4.5 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  cards: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm-8 8a5.5 5.5 0 0 1 10 0',
  personas: 'M9 16l-5 1 1-5 9-9a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3Zm3-11 5 5M3 21h18',
  settings: 'M10 2h4l.6 2.7 2.5 1.5 2.7-.8 2 3.4-2 2v2.5l2 2-2 3.4-2.7-.8-2.5 1.5L14 22h-4l-.6-2.6-2.5-1.5-2.7.8-2-3.4 2-2v-2.5l-2-2 2-3.4 2.7.8 2.5-1.5ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  lorebooks: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-5.5 5-5.5 15 0 20 5.5-5 5.5-15 0-20Z',
  presets: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  memory: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  illustration: 'M3 7v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9M3 7V5a2 2 0 0 1 2-2h8M3 17l5-5 5 5 3-3 5 5M18 2l1.3 3.7L23 7l-3.7 1.3L18 12l-1.3-3.7L13 7l3.7-1.3Z',
  state: 'M2 12h5l3-9 4 18 3-9h5',
  lan: 'M2 8a16 16 0 0 1 20 0M5.3 11.6a11 11 0 0 1 13.4 0M8.5 15a6 6 0 0 1 7 0M12 17l1.6 1.8-1.6 1.8-1.6-1.8Z',
  refresh: 'M3 10a9 9 0 0 1 16-3l2 3m0-6v6h-6m6 4a9 9 0 0 1-16 3l-2-3m0 6v-6h6',
  pause: 'M8 5v14m8-14v14',
  play: 'M6 4v16l13-8Z',
  check: 'm4 12 5 5L20 6',
  floor: 'M4 12h1m6.5 0h1m6.5 0h1',
  save: 'M6 21a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h13v18ZM4 19a2 2 0 0 1 2-2h13M14 3v8l-2-2-2 2V3',
  trash: 'M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5.5 6l1 13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13M10 10l.35 7M14 10l-.35 7',
  api: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  writer: 'M3 21 15 9M5 19l1-8 7-7a5 5 0 0 1 7 7l-2 2h-5l2 2-3 3Z',
  send: 'M3 11 21 3l-7.5 18-3-7-7.5-3Zm7.5 3L21 3',
  breakline: 'M10.5 3 13 10l7 2.5-7 2.5-2.5 7-2.5-7-7-2.5L8 10Z M19 2v5m-2.5-2.5h5',
  appearance: 'M20.5 14.5A9 9 0 0 1 9.5 3.5a9.1 9.1 0 1 0 11 11ZM17 2l1.2 3.8L22 7l-3.8 1.2L17 12l-1.2-3.8L12 7l3.8-1.2Z',
  text: 'M4 7V4h16v3M12 4v16M8 20h8',
  database: 'M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0ZM3 6v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
  plot: 'M4 21V4m0 1c5-5 10 4 16-1v10c-6 5-11-4-16 1',
  pin: 'm14 3 7 7-2 2-2-1-5 5v3l-7-7h3l5-5-1-2ZM8.5 15.5 3 21',
  key: 'M10.8 10.5a5.5 5.5 0 1 1 3 3L7 20.3H3V16l2-2h2v-2h2ZM17 7h.2',
  replay: 'M4 11a8 8 0 1 1 2 6M4 4v7h7',
  extensions: 'M4 4h5V3a2.5 2.5 0 0 1 5 0v1h5v5h1a2.5 2.5 0 0 1 0 5h-1v6h-5v-1a2.5 2.5 0 0 0-5 0v1H4v-6h1a2.5 2.5 0 0 0 0-5H4Z',
  down: 'm5 9 7 7 7-7',
};

export function ReaderIcon({ name }: { name: keyof typeof icons }) {
  return (
    <svg aria-hidden="true" className={name === 'breakline' ? 'breakline-icon' : undefined}
      width={name === 'down' ? 12 : 16} height="16" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth={name === 'floor' ? 3 : 1.7}
      strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  );
}

interface ReaderMenuProps {
  kind: 'floor' | 'save' | 'writer' | 'api';
  inline: boolean;
  title: string;
  label?: React.ReactNode;
  children: React.ReactNode;
}

export function ReaderMenu({ kind, inline, title, label, children }: ReaderMenuProps) {
  const id = useId();
  // Companion already groups these controls in its own collapsible tray.
  if (inline) return <>{children}</>;
  return (
    <>
      <button type="button" popoverTarget={id} className="reader-menu-trigger" title={title} aria-label={title}>
        <ReaderIcon name={kind} />
        {label && <><span>{label}</span><ReaderIcon name="down" /></>}
      </button>
      <div id={id} popover="auto" className={`reader-menu reader-menu-${kind}`} aria-label={title}
        onClick={event => {
          if ((kind === 'floor' || kind === 'save') && (event.target as Element).closest('button')) event.currentTarget.hidePopover();
        }}
        onChange={kind === 'save' ? event => event.currentTarget.hidePopover() : undefined}>
        {children}
      </div>
    </>
  );
}
