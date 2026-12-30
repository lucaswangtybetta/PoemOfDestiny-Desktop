import { placeSlots, type ArtLine } from '../../core/art-placement';
import type { ArtSlot } from '../../core/floor-art';
import type { FloorSegment } from '../../core/regex-engine';

export type IllustratedPart = { seg: FloorSegment; idx: number | string } | { slot: ArtSlot };

// Work on the final display segments. Original segment keys keep live card
// frames mounted when a new button appears above them.
export function illustrationParts(segments: FloorSegment[], slots?: ArtSlot[], beautified = false): IllustratedPart[] {
  if (!slots?.length) return segments.map((seg, idx) => ({ seg, idx }));
  const lines: ArtLine[] = [];
  segments.forEach((seg, segment) => {
    if (seg.kind !== 'text') {
      const text = seg.kind === 'panel' ? seg.content
        : seg.html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^<>]{1,300}>/g, '');
      lines.push({ segment, start: 0, end: text.length, text, opaque: true });
      return;
    }
    for (const m of seg.content.matchAll(/[^\r\n]+/g)) {
      if (m[0].trim()) lines.push({ segment, text: m[0], start: m.index, end: m.index + m[0].length, opaque: beautified });
    }
  });
  const bySegment = placeSlots(lines, slots);
  const parts: IllustratedPart[] = [];
  segments.forEach((seg, idx) => {
    const pins = bySegment.get(idx);
    if (!pins || seg.kind !== 'text' || beautified) {
      parts.push({ seg, idx });
      for (const { slot } of pins ?? []) parts.push({ slot });
      return;
    }
    let cursor = 0;
    function prose(text: string) {
      if (text.trim()) parts.push({ seg: { kind: 'text', content: text }, idx: cursor ? idx + ':' + cursor : idx });
    }
    for (const { offset, slot } of pins) {
      prose(seg.content.slice(cursor, offset));
      parts.push({ slot });
      cursor = offset;
    }
    prose(seg.content.slice(cursor));
  });
  // Old saved tags predate scene anchors. Preserve their one-click render action.
  for (const slot of slots) if (!slot.anchor && !slot.excerpt) parts.push({ slot });
  return parts;
}
