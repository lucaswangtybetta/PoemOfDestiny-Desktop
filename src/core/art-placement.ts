import type { ArtPlan, ArtSlot } from './floor-art.js';

export interface ArtLine {
  text: string;
  segment: number;
  start: number;
  end: number;
  opaque?: boolean;
}

// The planner calls this field "regex", but it is untrusted model output.
// Match quotes as text. Support common escaped punctuation and literal ... gaps
// without executing an arbitrary expression against an entire chapter.
function compact(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

export function anchorEnd(line: string, anchor: string): number {
  if (!anchor.trim()) return -1;
  const exact = line.indexOf(anchor);
  if (exact >= 0) return exact + anchor.length;
  const parts = anchor.split(/\.{3,}|…{2,}|\.\*\??|\\s\*|\\s\+/).map(compact).filter(Boolean);
  if (!parts.length || parts.join('').length < 3) return -1;
  const plain = compact(line);
  let cursor = 0;
  for (const part of parts) {
    const at = plain.indexOf(part, cursor);
    if (at < 0) return -1;
    cursor = at + part.length;
  }
  // Map the normalized match back to the original line including punctuation.
  let consumed = 0;
  let offset = 0;
  for (const char of line) {
    offset += char.length;
    consumed += compact(char).length;
    if (consumed >= cursor) break;
  }
  return offset;
}

export function locatePlan(plan: ArtPlan, lines: string[], order: number, count: number): ArtPlan | null {
  const hint = plan.paragraph;
  const valid = hint !== undefined && hint >= 0 && hint < lines.length;
  const quote = plan.anchor?.trim() ?? '';
  let paragraph = valid ? hint : -1;
  let anchor = quote;
  if (quote && (!valid || anchorEnd(lines[paragraph], quote) < 0)) {
    const exact = lines.findIndex(line => line.includes(quote));
    const match = exact >= 0 ? exact : lines.findIndex(line => anchorEnd(line, quote) >= 0);
    if (match >= 0) paragraph = match;
    else if (valid) anchor = '';
    else return null;
  }
  if (paragraph < 0) {
    if (hint !== undefined || !lines.length) return null;
    // Import legacy tag-only plans, distributed over available paragraphs.
    paragraph = Math.max(0, Math.ceil(lines.length * (order + 1) / count) - 1);
  }
  const text = lines[paragraph];
  if (!text) return null;
  return { ...plan, anchor: anchor || text.slice(-90), paragraph, excerpt: text.slice(-150) };
}

// One raw paragraph may be decorated or replaced by a card. Prefer its prose,
// then the associated widget. Never insert markup into a sandbox or its script.
export function placeSlots(lines: ArtLine[], slots: ArtSlot[]) {
  const placements = new Map<number, Array<{ offset: number; slot: ArtSlot }>>();
  for (const slot of slots) {
    let best: { line: ArtLine; offset: number; score: number } | undefined;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const end = anchorEnd(line.text, slot.anchor);
      const context = slot.excerpt && anchorEnd(line.text, slot.excerpt) >= 0;
      if (end < 0 && !context) continue;
      const score = (context ? 4 : 0) + (end >= 0 ? 8 : 0) + (line.opaque ? 0 : 2) +
        1 / (1 + Math.abs(i - slot.paragraph));
      if (!best || score > best.score) {
        let offset = end;
        if (line.opaque || offset <= 0) offset = line.end - line.start;
        else {
          const tail = line.text.slice(offset);
          const closing = tail.match(/^[\s。！？!?.…，、；：:」』”“’）》】*~]*/)?.[0] ?? '';
          offset += closing.length;
          const before = line.text.slice(0, offset);
          // Don't bisect a quoted sentence, Markdown span or another inline element.
          if (offset < line.text.length && (!/[。！？!?…」』”’）.]\s*$/.test(before) ||
              /[「『“][^」』”]*$/.test(before) || (before.match(/\*/g)?.length ?? 0) % 2 || before.includes('\x60'))) {
            offset = line.text.length;
          }
        }
        best = { line, offset: Math.min(line.end, line.start + offset), score };
      }
    }
    if (!best) continue;
    const group = placements.get(best.line.segment) ?? [];
    group.push({ offset: best.offset, slot });
    placements.set(best.line.segment, group);
  }
  for (const group of placements.values()) group.sort((a, b) => a.offset - b.offset);
  return placements;
}
