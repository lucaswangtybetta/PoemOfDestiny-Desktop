import {
  analyzeJsNonCodeSpans, findSpanAtOffset, formatModuleExportNameForClause, isOffsetInSpans,
  isPrecededByDotOrIdentPart, parseNamedListRange, readIdentAt, readModuleExportNameAt,
  readNumericLiteralEnd, readStringLiteralAt, skipBalancedDelim, skipOptionalImportAttributes,
  skipOptionalSemicolon, skipWs, skipWsNoNewline, type JsMaskAnalysis,
} from './extension-lexer';

// 这里记录语法与位置。区分静态依赖和动态导入，让加载器决定何时执行，避免提前运行懒加载模块。

export interface ScannedModuleStatement {
  kind:
    | 'static-import'
    | 'side-effect-import'
    | 'export-from'
    | 'dynamic-import'
    | 'dynamic-import-expr';
  start: number;
  end: number;
  specStart: number;
  specEnd: number;
  spec: string;
  clause?: string;
}

export type ParsedTopLevelExport =
  | {
      kind: 'export-star-from';
      start: number;
      end: number;
      specStart: number;
      specEnd: number;
      spec: string;
    }
  | {
      kind: 'export-star-as-from';
      start: number;
      end: number;
      specStart: number;
      specEnd: number;
      spec: string;
      exported: string;
    }
  | {
      kind: 'export-named-from';
      start: number;
      end: number;
      specStart: number;
      specEnd: number;
      spec: string;
      items: Array<{ imported: string; exported: string }>;
    }
  | {
      kind: 'export-named-local';
      start: number;
      end: number;
      items: Array<{ local: string; exported: string }>;
    }
  | {
      kind: 'export-function';
      start: number;
      declStart: number;
      name: string;
    }
  | {
      kind: 'export-class';
      start: number;
      declStart: number;
      name: string;
    }
  | {
      kind: 'export-var';
      start: number;
      declStart: number;
      names: string[];
    }
  | {
      kind: 'export-default-function';
      start: number;
      declStart: number;
      name: string | null;
      insertNameAt?: number;
    }
  | {
      kind: 'export-default-class';
      start: number;
      declStart: number;
      name: string | null;
      insertNameAt?: number;
    }
  | {
      kind: 'export-default-expr';
      start: number;
      defaultEnd: number;
    };

const INIT_CONTINUATION_PREV_KEYWORDS = new Set([
  'await',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'instanceof',
  'new',
  'yield',
  'return',
  'throw',
]);
const INIT_CONTINUATION_NEXT_KEYWORDS = new Set(['in', 'instanceof']);
const TOP_LEVEL_DECL_STOP_CHARS = new Set([',', ';']);
const ARRAY_PATTERN_STOP_CHARS = new Set([',', ']']);
const OBJECT_PATTERN_STOP_CHARS = new Set([',', '}']);

function skipInitializerUntil(
  src: string,
  masked: string,
  spans: Array<[number, number]>,
  startPos: number,
  stopChars: Set<string>,
  allowAsi: boolean,
): number {
  const len = src.length;
  let i = startPos;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let templateDepth = 0;
  let lastTokenKind: 'none' | 'value' | 'op' = 'none';
  let afterDot = false;

  const shouldStopAtAsi = (afterNewlinePos: number): boolean => {
    if (!allowAsi) return false;
    if (parenDepth !== 0 || braceDepth !== 0 || bracketDepth !== 0 || templateDepth !== 0) {
      return false;
    }
    if (lastTokenKind !== 'value') return false;
    const nextPos = skipWs(masked, afterNewlinePos);
    if (nextPos >= len) return true;
    const nextCh = masked[nextPos];
    if (nextCh === ',' || nextCh === ';') return false;
    // Per ES grammar, `[no LineTerminator here] ++` / `--` forces ASI before prefix update expressions
    if (
      (nextCh === '+' && masked[nextPos + 1] === '+') ||
      (nextCh === '-' && masked[nextPos + 1] === '-')
    ) {
      return true;
    }
    const nextIdent = readIdentAt(masked, nextPos);
    if (nextIdent) {
      return !INIT_CONTINUATION_NEXT_KEYWORDS.has(nextIdent.text);
    }
    if (nextCh === '{' || nextCh === '}' || nextCh === '~') return true;
    if (nextCh === '!' && masked[nextPos + 1] !== '=') return true;
    if (nextCh === "'" || nextCh === '"' || /[0-9]/.test(nextCh)) return true;
    return false;
  };

  while (i < len) {
    const span = findSpanAtOffset(i, spans);
    if (span && span[0] === i) {
      const [s, e] = span;
      const first = src[s];
      const second = s + 1 < len ? src[s + 1] : '';
      if (first === '/' && (second === '/' || second === '*')) {
        const hasNewline =
          second === '*' && (src.slice(s, e).includes('\n') || src.slice(s, e).includes('\r'));
        if (hasNewline && shouldStopAtAsi(e)) {
          return s;
        }
        i = e;
        continue;
      }
      if (first === '`' || first === '}') {
        const closesInterp = first === '}';
        const opensInterp = e - s >= 2 && src[e - 2] === '$' && src[e - 1] === '{';
        if (closesInterp) templateDepth = Math.max(0, templateDepth - 1);
        if (opensInterp) templateDepth += 1;
        lastTokenKind = opensInterp ? 'op' : 'value';
        afterDot = false;
        i = e;
        continue;
      }
      // String or regex literal
      lastTokenKind = 'value';
      afterDot = false;
      i = e;
      continue;
    }

    const ch = masked[i];
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v' || ch === '\uFEFF') {
      i += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (shouldStopAtAsi(i + 1)) {
        return i;
      }
      i += 1;
      continue;
    }

    const atZero =
      parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && templateDepth === 0;
    if (atZero && stopChars.has(ch)) {
      return i;
    }

    if (ch === '(') {
      parenDepth += 1;
      lastTokenKind = 'op';
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === ')') {
      if (parenDepth === 0) return i;
      parenDepth -= 1;
      lastTokenKind = 'value';
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      lastTokenKind = 'op';
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (braceDepth === 0) return i;
      braceDepth -= 1;
      lastTokenKind = 'value';
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      lastTokenKind = 'op';
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth === 0) return i;
      bracketDepth -= 1;
      lastTokenKind = 'value';
      afterDot = false;
      i += 1;
      continue;
    }

    const id = readIdentAt(masked, i);
    if (id) {
      lastTokenKind = !afterDot && INIT_CONTINUATION_PREV_KEYWORDS.has(id.text) ? 'op' : 'value';
      afterDot = false;
      i = id.end;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < len && /[0-9]/.test(masked[i + 1]))) {
      i = readNumericLiteralEnd(masked, i);
      lastTokenKind = 'value';
      afterDot = false;
      continue;
    }

    if ((ch === '+' && masked[i + 1] === '+') || (ch === '-' && masked[i + 1] === '-')) {
      lastTokenKind = lastTokenKind === 'value' ? 'value' : 'op';
      afterDot = false;
      i += 2;
      continue;
    }

    if (ch === '.') {
      lastTokenKind = 'op';
      afterDot = true;
      i += 1;
      continue;
    }

    lastTokenKind = 'op';
    afterDot = false;
    i += 1;
  }

  return i;
}

function parseBindingPattern(
  src: string,
  masked: string,
  spans: Array<[number, number]>,
  startPos: number,
  outNames: string[],
): number {
  const len = src.length;
  let pos = skipWs(masked, startPos);
  if (pos >= len) return pos;

  const id = readIdentAt(masked, pos);
  if (id) {
    outNames.push(id.text);
    return id.end;
  }

  if (masked[pos] === '[') {
    pos += 1;
    while (pos < len) {
      pos = skipWs(masked, pos);
      if (pos >= len) break;
      if (masked[pos] === ']') return pos + 1;
      if (masked[pos] === ',') {
        pos += 1;
        continue;
      }
      if (masked.startsWith('...', pos)) {
        const nextPos = parseBindingPattern(src, masked, spans, pos + 3, outNames);
        if (nextPos <= pos + 3) break;
        pos = skipWs(masked, nextPos);
        if (masked[pos] === ',') pos += 1;
        continue;
      }
      const nextPos = parseBindingPattern(src, masked, spans, pos, outNames);
      if (nextPos <= pos) break;
      pos = skipWs(masked, nextPos);
      if (masked[pos] === '=') {
        pos = skipInitializerUntil(src, masked, spans, pos + 1, ARRAY_PATTERN_STOP_CHARS, false);
      }
      if (masked[pos] === ',') pos += 1;
    }
    return pos;
  }

  if (masked[pos] === '{') {
    pos += 1;
    while (pos < len) {
      pos = skipWs(masked, pos);
      if (pos >= len) break;
      if (masked[pos] === '}') return pos + 1;
      if (masked[pos] === ',') {
        pos += 1;
        continue;
      }
      if (masked.startsWith('...', pos)) {
        const nextPos = parseBindingPattern(src, masked, spans, pos + 3, outNames);
        if (nextPos <= pos + 3) break;
        pos = skipWs(masked, nextPos);
        if (masked[pos] === ',') pos += 1;
        continue;
      }
      const propStart = pos;
      if (masked[pos] === '[') {
        const afterComputed = skipBalancedDelim(src, spans, pos, '[', ']');
        if (afterComputed < 0) break;
        pos = skipWs(masked, afterComputed);
        if (masked[pos] === ':') {
          pos = parseBindingPattern(src, masked, spans, pos + 1, outNames);
        }
      } else {
        const strKey = readStringLiteralAt(src, spans, pos);
        if (strKey) {
          pos = skipWs(masked, strKey.end);
          if (masked[pos] === ':') {
            pos = parseBindingPattern(src, masked, spans, pos + 1, outNames);
          }
        } else if (
          /[0-9]/.test(masked[pos]) ||
          (masked[pos] === '.' && pos + 1 < len && /[0-9]/.test(masked[pos + 1]))
        ) {
          pos = readNumericLiteralEnd(masked, pos);
          pos = skipWs(masked, pos);
          if (masked[pos] === ':') {
            pos = parseBindingPattern(src, masked, spans, pos + 1, outNames);
          }
        } else {
          const propId = readIdentAt(masked, pos);
          if (!propId) break;
          pos = skipWs(masked, propId.end);
          if (masked[pos] === ':') {
            pos = parseBindingPattern(src, masked, spans, pos + 1, outNames);
          } else {
            outNames.push(propId.text);
          }
        }
      }
      if (pos <= propStart) break;
      pos = skipWs(masked, pos);
      if (masked[pos] === '=') {
        pos = skipInitializerUntil(src, masked, spans, pos + 1, OBJECT_PATTERN_STOP_CHARS, false);
      }
      if (masked[pos] === ',') pos += 1;
    }
    return pos;
  }

  return pos;
}

function parseVariableDeclarationListNames(
  src: string,
  masked: string,
  spans: Array<[number, number]>,
  startPos: number,
): string[] {
  const names: string[] = [];
  const len = src.length;
  let pos = skipWs(masked, startPos);

  while (pos < len) {
    const nextPos = parseBindingPattern(src, masked, spans, pos, names);
    if (nextPos <= pos) break;
    pos = skipWs(masked, nextPos);
    if (masked[pos] === '=') {
      pos = skipInitializerUntil(src, masked, spans, pos + 1, TOP_LEVEL_DECL_STOP_CHARS, true);
      pos = skipWs(masked, pos);
    }
    if (masked[pos] === ',') {
      pos = skipWs(masked, pos + 1);
      continue;
    }
    break;
  }

  return names;
}

function parseTopLevelExports(
  src: string,
  analysis: JsMaskAnalysis,
): ParsedTopLevelExport[] {
  const masked = analysis.commentAndTemplateMasked;
  const spans = analysis.nonCodeSpans;
  const parsed: ParsedTopLevelExport[] = [];

  for (const kwIdx of analysis.topLevelExportOffsets) {
    let pos = skipWs(masked, kwIdx + 'export'.length);
    if (pos >= src.length) continue;

    // 1. `export * from '...'` or `export * as ns from '...'`
    if (masked[pos] === '*') {
      pos = skipWs(masked, pos + 1);
      const maybeAs = readIdentAt(masked, pos);
      if (maybeAs && maybeAs.text === 'as') {
        const nsName = readModuleExportNameAt(src, masked, spans, skipWs(masked, maybeAs.end));
        if (!nsName) continue;
        const fromKw = readIdentAt(masked, skipWs(masked, nsName.end));
        if (!fromKw || fromKw.text !== 'from') continue;
        const specLit = readStringLiteralAt(src, spans, skipWs(masked, fromKw.end));
        if (!specLit) continue;
        const afterAttrs = skipOptionalImportAttributes(src, masked, spans, specLit.end);
        const end = skipOptionalSemicolon(masked, afterAttrs);
        parsed.push({
          kind: 'export-star-as-from',
          start: kwIdx,
          end,
          specStart: specLit.start,
          specEnd: specLit.end,
          spec: specLit.value,
          exported: nsName.value,
        });
      } else {
        if (!maybeAs || maybeAs.text !== 'from') continue;
        const specLit = readStringLiteralAt(src, spans, skipWs(masked, maybeAs.end));
        if (!specLit) continue;
        const afterAttrs = skipOptionalImportAttributes(src, masked, spans, specLit.end);
        const end = skipOptionalSemicolon(masked, afterAttrs);
        parsed.push({
          kind: 'export-star-from',
          start: kwIdx,
          end,
          specStart: specLit.start,
          specEnd: specLit.end,
          spec: specLit.value,
        });
      }
      continue;
    }

    // 2. `export { ... }` or `export { ... } from '...'`
    if (masked[pos] === '{') {
      const afterBrace = skipBalancedDelim(src, spans, pos, '{', '}');
      if (afterBrace < 0) continue;
      const rawItems = parseNamedListRange(src, masked, spans, pos + 1, afterBrace - 1);
      const maybeFrom = readIdentAt(masked, skipWs(masked, afterBrace));
      if (maybeFrom && maybeFrom.text === 'from') {
        const specLit = readStringLiteralAt(src, spans, skipWs(masked, maybeFrom.end));
        if (!specLit) continue;
        const afterAttrs = skipOptionalImportAttributes(src, masked, spans, specLit.end);
        const end = skipOptionalSemicolon(masked, afterAttrs);
        parsed.push({
          kind: 'export-named-from',
          start: kwIdx,
          end,
          specStart: specLit.start,
          specEnd: specLit.end,
          spec: specLit.value,
          items: rawItems.map(({ first, second }) => ({ imported: first, exported: second })),
        });
      } else {
        const end = skipOptionalSemicolon(masked, afterBrace);
        parsed.push({
          kind: 'export-named-local',
          start: kwIdx,
          end,
          items: rawItems.map(({ first, second }) => ({ local: first, exported: second })),
        });
      }
      continue;
    }

    const nextIdent = readIdentAt(masked, pos);
    if (!nextIdent) continue;

    // 3. `export default ...`
    if (nextIdent.text === 'default') {
      const afterDefault = skipWs(masked, nextIdent.end);
      const defNext = readIdentAt(masked, afterDefault);

      // 3a. `export default [async] function [*] [Name](...)`
      let fnKw: { text: string; start: number; end: number } | null = null;
      if (defNext?.text === 'function') {
        fnKw = defNext;
      } else if (defNext?.text === 'async') {
        const maybeFn = readIdentAt(masked, skipWsNoNewline(masked, defNext.end));
        if (maybeFn?.text === 'function') {
          fnKw = maybeFn;
        }
      }
      if (fnKw) {
        let p = skipWs(masked, fnKw.end);
        if (masked[p] === '*') {
          p = skipWs(masked, p + 1);
        }
        const fnName = readIdentAt(masked, p);
        if (fnName) {
          parsed.push({
            kind: 'export-default-function',
            start: kwIdx,
            declStart: afterDefault,
            name: fnName.text,
          });
        } else {
          parsed.push({
            kind: 'export-default-function',
            start: kwIdx,
            declStart: afterDefault,
            name: null,
            insertNameAt: p,
          });
        }
        continue;
      }

      // 3b. `export default class [Name] [extends ...] { ... }`
      if (defNext?.text === 'class') {
        const afterClass = skipWs(masked, defNext.end);
        const clsName = readIdentAt(masked, afterClass);
        if (clsName && clsName.text !== 'extends') {
          parsed.push({
            kind: 'export-default-class',
            start: kwIdx,
            declStart: afterDefault,
            name: clsName.text,
          });
        } else {
          parsed.push({
            kind: 'export-default-class',
            start: kwIdx,
            declStart: afterDefault,
            name: null,
            insertNameAt: defNext.end,
          });
        }
        continue;
      }

      // 3c. `export default <AssignmentExpression>`
      parsed.push({
        kind: 'export-default-expr',
        start: kwIdx,
        defaultEnd: nextIdent.end,
      });
      continue;
    }

    // 4. `export [async] function [*] Name(...)`
    let declFnKw: { text: string; start: number; end: number } | null = null;
    if (nextIdent.text === 'function') {
      declFnKw = nextIdent;
    } else if (nextIdent.text === 'async') {
      const maybeFn = readIdentAt(masked, skipWsNoNewline(masked, nextIdent.end));
      if (maybeFn?.text === 'function') {
        declFnKw = maybeFn;
      }
    }
    if (declFnKw) {
      let p = skipWs(masked, declFnKw.end);
      if (masked[p] === '*') {
        p = skipWs(masked, p + 1);
      }
      const fnName = readIdentAt(masked, p);
      if (fnName) {
        parsed.push({
          kind: 'export-function',
          start: kwIdx,
          declStart: nextIdent.start,
          name: fnName.text,
        });
      }
      continue;
    }

    // 5. `export class Name ...`
    if (nextIdent.text === 'class') {
      const clsName = readIdentAt(masked, skipWs(masked, nextIdent.end));
      if (clsName) {
        parsed.push({
          kind: 'export-class',
          start: kwIdx,
          declStart: nextIdent.start,
          name: clsName.text,
        });
      }
      continue;
    }

    // 6. `export const / let / var <VariableDeclarationList>`
    if (nextIdent.text === 'const' || nextIdent.text === 'let' || nextIdent.text === 'var') {
      const names = parseVariableDeclarationListNames(src, masked, spans, nextIdent.end);
      parsed.push({
        kind: 'export-var',
        start: kwIdx,
        declStart: nextIdent.start,
        names,
      });
      continue;
    }
  }

  return parsed;
}

export function scanModuleImportExportStatements(
  src: string,
  analysis?: JsMaskAnalysis,
): {
  analysis: JsMaskAnalysis;
  statements: ScannedModuleStatement[];
  exports: ParsedTopLevelExport[];
} {
  const maskInfo = analysis ?? analyzeJsNonCodeSpans(src);
  const masked = maskInfo.commentAndTemplateMasked;
  const spans = maskInfo.nonCodeSpans;
  const statements: ScannedModuleStatement[] = [];
  const occupied: Array<[number, number]> = [];

  const overlapsOccupied = (start: number, end: number) =>
    occupied.some(([s, e]) => start < e && end > s);

  // 1 & 2. Top-level static `import <clause> from 'spec'` and side-effect `import 'spec'`
  for (const kwIdx of maskInfo.topLevelImportOffsets) {
    let pos = skipWs(masked, kwIdx + 'import'.length);
    if (pos >= src.length) continue;
    // Skip dynamic `import(...)` and `import.meta`
    if (masked[pos] === '(' || masked[pos] === '.') continue;

    // 2. Side-effect `import 'spec'`
    const sideLit = readStringLiteralAt(src, spans, pos);
    if (sideLit) {
      const afterAttrs = skipOptionalImportAttributes(src, masked, spans, sideLit.end);
      const fullEnd = skipOptionalSemicolon(masked, afterAttrs);
      statements.push({
        kind: 'side-effect-import',
        start: kwIdx,
        end: fullEnd,
        specStart: sideLit.start,
        specEnd: sideLit.end,
        spec: sideLit.value,
      });
      occupied.push([kwIdx, fullEnd]);
      continue;
    }

    // 1. Static `import <clause> from 'spec'`
    const clauseStart = pos;
    let validClause = false;
    if (masked[pos] === '*') {
      const asKw = readIdentAt(masked, skipWs(masked, pos + 1));
      if (asKw && asKw.text === 'as') {
        const nsId = readIdentAt(masked, skipWs(masked, asKw.end));
        if (nsId) {
          pos = nsId.end;
          validClause = true;
        }
      }
    } else if (masked[pos] === '{') {
      const afterBrace = skipBalancedDelim(src, spans, pos, '{', '}');
      if (afterBrace > 0) {
        pos = afterBrace;
        validClause = true;
      }
    } else {
      const defId = readIdentAt(masked, pos);
      if (defId) {
        pos = skipWs(masked, defId.end);
        validClause = true;
        if (masked[pos] === ',') {
          pos = skipWs(masked, pos + 1);
          if (masked[pos] === '*') {
            const asKw = readIdentAt(masked, skipWs(masked, pos + 1));
            if (asKw && asKw.text === 'as') {
              const nsId = readIdentAt(masked, skipWs(masked, asKw.end));
              if (nsId) {
                pos = nsId.end;
              } else {
                validClause = false;
              }
            } else {
              validClause = false;
            }
          } else if (masked[pos] === '{') {
            const afterBrace = skipBalancedDelim(src, spans, pos, '{', '}');
            if (afterBrace > 0) {
              pos = afterBrace;
            } else {
              validClause = false;
            }
          } else {
            validClause = false;
          }
        }
      }
    }

    if (!validClause) continue;
    const clauseEnd = pos;
    const fromKw = readIdentAt(masked, skipWs(masked, pos));
    if (!fromKw || fromKw.text !== 'from') continue;
    const specLit = readStringLiteralAt(src, spans, skipWs(masked, fromKw.end));
    if (!specLit) continue;
    const afterAttrs = skipOptionalImportAttributes(src, masked, spans, specLit.end);
    const fullEnd = skipOptionalSemicolon(masked, afterAttrs);
    statements.push({
      kind: 'static-import',
      start: kwIdx,
      end: fullEnd,
      specStart: specLit.start,
      specEnd: specLit.end,
      spec: specLit.value,
      clause: masked.slice(clauseStart, clauseEnd).trim(),
    });
    occupied.push([kwIdx, fullEnd]);
  }

  // 3. Parse all top-level ES2024 `export` declarations (including `export ... from 'spec'`)
  const exports = parseTopLevelExports(src, maskInfo);
  for (const exp of exports) {
    if (
      exp.kind === 'export-star-from' ||
      exp.kind === 'export-star-as-from' ||
      exp.kind === 'export-named-from'
    ) {
      let clause: string;
      if (exp.kind === 'export-star-from') {
        clause = '*';
      } else if (exp.kind === 'export-star-as-from') {
        clause = `* as ${formatModuleExportNameForClause(exp.exported)}`;
      } else {
        clause = `{ ${exp.items
          .map((it) => {
            const impName = formatModuleExportNameForClause(it.imported);
            const expName = formatModuleExportNameForClause(it.exported);
            return it.imported === it.exported ? impName : `${impName} as ${expName}`;
          })
          .join(', ')} }`;
      }
      statements.push({
        kind: 'export-from',
        start: exp.start,
        end: exp.end,
        specStart: exp.specStart,
        specEnd: exp.specEnd,
        spec: exp.spec,
        clause,
      });
      occupied.push([exp.start, exp.end]);
    }
  }

  // 与静态导入共用字符串解码。保留原始位置，避免将转义后的路径当作源码下标。
  let m: RegExpExecArray | null;
  const dynamicImportExprRe = /\bimport\s*\(/g;
  while ((m = dynamicImportExprRe.exec(masked))) {
    const kwEnd = m.index + 'import'.length;
    if (overlapsOccupied(m.index, m.index + m[0].length)) continue;
    if (isOffsetInSpans(m.index, spans)) continue;
    if (isPrecededByDotOrIdentPart(masked, m.index)) continue;

    const literal = readStringLiteralAt(src, spans, skipWs(masked, dynamicImportExprRe.lastIndex));
    if (literal) {
      let pos = skipWs(masked, literal.end);
      if (masked[pos] === ',') pos = skipWs(masked, pos + 1);
      if (masked[pos] === ')') {
        statements.push({
          kind: 'dynamic-import', start: m.index, end: pos + 1,
          specStart: literal.start, specEnd: literal.end, spec: literal.value,
        });
        occupied.push([m.index, pos + 1]);
        continue;
      }
    }

    // Scan to matching `)` to confirm it is NOT an object/class method definition `import(arg) { ... }`
    const openParenIdx = m.index + m[0].length - 1;
    const afterCloseParen = skipBalancedDelim(src, spans, openParenIdx, '(', ')');
    if (afterCloseParen < 0) continue;
    const afterClose = skipWs(masked, afterCloseParen);
    if (afterClose < masked.length && masked[afterClose] === '{') continue;

    statements.push({
      kind: 'dynamic-import-expr',
      start: m.index,
      end: kwEnd,
      specStart: m.index,
      specEnd: kwEnd,
      spec: '',
    });
    occupied.push([m.index, kwEnd]);
  }

  return { analysis: maskInfo, statements, exports };
}

export function collectDeclaredExportBindings(
  exports: ParsedTopLevelExport[],
): {
  hoistedFunctions: Array<{ exported: string; local: string }>;
  deferredBindings: Array<{ exported: string; local: string }>;
  anonymousDefaultFnParenOffset?: number;
} {
  const hoistedFunctions: Array<{ exported: string; local: string }> = [];
  const deferredBindings: Array<{ exported: string; local: string }> = [];
  let anonymousDefaultFnParenOffset: number | undefined;
  const seen = new Set<string>();

  const add = (
    target: Array<{ exported: string; local: string }>,
    exported: string,
    local: string,
  ) => {
    const key = `${exported}:${local}`;
    if (seen.has(key)) return;
    seen.add(key);
    target.push({ exported, local });
  };

  for (const exp of exports) {
    switch (exp.kind) {
      case 'export-function':
        add(hoistedFunctions, exp.name, exp.name);
        break;
      case 'export-default-function':
        if (exp.name) {
          add(hoistedFunctions, 'default', exp.name);
        } else if (exp.insertNameAt !== undefined) {
          anonymousDefaultFnParenOffset = exp.insertNameAt;
        }
        break;
      case 'export-class':
        add(deferredBindings, exp.name, exp.name);
        break;
      case 'export-default-class':
        if (exp.name) {
          add(deferredBindings, 'default', exp.name);
        }
        break;
      case 'export-var':
        for (const name of exp.names) {
          add(deferredBindings, name, name);
        }
        break;
      case 'export-named-local':
        for (const item of exp.items) {
          add(deferredBindings, item.exported, item.local);
        }
        break;
      default:
        break;
    }
  }

  return { hoistedFunctions, deferredBindings, anonymousDefaultFnParenOffset };
}
