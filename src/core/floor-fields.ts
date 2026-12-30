import { locateMemorySummary } from './memory-engine.js';
import { findMvuBlocks } from './mvu-engine.js';
import {
  blankSpans,
  findProtectedSpans,
  findNestedTagSpans,
  isOffsetInSpans,
  removeSpans,
  type TextSpan,
} from './text-ranges.js';
import type { StoryTurn } from './types.js';

export const fieldKinds = ['reasoning', 'scene', 'body', 'status', 'memory'] as const;
export type FieldKind = (typeof fieldKinds)[number];
export const fieldNames = {
  reasoning: '思维链',
  scene: '时间地点与天气',
  body: '正文',
  status: '状态变更',
  memory: '记忆摘要',
};

export interface FloorField extends TextSpan {
  kind: FieldKind;
  ordinal: number;
  raw: string;
  body: string;
  bodyStart: number;
  bodyEnd: number;
}

export interface FieldChange {
  kind: FieldKind;
  ordinal: number;
  original: string;
  raw: string;
}

// Stored markup only. Offsets always refer to the text on disk, before macros, tag healing or display regexes.
export function floorFields(text: string, memorySummary?: string) {
  const result: FloorField[] = [];
  const next = { reasoning: 0, scene: 0, body: 0, status: 0, memory: 0 };
  const add = (kind: FieldKind, span: TextSpan) => {
    const raw = text.slice(span.start, span.end);
    const bodyStart = raw.indexOf('>') + 1;
    const bodyEnd = raw.lastIndexOf('</');
    result.push({
      kind,
      ordinal: next[kind]++,
      ...span,
      raw,
      bodyStart,
      bodyEnd,
      body: raw.slice(bodyStart, bodyEnd),
    });
  };
  const protectedText = findProtectedSpans(text, {
    htmlDocs: true,
    svgBlocks: true,
    fencedCode: true,
    inlineCode: true,
  });
  const comments = Array.from(text.matchAll(/<!--[\s\S]*?-->/g), (m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  const plain = blankSpans(text, [...protectedText, ...comments]);
  for (const match of plain.matchAll(/<(recorder_thinking|thinking|think)\b[^>]*>[\s\S]*?<\/\1\s*>/gi)) {
    add('reasoning', { start: match.index, end: match.index + match[0].length });
  }
  // Never promote examples quoted inside a character's notes, a script, or an update to a scene clock.
  const protectedBlocks = findProtectedSpans(text, { cotBlocks: true, htmlDocs: true, svgBlocks: true });
  for (const block of findMvuBlocks(text)) {
    if (!isOffsetInSpans(block.start, protectedBlocks)) add('status', { start: block.start, end: block.end });
  }
  const remainder = blankSpans(plain, [...protectedBlocks, ...result]);
  for (const match of remainder.matchAll(/<tp\b[^>]*>[^<>]*<\/tp\s*>/gi)) {
    add('scene', { start: match.index, end: match.index + match[0].length });
  }
  const summary = locateMemorySummary(blankSpans(text, [...protectedBlocks, ...result]));
  const stored = memorySummary?.trim();
  if (summary.source && (!stored || summary.summary === stored)) {
    add('memory', summary.source);
  } else if (stored) {
    // The memory plugin strips its private envelope at commit time. Do not invent a tag on save.
    const raw = memorySummary!;
    result.push({
      kind: 'memory',
      ordinal: 0,
      start: -1,
      end: -1,
      raw,
      body: raw,
      bodyStart: 0,
      bodyEnd: raw.length,
    });
  }

  // A card can quote "<gametxt>" in notes, scripts and instructions. Use only an actual
  // paired body, and leave its envelope and leading/trailing layout bytes on disk.
  if (/<gametxt(?=[\s>])/i.test(text)) {
    const visible = blankSpans(remainder, [
      ...result,
      ...findNestedTagSpans(remainder, 'template'),
      ...findNestedTagSpans(remainder, 'recorder_after_format'),
    ]);
    for (const frame of findNestedTagSpans(visible, 'gametxt')) {
      if (result.some((f) => f.start < frame.end && f.end > frame.start)) continue;
      const openEnd = visible.indexOf('>', frame.start) + 1;
      const closeStart = visible.lastIndexOf('</', frame.end - 1);
      if (closeStart < openEnd || /<\/?gametxt(?=[\s>])/i.test(visible.slice(openEnd, closeStart))) continue;
      const inner = text.slice(openEnd, closeStart);
      const raw = inner.trim();
      const start = openEnd + inner.length - inner.trimStart().length;
      result.push({
        kind: 'body',
        ordinal: next.body++,
        start,
        end: start + raw.length,
        raw,
        body: raw,
        bodyStart: 0,
        bodyEnd: raw.length,
      });
    }
  }
  return result.sort((a, b) => (a.start < 0 ? 1 : b.start < 0 ? -1 : a.start - b.start));
}

export function withoutFloorFields(text: string, fields: FloorField[]) {
  return removeSpans(
    text,
    fields.filter((f) => f.start >= 0 && f.kind !== 'body'),
  );
}

const sceneColumns = [
  { key: 'time', label: '时间', icon: 'time' },
  { key: 'location', label: '地点', icon: 'pin' },
  { key: 'weather', label: '天气', icon: 'sun' },
] as const;

export function sceneEntries(field: FloorField) {
  const { body, bodyStart } = field;
  const split = body.indexOf('@');
  const bar = body.indexOf('|');
  const bounds = [
    [0, split >= 0 ? split : bar >= 0 ? bar : body.length],
    [split + 1, split < 0 ? 0 : bar >= 0 ? bar : body.length],
    [bar + 1, bar < 0 ? 0 : body.length],
  ];
  return sceneColumns.flatMap((column, i) => {
    const [lo, hi] = bounds[i];
    const cell = body.slice(lo, hi);
    const value = cell.trim();
    if (!value) return [];
    const end = bodyStart + lo + cell.trimEnd().length;
    const clock = column.key === 'time' ? value.match(/\d{1,2}:\d{2}(?::\d{2})?$/)?.[0] : undefined;
    return [{ ...column, value, selection: { start: end - (clock ?? value).length, end } }];
  });
}

export function sceneFields(field?: FloorField) {
  const parts = { time: '', location: '', weather: '' };
  if (field) for (const { key, value } of sceneEntries(field)) parts[key] = value;
  return parts;
}

function findField(text: string, edit: FieldChange, memory?: string) {
  return floorFields(text, memory).find(
    (block) => block.kind === edit.kind && block.ordinal === edit.ordinal,
  );
}

export function replaceFloorField(turn: StoryTurn, edit: FieldChange): StoryTurn {
  const source = turn.displayNarrative ?? turn.narrative;
  const part = findField(source, edit, turn.memorySummary);
  if (!part || part.raw !== edit.original) throw new Error('这段原文已经变化，请保留草稿并重新打开该楼层。');
  let raw =
    part.raw.includes('\r\n') && !edit.raw.includes('\r\n') ? edit.raw.replace(/\n/g, '\r\n') : edit.raw;
  if (raw === part.raw) return turn;
  if (!raw.trim()) throw new Error('原文不能为空。请填写内容，或取消本次编辑。');
  if (part.start === -1) return { ...turn, memorySummary: raw.trim() };

  const open = part.raw.slice(0, part.bodyStart);
  const close = part.raw.slice(part.bodyEnd);
  // Pasting a plain paragraph over an entire note must not discard its envelope.
  if (part.kind !== 'body' && part.kind !== 'status' && !/[<>]/.test(raw)) {
    raw =
      open +
      part.body.slice(0, part.body.length - part.body.trimStart().length) +
      raw.trim() +
      part.body.slice(part.body.trimEnd().length) +
      close;
    if (raw === part.raw) return turn;
  }
  const body = raw.slice(open.length, raw.length - close.length);
  if (part.kind === 'body') {
    raw = raw.trim();
    if (raw === part.raw) return turn;
    // Character dialogue markup is part of the body. Structural floor tags belong to
    // the whole-floor pencil. Don't let a paste close the current envelope early.
    if (
      /<\/?(?:gametxt|tp|recorder_[\w-]+|thinking|think|updatevariable|update|json_?patch|summary|memory_summary|wave_summary|statusplaceholderimpl)(?=[\s/>])/i.test(
        raw,
      )
    ) {
      throw new Error('请只粘贴正文内容，不要带 gametxt 外层标签或其他楼层字段。整楼修改请用最上方的铅笔。');
    }
  } else {
    const block = findField(raw, { ...edit, ordinal: 0 });
    if (!raw.startsWith(open) || !raw.endsWith(close) || !block || block.raw !== raw || !body.trim()) {
      throw new Error('请保留原有的起止标签，只修改标签内的文字。');
    }
  }
  const replace = (value: string, at: FloorField, content = raw) =>
    value.slice(0, at.start) + content + value.slice(at.end);
  const updated = replace(source, part);
  const result = { ...turn };
  if (turn.displayNarrative === undefined) result.narrative = updated;
  else {
    result.displayNarrative = updated;
    // The prompt copy normally lacks updates. It can also have undergone a separate rewrite.
    const other = findField(turn.narrative, edit, turn.memorySummary);
    if (other && other.start >= 0) {
      let promptText = raw;
      if (other.raw !== part.raw) {
        // splitMvuNarrative collapses runs of blank lines when it removes updates.
        // Only mirror that known normalization. Never overwrite independently edited prose.
        const compact = (value: string) => value.replace(/\n{3,}/g, '\n\n');
        if (part.kind !== 'body' || other.raw !== compact(part.raw))
          throw new Error('楼层原文和显示副本的对应字段不一致，已取消保存。');
        promptText = compact(raw);
      }
      result.narrative = replace(turn.narrative, other, promptText);
    } else if (part.kind === 'body' || (part.kind !== 'status' && turn.narrative.includes(open))) {
      throw new Error('正文中的对应字段已变化，已取消保存。');
    }
  }
  if (edit.kind === 'memory') result.memorySummary = body.trim();
  const before = floorFields(source, turn.memorySummary);
  const after = floorFields(updated, result.memorySummary);
  if (
    before.length !== after.length ||
    after.some((a, i) => {
      const b = before[i];
      return a.kind !== b.kind || a.raw !== (part.start === b.start ? raw : b.raw);
    })
  )
    throw new Error('这次修改会影响其他字段，请检查标签和引号是否完整。');
  return result;
}
