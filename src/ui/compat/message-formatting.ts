import type { RegexScript } from '../../core/types';
import { applyRegexScripts } from '../../core/regex-engine';
import { proseTextToStMesHtml } from '../sandbox-shim';

interface FormattingContext {
  chat: ReadonlyArray<{ is_system: boolean; extra?: unknown }>;
  name1: string;
  name2: string;
  scripts: RegexScript[];
  substituteParams: (input: string) => string;
}

// 扩展会把返回值直接赋给 .mes_text.innerHTML。与阅读器共用先转义再生成标记的
// 正文路径，即使传入了 sanitizerOverrides 也不能将卡片或正则生成的 HTML 直接挂进宿主。
export function createMessageFormatter({ chat, name1, name2, scripts, substituteParams }: FormattingContext) {
  return function messageFormatting(
    message: string, character?: string, isSystem = false, isUser = false,
    messageId?: number | string, _sanitizerOverrides?: unknown, isReasoning = false,
  ): string {
    if (!message) return '';
    const id = Number(messageId);
    const greeting = id === 0 && !isSystem && !isUser && !isReasoning;
    let text = greeting ? substituteParams(message) : String(message);
    if (!isSystem && scripts.length) {
      const extra = chat[id]?.extra as { type?: string } | undefined;
      const placement = isReasoning ? 6 : isUser ? 1 : extra?.type === 'narrator' ? 3 : 2;
      let depth = 0;
      if (Number.isInteger(id) && id >= 0) {
        for (let i = id + 1; i < chat.length; i++) if (!chat[i].is_system) depth++;
      }
      text = applyRegexScripts(text, scripts, {
        target: 'display', placement, depth,
        macroCtx: { char: character || name2, user: name1, vars: {} },
      });
    }
    return proseTextToStMesHtml(text, true);
  };
}
