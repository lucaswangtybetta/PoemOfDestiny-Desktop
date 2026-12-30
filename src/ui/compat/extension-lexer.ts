// 按 UTF-16 下标扫描，掩掉的注释、正则和模板文本必须保留原长度。
// 上层按这些位置切原始代码。先裁剪空白或按码点计数，会把后面的导入改到错误位置。

export function decodeJsStringLiteral(raw: string): string {
  if (raw.length < 2) return raw;
  const quote = raw[0];
  if (quote === '"') {
    try {
      return JSON.parse(raw) as string;
    } catch {
      // fall through to manual unescape
    }
  }
  let out = '';
  for (let i = 1; i < raw.length - 1; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length - 1) break;
    const esc = raw[i];
    if (esc === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      continue;
    }
    if (esc === '\n') continue;
    switch (esc) {
      case 'n': out += '\n'; break;
      case 'r': out += '\r'; break;
      case 't': out += '\t'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      case '0': out += '\0'; break;
      case 'x': {
        const hex = raw.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 2;
        } else {
          out += esc;
        }
        break;
      }
      case 'u': {
        if (raw[i + 1] === '{') {
          const closeIdx = raw.indexOf('}', i + 2);
          if (closeIdx > i + 2) {
            const cp = parseInt(raw.slice(i + 2, closeIdx), 16);
            if (!Number.isNaN(cp) && cp <= 0x10ffff) {
              out += String.fromCodePoint(cp);
              i = closeIdx;
              break;
            }
          }
        }
        const hex4 = raw.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex4)) {
          out += String.fromCharCode(parseInt(hex4, 16));
          i += 4;
        } else {
          out += esc;
        }
        break;
      }
      default:
        out += esc;
        break;
    }
  }
  return out;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'default',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'instanceof',
  'new',
  'await',
  'yield',
  'else',
  'do',
]);

const CONTROL_HEADER_KEYWORDS = new Set(['if', 'while', 'for', 'with', 'catch']);

export interface JsMaskAnalysis {
  /** Same-length string with comments & template literal static text blanked to spaces (newlines preserved) */
  commentAndTemplateMasked: string;
  /** Non-code spans (comments, strings, regex literals, template literal static text) */
  nonCodeSpans: Array<[number, number]>;
  /** Exact UTF-16 start offsets of top-level `export` keywords (braceDepth === 0, outside parens/brackets/templates/dot-access) */
  topLevelExportOffsets: number[];
  /** Exact UTF-16 start offsets of top-level `import` keywords (braceDepth === 0, outside parens/brackets/templates/dot-access) */
  topLevelImportOffsets: number[];
}

/**
 * Single-pass JS lexical scanner that masks comments and records non-code spans
 * plus exact top-level `import`/`export` keyword offsets so module rewriters never
 * corrupt comments, strings, regexes, template literals, or nested blocks.
 */
export function analyzeJsNonCodeSpans(src: string): JsMaskAnalysis {
  // Note: JS strings are UTF-16 code units; iterate by code unit index for exact offset alignment!
  const len = src.length;
  const masked = new Array<string>(len);
  for (let k = 0; k < len; k += 1) masked[k] = src[k];

  const nonCodeSpans: Array<[number, number]> = [];
  const topLevelExportOffsets: number[] = [];
  const topLevelImportOffsets: number[] = [];
  const blankRange = (start: number, end: number) => {
    for (let k = start; k < end; k += 1) {
      const ch = src[k];
      if (ch !== '\n' && ch !== '\r') masked[k] = ' ';
    }
  };

  let canStartRegex = true;
  let pendingControlParen = false;
  let afterDot = false;
  const parenStack: boolean[] = [];
  const templateBraceDepthStack: number[] = [];
  let braceDepth = 0;
  let bracketDepth = 0;

  let i = 0;
  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : '';

    // Resume template literal after matching `}` of `${ ... }`
    if (
      ch === '}' &&
      templateBraceDepthStack.length > 0 &&
      braceDepth === templateBraceDepthStack[templateBraceDepthStack.length - 1]
    ) {
      templateBraceDepthStack.pop();
      const spanStart = i;
      i += 1;
      while (i < len) {
        const tc = src[i];
        if (tc === '\\') {
          i += src[i + 1] === '\r' && src[i + 2] === '\n' ? 3 : 2;
          continue;
        }
        if (tc === '`') {
          i += 1;
          nonCodeSpans.push([spanStart, i]);
          blankRange(spanStart, i);
          canStartRegex = false;
          afterDot = false;
          break;
        }
        if (tc === '$' && src[i + 1] === '{') {
          i += 2;
          nonCodeSpans.push([spanStart, i]);
          blankRange(spanStart, i);
          templateBraceDepthStack.push(braceDepth);
          canStartRegex = true;
          afterDot = false;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Whitespace
    if (
      ch === ' ' ||
      ch === '\t' ||
      ch === '\r' ||
      ch === '\n' ||
      ch === '\f' ||
      ch === '\v' ||
      ch === '\uFEFF'
    ) {
      i += 1;
      continue;
    }

    // Line comment `//...`
    if (ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < len && src[i] !== '\n' && src[i] !== '\r') i += 1;
      nonCodeSpans.push([start, i]);
      blankRange(start, i);
      continue;
    }

    // Block comment `/*...*/`
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i = Math.min(len, i + 2);
      nonCodeSpans.push([start, i]);
      blankRange(start, i);
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < len) {
        const sc = src[i];
        if (sc === '\\') {
          i += src[i + 1] === '\r' && src[i + 2] === '\n' ? 3 : 2;
          continue;
        }
        if (sc === quote || sc === '\n' || sc === '\r') {
          if (sc === quote) i += 1;
          break;
        }
        i += 1;
      }
      nonCodeSpans.push([start, i]);
      canStartRegex = false;
      pendingControlParen = false;
      afterDot = false;
      continue;
    }

    // Template literal `` `...` ``
    if (ch === '`') {
      const start = i;
      i += 1;
      while (i < len) {
        const tc = src[i];
        if (tc === '\\') {
          i += src[i + 1] === '\r' && src[i + 2] === '\n' ? 3 : 2;
          continue;
        }
        if (tc === '`') {
          i += 1;
          nonCodeSpans.push([start, i]);
          blankRange(start, i);
          canStartRegex = false;
          pendingControlParen = false;
          afterDot = false;
          break;
        }
        if (tc === '$' && src[i + 1] === '{') {
          i += 2;
          nonCodeSpans.push([start, i]);
          blankRange(start, i);
          templateBraceDepthStack.push(braceDepth);
          canStartRegex = true;
          pendingControlParen = false;
          afterDot = false;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Regex literal `/.../`
    if (ch === '/' && canStartRegex) {
      const start = i;
      i += 1;
      let inCharClass = false;
      while (i < len) {
        const rc = src[i];
        if (rc === '\\') {
          i += 2;
          continue;
        }
        if (rc === '[') {
          inCharClass = true;
          i += 1;
          continue;
        }
        if (rc === ']' && inCharClass) {
          inCharClass = false;
          i += 1;
          continue;
        }
        if (rc === '/' && !inCharClass) {
          i += 1;
          while (i < len && /[a-z]/i.test(src[i])) i += 1;
          break;
        }
        if (rc === '\n' || rc === '\r') {
          break;
        }
        i += 1;
      }
      nonCodeSpans.push([start, i]);
      canStartRegex = false;
      pendingControlParen = false;
      afterDot = false;
      continue;
    }

    // Identifier / keyword (including Unicode ES identifiers)
    const cp = src.codePointAt(i) ?? 0;
    const cpStr = cp > 0xffff ? String.fromCodePoint(cp) : ch;
    if (/^[\p{ID_Start}_$]$/u.test(cpStr)) {
      const start = i;
      i += cpStr.length;
      while (i < len) {
        const nextCp = src.codePointAt(i) ?? 0;
        const nextStr = nextCp > 0xffff ? String.fromCodePoint(nextCp) : src[i];
        if (!/^[\p{ID_Continue}$]$/u.test(nextStr)) break;
        i += nextStr.length;
      }
      const word = src.slice(start, i);
      if (
        !afterDot &&
        braceDepth === 0 &&
        parenStack.length === 0 &&
        bracketDepth === 0 &&
        templateBraceDepthStack.length === 0
      ) {
        if (word === 'export') {
          topLevelExportOffsets.push(start);
        } else if (word === 'import') {
          topLevelImportOffsets.push(start);
        }
      }
      if (!afterDot && CONTROL_HEADER_KEYWORDS.has(word)) {
        pendingControlParen = true;
        canStartRegex = true;
      } else if (!afterDot && REGEX_PRECEDING_KEYWORDS.has(word)) {
        pendingControlParen = false;
        canStartRegex = true;
      } else {
        pendingControlParen = false;
        canStartRegex = false;
      }
      afterDot = false;
      continue;
    }

    // Number (including leading-dot decimals like `.5` and exponents like `1e+2`)
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next))) {
      i = readNumericLiteralEnd(src, i);
      canStartRegex = false;
      pendingControlParen = false;
      afterDot = false;
      continue;
    }

    // Punctuation / operators
    if (ch === '(') {
      parenStack.push(pendingControlParen);
      pendingControlParen = false;
      canStartRegex = true;
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === ')') {
      const wasControl = parenStack.pop() ?? false;
      canStartRegex = wasControl;
      pendingControlParen = false;
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      canStartRegex = true;
      pendingControlParen = false;
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      canStartRegex = true;
      pendingControlParen = false;
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      canStartRegex = true;
      pendingControlParen = false;
      afterDot = false;
      i += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      canStartRegex = false;
      pendingControlParen = false;
      afterDot = false;
      i += 1;
      continue;
    }
    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      canStartRegex = false;
      pendingControlParen = false;
      afterDot = false;
      i += 2;
      continue;
    }
    if (ch === '.') {
      afterDot = true;
      canStartRegex = false;
      pendingControlParen = false;
      i += 1;
      continue;
    }

    canStartRegex = true;
    pendingControlParen = false;
    afterDot = false;
    i += 1;
  }

  return {
    commentAndTemplateMasked: masked.join(''),
    nonCodeSpans,
    topLevelExportOffsets,
    topLevelImportOffsets,
  };
}

export function findSpanAtOffset(
  offset: number,
  spans: Array<[number, number]>,
): [number, number] | null {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = spans[mid];
    if (offset < span[0]) {
      hi = mid - 1;
    } else if (offset >= span[1]) {
      lo = mid + 1;
    } else {
      return span;
    }
  }
  return null;
}

export function isOffsetInSpans(offset: number, spans: Array<[number, number]>): boolean {
  return findSpanAtOffset(offset, spans) !== null;
}

export function skipWs(masked: string, pos: number): number {
  let i = pos;
  const len = masked.length;
  while (i < len) {
    const ch = masked[i];
    if (
      ch === ' ' ||
      ch === '\t' ||
      ch === '\r' ||
      ch === '\n' ||
      ch === '\f' ||
      ch === '\v' ||
      ch === '\uFEFF'
    ) {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

export function skipWsNoNewline(masked: string, pos: number): number {
  let i = pos;
  const len = masked.length;
  while (i < len) {
    const ch = masked[i];
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v' || ch === '\uFEFF') {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

export function readIdentAt(
  masked: string,
  pos: number,
): { text: string; start: number; end: number } | null {
  const len = masked.length;
  if (pos >= len) return null;
  const cp = masked.codePointAt(pos) ?? 0;
  const cpStr = cp > 0xffff ? String.fromCodePoint(cp) : masked[pos];
  if (!/^[\p{ID_Start}_$]$/u.test(cpStr)) return null;
  let i = pos + cpStr.length;
  while (i < len) {
    const ncp = masked.codePointAt(i) ?? 0;
    const nStr = ncp > 0xffff ? String.fromCodePoint(ncp) : masked[i];
    if (!/^[\p{ID_Continue}$]$/u.test(nStr)) break;
    i += nStr.length;
  }
  return { text: masked.slice(pos, i), start: pos, end: i };
}

function isJsIdentContinueChar(str: string, pos: number): boolean {
  if (pos < 0 || pos >= str.length) return false;
  const code = str.charCodeAt(pos);
  // Handle trailing low surrogate by stepping back to its high surrogate
  let cp: number;
  if (code >= 0xdc00 && code <= 0xdfff && pos > 0) {
    const prev = str.charCodeAt(pos - 1);
    cp = prev >= 0xd800 && prev <= 0xdbff ? (str.codePointAt(pos - 1) ?? code) : code;
  } else {
    cp = str.codePointAt(pos) ?? code;
  }
  const ch = cp > 0xffff ? String.fromCodePoint(cp) : String.fromCharCode(cp);
  return /^[\p{ID_Continue}$]$/u.test(ch);
}

export function isPrecededByDotOrIdentPart(masked: string, startIdx: number): boolean {
  if (startIdx > 0 && isJsIdentContinueChar(masked, startIdx - 1)) {
    return true;
  }
  let prevIdx = startIdx - 1;
  while (prevIdx >= 0 && /[ \t\r\n\f\v\uFEFF]/.test(masked[prevIdx])) prevIdx -= 1;
  return prevIdx >= 0 && masked[prevIdx] === '.';
}

export function isFollowedByIdentPart(masked: string, endIdx: number): boolean {
  return endIdx < masked.length && isJsIdentContinueChar(masked, endIdx);
}

export function readNumericLiteralEnd(src: string, pos: number): number {
  const len = src.length;
  let i = pos;
  if (i >= len) return i;
  if (src[i] === '0' && i + 1 < len && /[xXoObB]/.test(src[i + 1])) {
    i += 2;
    while (i < len && /[0-9a-fA-F_]/.test(src[i])) i += 1;
    if (i < len && src[i] === 'n') i += 1;
    return i;
  }
  while (i < len && /[0-9_]/.test(src[i])) i += 1;
  if (i < len && src[i] === '.') {
    i += 1;
    while (i < len && /[0-9_]/.test(src[i])) i += 1;
  }
  if (i < len && (src[i] === 'e' || src[i] === 'E')) {
    let j = i + 1;
    if (j < len && (src[j] === '+' || src[j] === '-')) j += 1;
    if (j < len && /[0-9]/.test(src[j])) {
      i = j;
      while (i < len && /[0-9_]/.test(src[i])) i += 1;
    }
  }
  if (i < len && src[i] === 'n') i += 1;
  return i;
}

export function formatModuleExportNameForClause(name: string): string {
  return /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(name) ? name : JSON.stringify(name);
}

export function readStringLiteralAt(
  src: string,
  spans: Array<[number, number]>,
  pos: number,
): { value: string; raw: string; start: number; end: number } | null {
  if (pos >= src.length) return null;
  const ch = src[pos];
  if (ch !== "'" && ch !== '"') return null;
  const span = findSpanAtOffset(pos, spans);
  if (!span || span[0] !== pos) return null;
  const raw = src.slice(span[0], span[1]);
  return {
    value: decodeJsStringLiteral(raw),
    raw,
    start: span[0],
    end: span[1],
  };
}

export function readModuleExportNameAt(
  src: string,
  masked: string,
  spans: Array<[number, number]>,
  pos: number,
): { value: string; isString: boolean; start: number; end: number } | null {
  const str = readStringLiteralAt(src, spans, pos);
  if (str) {
    return { value: str.value, isString: true, start: str.start, end: str.end };
  }
  const id = readIdentAt(masked, pos);
  if (id) {
    return { value: id.text, isString: false, start: id.start, end: id.end };
  }
  return null;
}

export function skipBalancedDelim(
  src: string,
  spans: Array<[number, number]>,
  pos: number,
  openCh: string,
  closeCh: string,
): number {
  if (pos >= src.length || src[pos] !== openCh) return -1;
  let depth = 1;
  let i = pos + 1;
  const len = src.length;
  while (i < len && depth > 0) {
    const span = findSpanAtOffset(i, spans);
    if (span) {
      i = span[1];
      continue;
    }
    const ch = src[i];
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) depth -= 1;
    i += 1;
  }
  return depth === 0 ? i : -1;
}

export function skipOptionalImportAttributes(
  src: string,
  masked: string,
  spans: Array<[number, number]>,
  pos: number,
): number {
  const afterWs = skipWsNoNewline(masked, pos);
  const id = readIdentAt(masked, afterWs);
  if (!id || (id.text !== 'with' && id.text !== 'assert')) return pos;
  const bracePos = skipWs(masked, id.end);
  if (masked[bracePos] !== '{') return pos;
  const afterBrace = skipBalancedDelim(src, spans, bracePos, '{', '}');
  return afterBrace > 0 ? afterBrace : pos;
}

export function skipOptionalSemicolon(masked: string, pos: number): number {
  const next = skipWs(masked, pos);
  return masked[next] === ';' ? next + 1 : pos;
}

export function parseNamedListRange(
  src: string,
  masked: string,
  spans: Array<[number, number]>,
  innerStart: number,
  innerEnd: number,
): Array<{ first: string; second: string }> {
  const items: Array<{ first: string; second: string }> = [];
  let pos = innerStart;
  while (pos < innerEnd) {
    pos = skipWs(masked, pos);
    if (pos >= innerEnd) break;
    if (masked[pos] === ',') {
      pos += 1;
      continue;
    }
    const first = readModuleExportNameAt(src, masked, spans, pos);
    if (!first) break;
    pos = skipWs(masked, first.end);
    let second = first.value;
    const maybeAs = readIdentAt(masked, pos);
    if (maybeAs && maybeAs.text === 'as') {
      const aliased = readModuleExportNameAt(src, masked, spans, skipWs(masked, maybeAs.end));
      if (aliased) {
        second = aliased.value;
        pos = aliased.end;
      } else {
        pos = maybeAs.end;
      }
    }
    items.push({ first: first.value, second });
    pos = skipWs(masked, pos);
    if (pos < innerEnd && masked[pos] === ',') pos += 1;
  }
  return items;
}
