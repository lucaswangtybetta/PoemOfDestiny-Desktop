import { writerDraft } from './writer-draft.js';
import { findMvuBlocks } from '../core/mvu-engine.js';
import { blankSpans, findProtectedSpans, removeSpans } from '../core/text-ranges.js';

// The preset's reader-facing recorder field is part of the final message. Mask it
// only while validating the remaining prose. Its examples must not count as real
// updates, and all offsets must still address the original text on disk.
export function publicWriterText(raw: string) {
  const records = Array.from(raw.matchAll(/<recorder_thinking(?:\s[^>]*)?>[\s\S]*?<\/recorder_thinking\s*>/gi),
    m => ({ start:m.index, end:m.index + m[0].length }));
  const outside = blankSpans(raw, records);
  const hidden = findProtectedSpans(outside, {cotBlocks:true});
  const text = blankSpans(outside, hidden);
  // <Analysis> inside a genuine MVU update is a public change annotation.
  const visible = blankSpans(text, findMvuBlocks(text));
  const analysis = Array.from(visible.matchAll(/<analysis\b[^>]*>[\s\S]*?<\/analysis\s*>/gi),
    m => ({ start:m.index, end:m.index + m[0].length }));
  const prose = removeSpans(visible, analysis).trim();
  if (!prose || /<\/?(?:[a-z0-9_-]*(?:think|thought|reason|scratchpad)[a-z0-9_-]*|analysis|cot|report_nya)\b/i.test(prose) ||
      (records.length && !prose.replace(/<\/?(?:recorder_output|recorder_body|recorder_after_format|gametxt)\b[^>]*>/gi, '').trim())) {
    throw new Error('未收到完整的公开正文，请恢复输入后重试。');
  }
  return removeSpans(raw, [...hidden, ...analysis]).trim();
}

export function writerPreview(text: string, key?: string) {
  return writerDraft(text, key).preview;
}
