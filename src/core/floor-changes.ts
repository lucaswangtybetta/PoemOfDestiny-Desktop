import {
  extractOrderedLodashCalls,
  splitMvuBody,
  parseJsonPointer,
  parseMvuPatchOp,
  parseLiteralValue,
  parseLodashPath,
  unquoteStringArg,
} from './mvu-engine.js';
import type { FloorField } from './floor-fields.js';
import type { TextSpan } from './text-ranges.js';

export interface StatusRow {
  op: string;
  path: string[];
  value?: unknown;
  old?: unknown;
  selection: TextSpan;
}

// Walk the original JSON so an editor can select a particular value, even for repeated
// times, escaped quotes, nested objects, spaces or two operations on the same path.
function jsonSelections(text: string, offset: number) {
  const result: TextSpan[] = [];
  let depth = 0,
    start = 0,
    valueStart = -1,
    selected: TextSpan | undefined;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const begin = i;
      while (++i < text.length && text[i] !== '"') if (text[i] === '\\') i++;
      if (depth === 2 && text.slice(begin, i + 1) === '"value"') {
        const sep = /^\s*:\s*/.exec(text.slice(i + 1));
        if (sep) valueStart = i + 1 + sep[0].length;
      }
      continue;
    }
    if (depth === 2 && (c === ',' || c === '}') && valueStart >= 0) {
      let end = i;
      while (end > valueStart && /\s/.test(text[end - 1])) end--;
      const skip = Number(text[valueStart] === '"');
      selected = { start: offset + valueStart + skip, end: offset + end - skip };
      valueStart = -1;
    }
    if (c === '{' || c === '[') {
      depth++;
      if (depth === 2) {
        start = i;
        selected = undefined;
      }
    } else if (c === '}' || c === ']') {
      if (depth === 2) result.push(selected ?? { start: offset + start, end: offset + i + 1 });
      depth--;
    }
  }
  return result;
}

// Punch straight through to the clock, without selecting a date prefix or the JSON quotes.
export function statusSelection(field: FloorField, row: StatusRow) {
  const { start, end } = row.selection;
  if (/^(?:时间|时刻|time|clock)$/i.test(row.path.at(-1) ?? '')) {
    const clock = field.raw.slice(start, end).match(/\d{1,2}:\d{2}(?::\d{2})?$/);
    if (clock) return { start: end - clock[0].length, end };
  }
  return row.selection;
}

function safePath(path: string[]) {
  return (
    path.length > 0 && path.every((s) => s && !s.startsWith('_') && s !== 'constructor' && s !== 'prototype')
  );
}

// Both renderer and writer use the same source coordinates and grammar. Never evaluate a card expression.
export function inspectStatus(field: FloorField) {
  const { body, bodyStart } = field;
  const rows: StatusRow[] = [];
  const { patch, rest } = splitMvuBody(body);
  let error = '';
  if (patch) {
    const start = patch.start;

    try {
      const items: unknown = JSON.parse(patch.text);
      if (!Array.isArray(items)) throw new Error();
      const positions = jsonSelections(patch.text, bodyStart + start);
      for (const [i, item] of items.entries()) {
        const operation = parseMvuPatchOp(item);
        const path = operation ? parseJsonPointer(operation.path) : [];
        if (!operation || !safePath(path)) {
          error = '第 ' + (i + 1) + ' 条变更的操作、路径或值无效，请检查原文。';
          break;
        }
        rows.push({ op: item.op, path, value: item.value, selection: positions[i] });
      }
    } catch {
      error = '状态变更中的 JSONPatch 格式有误，请检查括号、逗号和引号。';
    }
  }
  const tags = rest.match(/<\/?json_?patch\b[^>]*>/gi) ?? [];
  if (
    tags.length &&
    (!patch || tags.length !== 2 || !/^<json_?patch>$/i.test(tags[0]) || !/^<\/json_?patch>$/i.test(tags[1]))
  ) {
    error = '请保留一对完整的 JSONPatch 标签。';
  }
  const calls = extractOrderedLodashCalls(rest);
  let from = 0;
  for (const { fn, args, fullMatch } of calls) {
    const begin = rest.indexOf(fullMatch, from);
    from = begin + fullMatch.length;
    const path = parseLodashPath(unquoteStringArg(args[0] ?? '') ?? '');
    const arg = args.at(-1) ?? '';
    const value = parseLiteralValue(arg);
    const maxArgs = fn === 'unset' ? 1 : fn === 'add' || fn === 'remove' ? 2 : 3;
    if (
      !safePath(path) ||
      args.length > maxArgs ||
      (fn !== 'unset' && (args.length < 2 || !value.ok)) ||
      (fn === 'add' && !Number.isFinite(Number(arg)))
    ) {
      error = '请检查 ' + fn + ' 的字段路径和参数。';
      break;
    }
    if ((fn === 'assign' || fn === 'insert') && args.length === 3) {
      const key = unquoteStringArg(args[1])?.trim();
      if (!key || !safePath(parseLodashPath(key))) {
        error = '请检查 ' + fn + ' 的目标字段。';
        break;
      }
      path.push(key);
    }
    const delta = Number(arg.startsWith('"') || arg.startsWith("'"));
    const at = bodyStart + begin + fullMatch.lastIndexOf(arg);
    const old = fn === 'set' && args.length === 3 ? parseLiteralValue(args[1]) : undefined;
    rows.push({
      op: fn === 'add' ? 'delta' : fn,
      path,
      value: fn === 'unset' ? undefined : value.ok ? value.value : arg,
      old: old?.ok ? old.value : undefined,
      selection: { start: at + delta, end: at + arg.length - delta },
    });
  }
  if ((rest.match(/_\.(?:set|add|remove|unset|assign|insert)\s*\(/g)?.length ?? 0) !== calls.length) {
    error = '变量更新语句没有闭合，请检查引号和括号。';
  }
  return { rows, error };
}
