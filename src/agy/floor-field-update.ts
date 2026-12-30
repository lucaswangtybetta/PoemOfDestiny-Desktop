import { isDeepStrictEqual as same } from 'node:util';
import { floorFields, replaceFloorField, type FieldChange } from '../core/floor-fields.js';
import { inspectStatus } from '../core/floor-changes.js';
import { applyMvuUpdates, computeMvuBlockSignature, type MvuUpdateOptions } from '../core/mvu-engine.js';
import type { MvuCommand, StoryTurn } from '../core/types.js';

type Stats = Record<string, unknown>;
function record(value: unknown): value is Stats {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Only transfer the difference between two executions on the SAME pre-turn state.
// Replaying the entire block on today's snapshot would charge a cost or award an item twice.
function mergeEdit(
  before: unknown,
  after: unknown,
  saved: unknown,
  relative: Map<string, number>,
  path: string[] = [],
): unknown {
  if (same(before, after)) return saved;
  if (record(after) && (record(before) || before === undefined)) {
    const old = before ?? {};
    const result: Stats = record(saved) ? { ...saved } : {};
    for (const key of new Set([...Object.keys(old), ...Object.keys(after)])) {
      if (same(old[key], after[key])) continue;
      const child = [...path, key];
      if (!Object.hasOwn(after, key) && !(relative.has(child.join('.')) && typeof result[key] === 'number'))
        delete result[key];
      else
        Object.defineProperty(result, key, {
          value: mergeEdit(old[key], after[key], result[key], relative, child),
          enumerable: true,
          configurable: true,
          writable: true,
        });
    }
    return result;
  }
  const difference = relative.get(path.join('.'));
  if (typeof saved === 'number' && difference !== undefined) return saved + difference;
  if (Array.isArray(before) && Array.isArray(after) && Array.isArray(saved) && !same(before, saved)) {
    if (before.length !== after.length || saved.length < before.length) {
      throw new Error('该列表在本楼结算后又有变化，无法安全重算。请在状态栏调整列表。');
    }
    const copy = saved.slice();
    for (let i = 0; i < before.length; i++)
      if (!same(before[i], after[i])) {
        copy[i] = mergeEdit(before[i], after[i], saved[i], relative, [...path, String(i)]);
      }
    return copy;
  }
  return after;
}

export function updateFloorField(
  turn: StoryTurn,
  edit: FieldChange,
  previous: Stats,
  live: Stats | undefined,
  opts: MvuUpdateOptions,
) {
  const updated = replaceFloorField(turn, edit);
  if (updated === turn || edit.kind !== 'status') return { updated };
  const source = updated.displayNarrative ?? updated.narrative;
  const original = turn.displayNarrative ?? turn.narrative;
  const block = floorFields(source).find((f) => f.kind === 'status' && f.ordinal === edit.ordinal)!;
  const parsed = inspectStatus(block);
  if (parsed.error) throw new Error(parsed.error);
  const originalField = floorFields(original).find((f) => f.kind === 'status' && f.ordinal === edit.ordinal)!;
  if (
    !parsed.rows.length &&
    inspectStatus(originalField).rows.length &&
    !/<json_?patch>\s*\[\s*\]\s*<\/json_?patch>/i.test(block.body)
  ) {
    throw new Error('未找到可执行的状态变更。请检查变更字段和括号。');
  }

  const commands: MvuCommand[] = [];
  const oldCommands: MvuCommand[] = [];
  const old = applyMvuUpdates(previous, original, { ...opts, onCommand: (c) => oldCommands.push(c) });
  const next = applyMvuUpdates(previous, source, { ...opts, onCommand: (c) => commands.push(c) });
  const rejected = next.rejectedPaths.find((path) => !old.rejectedPaths.includes(path));
  if (rejected || next.rejectedPaths.length > old.rejectedPaths.length) {
    throw new Error('不能写入该状态字段 ' + (rejected ?? next.rejectedPaths[0]) + '，请核对字段路径。');
  }
  // Older readers ignored JSON "delta" but still saved its source. Don't add such a cost
  // to the event stream just because a different field (e.g. time) was corrected.
  const applied = turn.mvuCommands ?? oldCommands;
  const missing = oldCommands.filter(
    (c) =>
      c.type === 'add' &&
      c.full_match.startsWith('{') &&
      !applied.some((a) => a.type === 'add' && a.args[0] === c.args[0]),
  );
  const kept = commands.filter((c) => {
    const i = missing.findIndex((old) => old.full_match === c.full_match);
    if (i < 0) return true;
    missing.splice(i, 1);
    return false;
  });
  // Work relative to what actually settled. Preserve independent changes from the status panel.
  const relative = new Map<string, number>();
  const fixed = new Set([...oldCommands, ...kept].filter((c) => c.type !== 'add').map((c) => c.args[0]));
  for (const [list, sign] of [
    [applied, -1],
    [kept, 1],
  ] as const) {
    for (const {
      type,
      args: [key, amount],
    } of list) {
      if (type !== 'add' || fixed.has(key) || !Number.isFinite(Number(amount))) continue;
      relative.set(key, (relative.get(key) ?? 0) + Number(amount) * sign);
    }
  }
  const apply = (saved: Stats) => mergeEdit(old.statData, next.statData, saved, relative) as Stats;
  updated.statData = apply(turn.statData ?? live ?? old.statData);
  if (kept.length || commands.length) updated.mvuCommands = kept;
  else delete updated.mvuCommands;
  return { updated, live: live && apply(live), signature: computeMvuBlockSignature(source) };
}
