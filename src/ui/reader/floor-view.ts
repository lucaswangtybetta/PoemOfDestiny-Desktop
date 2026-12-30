import type { ComponentProps } from 'react';
import type { AppToolCall, BootstrapData, CardSummary } from '../app-model';
import type { FloorRenderer } from '../FloorRenderer';
import type { MessageBlock } from '../compat/useMessageBlocks';
import type { ReaderEdits } from './useReaderEdits';

// 开场白、玩家文本和正文共用脚本桥。只有开场白能切换问候语，玩家文本不运行正文美化脚本，
// 对应参数留在各自调用处，避免新增桥接能力时意外扩大作用范围。
type RendererProps = ComponentProps<typeof FloorRenderer>;
export type SharedFloorProps = Pick<RendererProps,
  | 'cardContext' | 'onApiProxy' | 'onHelperControl' | 'onExportFile'
  | 'regexScripts' | 'enableRegex' | 'scopedVariables' | 'storyTurns'
  | 'worldbookNames' | 'charWorldbookName' | 'onSendMessage'
  | 'onUpdateStatData' | 'onGetWorldbook' | 'onReplaceWorldbook' | 'onMutateMessages'
>;

export interface FloorView {
  quickEdit?: boolean;
  blocks?: ReadonlyMap<number, MessageBlock>;
  extensionRows?: ReadonlyMap<string, number>;
  data: Pick<BootstrapData, 'config' | 'storyTurns' | 'statData' | 'activeChatSlot' | 'pendingSwipe' | 'storyRevision' | 'readerWriter' | 'readerInput'>;
  activeCard: CardSummary | null;
  edits: ReaderEdits;
  renderer: SharedFloorProps;
  proseBeautifierScripts: RendererProps['proseBeautifierScripts'];
  unknownTagMode: RendererProps['unknownTagMode'];
  callTool: AppToolCall;
  setStatusMsg: (message: string) => void;
  onEdited: (messageId: number) => void;
  onFill: (text: string, source: 'user' | 'option') => void;
}
