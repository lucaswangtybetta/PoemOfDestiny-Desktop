import type { StoryTurn } from './types.js';

interface ChatExport {
  characterName: string;
  userName: string;
  legacyUserName?: string;
  greetings: string[];
  greetingIndex: number;
  turns: StoryTurn[];
  choices?: StoryTurn[];
  variables?: Record<string, unknown>;
}

function replyExtra(turn: StoryTurn) {
  return { reasoning: turn.thought, tavern_memory_summary: turn.memorySummary };
}

/** Export the saved messages, before any display regexes or extension DOM edits. */
export function serializeSillyTavernChat({
  characterName, userName, legacyUserName, greetings, greetingIndex, turns, choices, variables,
}: ChatExport): string {
  const created = turns[0]?.createdAt ?? new Date().toISOString();
  const lines = [JSON.stringify({
    user_name: userName, character_name: characterName, create_date: created,
    chat_metadata: variables ? { variables } : {},
  })];
  const opening = Math.max(0, Math.min(greetingIndex, greetings.length - 1));
  if (greetings[opening]?.trim()) {
    lines.push(JSON.stringify({
      name: characterName, is_user: false, is_system: false, send_date: created,
      mes: greetings[opening], swipes: greetings, swipe_id: opening, extra: {},
    }));
  }
  for (const turn of turns) {
    if (turn.userMessage || turn.userOnly) {
      lines.push(JSON.stringify({
        name: turn.userName || legacyUserName || userName, is_user: true, is_system: false,
        send_date: turn.createdAt, mes: turn.userMessage ?? '',
        extra: turn.userOnly ? { tavern_user_only: true } : {},
      }));
    }
    if (turn.userOnly) continue;
    const selected = choices?.[0]?.index === turn.index ? choices.findIndex(c => c.turnId === turn.turnId) : -1;
    const replies = choices && selected >= 0 ? choices : [turn];
    lines.push(JSON.stringify({
      name: characterName, is_user: false, is_system: false, send_date: turn.createdAt,
      mes: turn.narrative, extra: replyExtra(turn),
      swipes: replies.map(c => c.narrative), swipe_id: Math.max(selected, 0),
      swipe_info: replies.map(c => ({ send_date: c.createdAt, extra: replyExtra(c) })),
      variables: replies.map(c => ({ stat_data: c.statData })),
    }));
  }
  if (lines.length === 1) throw new Error('当前存档没有可导出的消息。');
  return lines.join('\n') + '\n';
}
