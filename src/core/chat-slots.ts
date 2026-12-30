import type { ChatSlotSummary, TavernConfig } from './types.js';

// 完整读取和正文增量回执共用同一份展示数据，避免清空前显示的轮数和校验版本不一致。
export function chatSlotSummary(
  position: number, slotId: string, storyKey: string, turnCount: number, updatedAt: string, revision?: string,
): ChatSlotSummary {
  return { slotId, position, storyKey, turnCount, updatedAt, revision, label: `存档 ${position} · ${turnCount}轮` };
}

// The reader keeps a virtual default slot for backwards compatibility. A new
// turn or a saved opening in that slot makes it visible again automatically.
export function savedGames(
  slots: readonly ChatSlotSummary[], config: Pick<TavernConfig, 'activeCardId' | 'savedGameIndex'>,
  current?: string, pending = false,
) {
  const hideEmptyMain = config.activeCardId && config.savedGameIndex?.[config.activeCardId]?.hideEmptyDefault;
  return slots.filter(slot => !hideEmptyMain || slot.slotId !== 'default' || slot.updatedAt || slot.turnCount ||
    (pending && slot.slotId === current))
    .sort((a, b) => Number(b.slotId === current) - Number(a.slotId === current) || b.updatedAt.localeCompare(a.updatedAt));
}
