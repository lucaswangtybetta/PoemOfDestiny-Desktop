import type { CodexWriterStatus, WriterDraftStage } from '../core/types.js';
import type { WriterProgress } from './codex-writer-client.js';

type Section = 'summary' | 'changes';
type Mask = 'thinking' | 'hidden' | Section;

function maskFor(name: string): Mask | undefined {
  if (/think|thought|reason|scratchpad|^(?:analysis|cot|report_nya|思考|思维链|推理)$/.test(name)) return 'thinking';
  if (/^(?:summary|memory_?summary|wave_summary|摘要)$/.test(name)) return 'summary';
  if (/^(?:updatevariable|update|json_?patch|status_current_variables|状态变更)$/.test(name)) return 'changes';
  if (/^(?:tp|script|style|iframe|noscript|template|head|svg|details|item_info|options|choices|images|statusplaceholderimpl)$/.test(name)) return 'hidden';
}

// An unfinished tag (including a quoted attribute) must not become the tail of the draft.
function tagEnd(text: string, start: number) {
  let quote = '';
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
    else if (c === '<') return i - 1;
  }
  return -1;
}

function withoutCredential(text: string, key?: string) {
  if (!key) return text;
  if (text.includes(key)) return '';
  for (let n = Math.min(key.length - 1, text.length); n > 0; n--) {
    if (text.endsWith(key.slice(0, n))) return text.slice(0, -n);
  }
  return text;
}

// Scan the current snapshot, including incomplete markup. An opaque block may quote
// a full output template, so only its own closing tag can resume public output.
// Nothing from this path is executed as HTML, sent to helpers, or used for a commit.
export function writerDraft(raw: string, key?: string) {
  const text = withoutCredential(raw, key);
  const finishedSections: Section[] = [];
  let draftStage: WriterDraftStage = 'waiting';
  let show = true;
  let output = '';
  let index = 0;
  while (index < text.length) {
    const start = text.indexOf('<', index);
    const plain = text.slice(index, start < 0 ? undefined : start);
    if (show && plain) {
      output += plain;
      if (plain.trim()) draftStage = 'body';
    }
    if (start < 0) break;
    if (text.startsWith('<!--', start)) {
      const end = text.indexOf('-->', start + 4);
      if (end === -1) break;
      index = end + 3;
      continue;
    }
    const end = tagEnd(text, start);
    if (end === -1) break;
    const tag = text.slice(start, end + 1);
    index = end + 1;
    const match = /^<\s*(\/?)\s*([\w\-\u4e00-\u9fff]+)~?(?=[\s/>])/i.exec(tag);
    if (!match) continue;
    const closing = !!match[1];
    const name = match[2].toLowerCase();
    if (name === 'recorder_output' || name === 'recorder_after_format' || name === 'gametxt' || name === 'recorder_body') {
      show = !closing && (name === 'gametxt' || name === 'recorder_body');
      if (show) draftStage = 'body';
      else if (output.trim()) draftStage = 'finishing';
      continue;
    }
    const mask = maskFor(name);
    if (mask) {
      if (closing || /\/\s*>$/.test(tag)) continue;
      if (mask !== 'hidden') draftStage = mask;
      const close = new RegExp('</\\s*' + name + '~?\\s*>', 'gi');
      close.lastIndex = index;
      const found = close.exec(text);
      if (!found) break;
      index = close.lastIndex;
      if (mask === 'summary' || mask === 'changes') {
        if (!finishedSections.includes(mask)) finishedSections.push(mask);
        draftStage = 'finishing';
      } else if (mask === 'thinking') draftStage = output.trim() ? 'body' : 'thinking';
      continue;
    }
    if (!show) continue;
    if (name === 'br' || (closing && (name === 'p' || name === 'div'))) output += '\n';
    if (name === 'lilith') {
      if (output && !output.endsWith('\n')) output += '\n';
      const speaker = !closing && /\bname\s*=\s*["']([^"'<>]{1,40})["']/i.exec(tag)?.[1];
      if (speaker) output += speaker + '：';
    }
  }
  const preview = withoutCredential(output.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), key);
  return { preview, chars: preview.length, draftStage, finishedSections };
}

// Group bursts of tokens into a single reader event. A trailing frame is essential:
// the next token may arrive minutes later, or the connection may fail immediately.
export function createDraftStream(publish: (draft: Partial<CodexWriterStatus>) => void, key?: string) {
  let pending: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  let nextFrame = 0;
  let activity: WriterDraftStage | undefined;
  let lastSignal = 0;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (pending === undefined) return;
    const draft = writerDraft(pending, key);
    pending = undefined;
    activity = draft.draftStage;
    // The encrypted stream carries a complete snapshot for reconnects. Slow its
    // cadence a little for book-length drafts without discarding the start.
    nextFrame = Date.now() + Math.min(500, 90 + Math.floor(draft.chars / 160));
    publish(draft);
  };
  const progress: WriterProgress = event => {
    const now = Date.now();
    if ('activity' in event) {
      flush();
      if (activity !== event.activity || now - lastSignal >= 3000) {
        activity = event.activity;
        lastSignal = now;
        publish({draftStage:activity});
      }
      return;
    }
    pending = event.text;
    if (now >= nextFrame) flush();
    else timer ??= setTimeout(flush, nextFrame - now);
  };
  return { progress, flush };
}
