export type Square = { x: number; y: number; side: number };
export type PhotoBounds = { w: number; h: number };
export type Point = { x: number; y: number };
export const corners = ['nw', 'ne', 'se', 'sw'] as const;
type Corner = typeof corners[number];
export type DragKind = Corner | 'move' | 'draw';
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function cropLimits(size: PhotoBounds) {
  const max = Math.min(size.w, size.h);
  return { min: Math.min(max, Math.max(12, max * .06)), max };
}

export function fitSquare(size: PhotoBounds, square: Square): Square {
  const { min, max } = cropLimits(size);
  const side = clamp(square.side, min, max);
  return { side, x: clamp(square.x, 0, size.w - side), y: clamp(square.y, 0, size.h - side) };
}

export function centerSquare(size: PhotoBounds, side: number, prior?: Square) {
  const { min, max } = cropLimits(size);
  side = clamp(side, min, max);
  const cx = prior ? prior.x + prior.side / 2 : size.w / 2;
  const cy = prior ? prior.y + prior.side / 2 : size.h / 2;
  return fitSquare(size, { x: cx - side / 2, y: cy - side / 2, side });
}

// Coordinates stay in original image pixels, independent of display scale or rotation of the device.
export function dragSquare(size: PhotoBounds, original: Square, kind: DragKind, start: Point, end: Point): Square {
  if (kind === 'move') return fitSquare(size, { ...original, x: original.x + end.x - start.x, y: original.y + end.y - start.y });
  const draw = kind === 'draw';
  const left = draw ? end.x < start.x : kind.endsWith('w');
  const top = draw ? end.y < start.y : kind.startsWith('n');
  const x = draw ? start.x : original.x + (left ? original.side : 0);
  const y = draw ? start.y : original.y + (top ? original.side : 0);
  const dx = (end.x - start.x) * (left ? -1 : 1);
  const dy = (end.y - start.y) * (top ? -1 : 1);
  const side = clamp(draw ? Math.max(dx, dy) : original.side + (Math.abs(dx) >= Math.abs(dy) ? dx : dy),
    cropLimits(size).min, Math.min(left ? x : size.w - x, top ? y : size.h - y));
  return fitSquare(size, { side, x: left ? x - side : x, y: top ? y - side : y });
}
