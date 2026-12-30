import { getActiveStoryKey, type StoryLogStore } from '../core/story-log.js';
import type { ScriptPromptScope, TavernConfig } from '../core/types.js';

// 检查暂存、派发及写手取用三个时点。两次异步调用之间可能切档或切换同一楼的候选回复。
export function matchesPromptSnapshot(
  config: TavernConfig,
  log: StoryLogStore,
  expected: Pick<ScriptPromptScope, 'cardId' | 'chatSlot' | 'turnId' | 'presetMacros'>,
): boolean {
  const cardId = config.activeCardId || 'default';
  return cardId === expected.cardId &&
    (!expected.presetMacros || expected.presetMacros.presetId === config.activePresetId) &&
    (config.activeChatSlots?.[cardId] || 'default') === expected.chatSlot &&
    log.checkLatestSnapshot(getActiveStoryKey(config), expected.turnId);
}
