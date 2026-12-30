import { useEffect, useRef, useState } from 'react';
import { UI_THEMES, type UiTheme } from '../../core/types';
import type { AppToolCall, BootstrapData, TavernConfig } from '../app-model';

// A running reader can serve the new HTML before its config schema is reloaded.
// Keep unsupported choices in this browser until that same reader can save them.
const key = 'tavern.reader.pendingSkin';
type Pending = { previous: UiTheme; choice: UiTheme };

function readPending(): Pending | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (UI_THEMES.includes(value?.previous) && (value.choice === 'parchment' || value.choice === 'pine')) {
      return { previous: value.previous, choice: value.choice };
    }
  } catch { /* Browser storage is optional. */ }
  return null;
}

export function useReaderTheme(data: Pick<BootstrapData, 'config' | 'supportedUiThemes'> | null,
  callTool: AppToolCall, localReader: boolean) {
  const saved = data?.config.uiTheme ?? 'classic';
  const [pending, setPending] = useState<Pending | null>(() => localReader ? readPending() : null);
  const syncing = useRef<Pending | null>(null);

  function remember(value: Pending | null) {
    setPending(value);
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch { /* Retain the in-memory selection. */ }
  }

  useEffect(() => {
    if (!data || !pending) return;
    // A newer selection made on another device takes precedence.
    if (saved !== pending.previous) return remember(null);
    if (!data.supportedUiThemes?.includes(pending.choice) || syncing.current === pending) return;
    syncing.current = pending;
    void callTool('story_app_update_config', { uiTheme: pending.choice });
  }, [data, pending, saved, callTool]);

  function selectTheme(uiTheme: UiTheme, reset?: Partial<TavernConfig>) {
    if (localReader && (uiTheme === 'parchment' || uiTheme === 'pine') && !data?.supportedUiThemes?.includes(uiTheme)) {
      remember({ previous: saved, choice: uiTheme });
      return;
    }
    if (pending) remember(null);
    void callTool('story_app_update_config', { ...reset, uiTheme });
  }

  return { uiTheme: pending?.previous === saved ? pending.choice : saved, selectTheme };
}
