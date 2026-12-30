import type { ScriptInjectedPrompt } from './types.js';

// ST 1.20.1 script.js#doChatInject 在倒序消息上按 system → user → assistant 插入，
// 最后反转消息，同一角色内的键名顺序保持不变。AGY 只有文本通道，显式保留角色与位置。
const roleOrder = { assistant: 0, user: 1, system: 2 };

export function layoutExtensionPrompts(prompts?: readonly ScriptInjectedPrompt[]) {
  const before: string[] = [];
  const after: string[] = [];
  const chat: { depth: number; text: string; rank: number }[] = [];
  const scan: string[] = [];
  for (const prompt of prompts ?? []) {
    if (!prompt?.native || !prompt.content?.trim()) continue;
    const content = prompt.content.trim();
    if (prompt.should_scan) scan.push(content);
    const role = prompt.role ?? 'system';
    const position = prompt.position ?? 'in_chat';
    if (position === 'before_char' || position === 'after_char') {
      (position === 'before_char' ? before : after).push(`[ST ${position} · ${role}]\n${content}`);
    } else if (position === 'in_chat') {
      const depth = prompt.depth ?? 0;
      if (!Number.isInteger(depth) || depth < 0 || depth > 10000) continue;
      // Interceptors add actual rows. Grouping these by role would reorder consecutive additions.
      const rank = prompt.preserveOrder ? 3 : roleOrder[role];
      chat.push({ depth, rank, text: `[ST in_chat · ${role} · depth=${depth}]\n${content}` });
    }
  }
  chat.sort((a, b) => b.depth - a.depth || a.rank - b.rank);
  return {
    before, after,
    preUser: chat.filter(p => p.depth > 0),
    postUser: chat.filter(p => p.depth === 0).map(p => p.text),
    scanText: scan.join('\n'),
  };
}
