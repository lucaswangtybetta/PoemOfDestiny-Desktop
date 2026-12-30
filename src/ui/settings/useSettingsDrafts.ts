import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { AppClient, AppToolCall, BootstrapData } from '../app-model';
import { useReaderTheme } from './useReaderTheme';

// 配置操作由 callTool 负责刷新整个快照。局部 RPC 用当前连接发出，仅合并该操作返回的字段。
export interface SettingsActions {
  appRef: RefObject<AppClient | null>;
  callTool: AppToolCall;
  setData: Dispatch<SetStateAction<BootstrapData | null>>;
  setStatusMsg: (message: string) => void;
}

// 由 AppView 调用，切换到正文时保留未保存的摘要和提示词。拖动滑块时整页使用相同的预览值。
export function useSettingsDrafts(data: BootstrapData | null, callTool: AppToolCall, localReader: boolean) {
  const [draftUiScale, setDraftUiScale] = useState<number | null>(null);
  const [draftFontSize, setDraftFontSize] = useState<number | null>(null);
  const [draftLineHeight, setDraftLineHeight] = useState<number | null>(null);
  const [authorsNoteDraft, setAuthorsNoteDraft] = useState<string>('');
  const [memoryPromptDraft, setMemoryPromptDraft] = useState<string>('');
  const [recentFloorsDraft, setRecentFloorsDraft] = useState<string>('10');
  const [summaryLengthDraft, setSummaryLengthDraft] = useState<string>('200');
  const [visibleFloorLimitDraft, setVisibleFloorLimitDraft] = useState<string>('10');
  const [editingSummaryTurnId, setEditingSummaryTurnId] = useState<string | null>(null);
  const [editingSummaryDraft, setEditingSummaryDraft] = useState<string>('');

  // Sync controlled text & numeric drafts whenever persisted config updates
  useEffect(() => {
    if (!data?.config) return;
    setAuthorsNoteDraft(data.config.authorsNote ?? '');
    setMemoryPromptDraft(data.config.memoryPlugin?.customPrompt ?? '');
    setRecentFloorsDraft(String(data.config.memoryPlugin?.recentFullFloors ?? 10));
    setSummaryLengthDraft(String(data.config.memoryPlugin?.summaryLengthHint ?? 200));
    setVisibleFloorLimitDraft(String(data.config.visibleFloorLimit ?? 10));
  }, [
    data?.config.authorsNote,
    data?.config.memoryPlugin?.customPrompt,
    data?.config.memoryPlugin?.recentFullFloors,
    data?.config.memoryPlugin?.summaryLengthHint,
    data?.config.visibleFloorLimit,
  ]);

  useEffect(() => {
    setEditingSummaryTurnId(null);
  }, [data?.config.activeCardId, data?.activeChatSlot]);

  const uiScale = Math.max(80, Math.min(130, draftUiScale ?? data?.config?.uiScale ?? 100));
  const { uiTheme, selectTheme } = useReaderTheme(data, callTool, localReader);
  const proseFontSize = Math.max(12, Math.min(22, draftFontSize ?? data?.config?.proseFontSize ?? 14));
  const proseLineHeight = Math.max(1.4, Math.min(2.2, draftLineHeight ?? data?.config?.proseLineHeight ?? 1.7));
  const maxReadingWidth = data?.config?.maxReadingWidth || '100%';
  const readingWidth = typeof maxReadingWidth === 'number' ? `${maxReadingWidth}px` : maxReadingWidth;

  return {
    memory: {
      memoryPromptDraft, setMemoryPromptDraft,
      recentFloorsDraft, setRecentFloorsDraft,
      summaryLengthDraft, setSummaryLengthDraft,
      editingSummaryTurnId, setEditingSummaryTurnId,
      editingSummaryDraft, setEditingSummaryDraft,
    },
    appearance: {
      uiScale, uiTheme, selectTheme, proseFontSize, proseLineHeight, maxReadingWidth, readingWidth,
      draftUiScale, setDraftUiScale, draftFontSize, setDraftFontSize, draftLineHeight, setDraftLineHeight,
      authorsNoteDraft, setAuthorsNoteDraft, visibleFloorLimitDraft, setVisibleFloorLimitDraft,
    },
  };
}

export type SettingsDrafts = ReturnType<typeof useSettingsDrafts>;
