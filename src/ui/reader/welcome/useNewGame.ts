import { useRef, useState, type RefObject } from 'react';
import type { AppClient, AppToolCall, BootstrapData, TabKey } from '../../app-model';
import { isReaderPhone } from '../../companion-client';
import type { DockedLauncher } from '../useComposerClearance';

export interface WelcomeProps {
  data: BootstrapData | null;
  status: string;
  blocked: boolean;
  appRef: RefObject<AppClient | null>;
  readScript?: (id: string) => Record<string, unknown> | undefined;
  launchers: readonly DockedLauncher[];
  onEnter: (tab: TabKey) => void;
  callTool: AppToolCall;
}

type Session = { cardId: string; slotId: string };
type Step =
  | { phase: 'ask'; session: Session }
  | { phase: 'setup'; session: Session; play: boolean }
  | { phase: 'creating' }
  | { phase: 'failed'; message: string };

// Nothing is allocated while the player is deciding or editing settings.
// Neither skipping setup nor creating a game depends on a helper being loaded.
export function useNewGame({ data, blocked, callTool, onEnter }: WelcomeProps) {
  const [step, setStep] = useState<Step>();
  const creating = useRef(false);
  const cardId = data?.config.activeCardId || '';
  const slotId = data?.activeChatSlot || 'default';
  const phone = isReaderPhone();

  async function create(session: Session) {
    if (creating.current) return;
    if (!cardId || session.cardId !== cardId || session.slotId !== slotId || blocked) {
      setStep({ phase: 'failed', message: '当前存档已切换或仍有操作未完成，请返回查看存档。' });
      return;
    }
    creating.current = true;
    setStep({ phase: 'creating' });
    try {
      const next = await callTool('story_app_new_chat_slot', phone ? {} : { welcome: session }, { throwOnError: true });
      if (!next?.activeChatSlot || next.activeChatSlot === slotId || next.config.activeCardId !== cardId) {
        throw Error('未能创建新的存档，请检查当前角色卡。');
      }
      onEnter('chat');
    } catch (error) {
      setStep({ phase: 'failed', message: error instanceof Error ? error.message : '未能创建存档。' });
    } finally {
      creating.current = false;
    }
  }

  return {
    step,
    start() {
      if (step || blocked || !cardId) return;
      const session = { cardId, slotId };
      if (phone || data?.config.readerQuickSetupSeen) void create(session);
      else setStep({ phase: 'ask', session });
    },
    setup() {
      if (!phone && !blocked && data && (!step || step.phase === 'ask')) {
        setStep({ phase: 'setup', session: step?.session ?? { cardId, slotId }, play: !!step });
      }
    },
    async finish() {
      if (step?.phase === 'ask' || (step?.phase === 'setup' && step.play)) return create(step.session);
      if (step?.phase !== 'setup') return;
      if (!data?.config.readerQuickSetupSeen) {
        const saved = await callTool('story_app_update_config', { readerQuickSetupSeen: true }, { throwOnError: true });
        if (!saved?.config.readerQuickSetupSeen) throw Error('未能记录快速设置进度，请重试。');
      }
      setStep(undefined);
    },
    reset() { if (!creating.current) setStep(undefined); },
  };
}
