import { scanModuleImportExportStatements } from './extension-parser';
import {
  decodeJsStringLiteral, isOffsetInSpans, isPrecededByDotOrIdentPart, isFollowedByIdentPart, type JsMaskAnalysis,
} from './extension-lexer';
import { extension_prompt_roles, extension_prompt_types, MAX_INJECTION_DEPTH } from './extension-prompts';
import { ST_COMPAT_VERSION } from '../../core/types';

// 两种加载方式共用 ST 导出表和文本替换规则。新增宿主符号时同时验证命名导入和命名空间访问。

export const ST_KNOWN_EXPORT_NAMES = [
  'displayVersion',
  'MacrosParser', 'macros', 'substituteParams', 'substituteParamsExtended',
  'streamingProcessor',
  'promptManager',
  'MessageCollection',
  'Message',
  'sendOpenAIRequest',
  'getPresetManager',
  'equalsIgnoreCaseAndAccents',
  'getSanitizedFilename',
  'getRequestHeaders',
  'generateRaw',
  'generateQuietPrompt',
  'stopGeneration',
  'renderExtensionTemplateAsync',
  'callGenericPopup',
  'callPopup',
  'Popup',
  'POPUP_TYPE',
  'POPUP_RESULT',
  'extension_prompt_types',
  'extension_prompt_roles',
  'MAX_INJECTION_DEPTH',
  'extension_prompts',
  'extensionPrompts',
  'setExtensionPrompt',
  'getExtensionPrompt',
  'getExtensionPromptByName',
  'getExtensionPromptMaxDepth',
  'getExtensionPromptRoleByName',
  'world_names', 'selected_world_info', 'world_info', 'METADATA_KEY',
  'loadWorldInfo', 'saveWorldInfo', 'deleteWorldInfo', 'updateWorldInfoList',
  'chat_completion_sources',
  'oai_settings',
  'extension_settings',
  'extensionNames',
  'EjsTemplate',
  'event_types',
  'eventSource',
  'SlashCommandParser',
  'SlashCommand',
  'SlashCommandArgument',
  'SlashCommandNamedArgument',
  'SlashCommandEnumValue',
  'ARGUMENT_TYPE',
  'registerSlashCommand',
  'executeSlashCommandsWithOptions',
  'executeSlashCommands',
  'this_chid',
  'chat',
  'chat_metadata',
  'messageFormatting', 'updateMessageBlock', 'saveChat', 'saveChatConditional', 'saveMetadata', 'saveMetadataDebounced', 'saveSettings', 'saveSettingsDebounced',
  'power_user',
  'delay',
  'debounce',
  'translate',
  'getContext',
] as const;

const chatCompletionSources = Object.fromEntries(
  ('OPENAI CLAUDE OPENROUTER AI21 MAKERSUITE VERTEXAI MISTRALAI CUSTOM COHERE PERPLEXITY GROQ ' +
   'ELECTRONHUB CHUTES NANOGPT DEEPSEEK AIMLAPI XAI POLLINATIONS MOONSHOT FIREWORKS COMETAPI ' +
   'AZURE_OPENAI ZAI SILICONFLOW WORKERS_AI MINIMAX').split(' ').map(name => [name, name.toLowerCase()]),
);

export const ST_MODULE_STUB_PREAMBLE = [
  "const __TAVERN_HOST_WIN__ = typeof window !== 'undefined' ? window : globalThis;",
  'const __TAVERN_ST_KNOWN_EXPORTS__ = {',
  `  displayVersion: ${JSON.stringify(ST_COMPAT_VERSION)},`,
  '  streamingProcessor: null,',
  '  promptManager: {',
  '    preparePrompt: (p) => p,',
  '    setChatCompletion: () => {},',
  '    getPromptOrderForCharacter: () => [],',
  '    getActiveGroupCharacters: () => [],',
  '  },',
  '  MessageCollection: class MessageCollection {},',
  '  Message: class Message {},',
  '  sendOpenAIRequest: async (...args) => {',
  '    const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.sendOpenAIRequest;',
  "    if (typeof fn !== 'function') throw new Error('当前宿主未提供 sendOpenAIRequest');",
  '    return fn(...args);',
  '  },',
  '  getPresetManager: () => null,',
  "  equalsIgnoreCaseAndAccents: (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase(),",
  "  getSanitizedFilename: (s) => String(s ?? '').replace(/[^a-z0-9_\\-\\u4e00-\\u9fa5]/gi, '_'),",
  '  getRequestHeaders: () => __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.getRequestHeaders?.() ?? ({ "Content-Type": "application/json" }),',
  '  generateRaw: (...args) => {',
  '    const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.generateRaw;',
  "    if (typeof fn === 'function') return fn(...args);",
  "    return Promise.reject(new Error('generateRaw 需要先在扩展内填写第三方外部模型 API 地址，并在「状态与设置 → 外部连接」中开启外部模型 API 转发开关。'));",
  '  },',
  '  generateQuietPrompt: (...args) => {',
  '    const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.generateQuietPrompt;',
  "    if (typeof fn === 'function') return fn(...args);",
  "    return Promise.reject(new Error('generateQuietPrompt 需要先在扩展内填写第三方外部模型 API 地址，并在「状态与设置 → 外部连接」中开启外部模型 API 转发开关。'));",
  '  },',
  '  renderExtensionTemplateAsync: (...args) => {',
  '    const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.renderExtensionTemplateAsync;',
  "    return typeof fn === 'function' ? fn(...args) : Promise.resolve('<div></div>');",
  '  },',
  '  callGenericPopup: (...args) => {',
  '    const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.callGenericPopup;',
  "    return typeof fn === 'function' ? fn(...args) : Promise.resolve(0);",
  '  },',
  '  callPopup: (...args) => {',
  '    const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.callGenericPopup;',
  "    return typeof fn === 'function' ? fn(...args) : Promise.resolve(0);",
  '  },',
  '  Popup: class Popup {',
  '    constructor(content, type, inputValue, customInputs) {',
  '      this.content = content; this.type = type; this.inputValue = inputValue; this.customInputs = customInputs; this.result = 0;',
  '    }',
  '    async show() {',
  '      const fn = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.callGenericPopup;',
  "      this.result = typeof fn === 'function' ? await fn(this.content, this.type, this.inputValue, this.customInputs) : 0;",
  '      return this.result;',
  '    }',
  '  },',
  '  get POPUP_TYPE() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.POPUP_TYPE ?? ({ TEXT: 1, CONFIRM: 2, INPUT: 3, DISPLAY: 4, CROP: 5 }); },',
  '  POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0, CANCELLED: null, CUSTOM1: 2, CUSTOM2: 3, CUSTOM3: 4 },',
  `  chat_completion_sources: ${JSON.stringify(chatCompletionSources)},`,
  `  extension_prompt_types: ${JSON.stringify(extension_prompt_types)},`,
  `  extension_prompt_roles: ${JSON.stringify(extension_prompt_roles)},`,
  `  MAX_INJECTION_DEPTH: ${MAX_INJECTION_DEPTH},`,
  '  get extension_prompts() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.extensionPrompts; },',
  '  get oai_settings() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.chatCompletionSettings ?? {}; },',
  '  get extension_settings() { return __TAVERN_HOST_WIN__.extension_settings ?? __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.extensionSettings ?? {}; },',
  '  get extensionNames() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.extensionNames ?? ["third-party/ST-Prompt-Template", "third-party/JS-Slash-Runner", "third-party/MagVarUpdate"]; },',
  '  get EjsTemplate() { return __TAVERN_HOST_WIN__.EjsTemplate; },',
  '  get event_types() { return __TAVERN_HOST_WIN__.event_types ?? __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.eventTypes ?? {}; },',
  '  get this_chid() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.characterId; },',
  '  get chat_metadata() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.chatMetadata ?? {}; },',
  ...['messageFormatting', 'updateMessageBlock', 'saveChat', 'saveChatConditional', 'saveMetadata', 'saveMetadataDebounced', 'saveSettings', 'saveSettingsDebounced'].map(
    name => `  ${name}: (...args) => __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.${name}?.(...args),`,
  ),
  '  get world_names() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.getWorldInfoNames?.() ?? []; },',
  '  get selected_world_info() { return __TAVERN_HOST_WIN__.SillyTavern?.getContext?.()?.globalWorldbookNames ?? []; },',
  '  get world_info() { return { globalSelect: this.selected_world_info }; },',
  "  METADATA_KEY: 'world_info',",
  '  power_user: {},',
  '  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),',
  '  debounce: (fn, timeout = 300) => {',
  '    let timer;',
  '    return function (...args) { clearTimeout(timer); timer = setTimeout(() => fn.apply(this, args), timeout); };',
  '  },',
  "  translate: (text) => String(text ?? ''),",
  '  getContext: () => __TAVERN_HOST_WIN__.SillyTavern?.getContext?.(),',
  '};',
  'const __TAVERN_ST_MODULE_STUB__ = new Proxy(__TAVERN_ST_KNOWN_EXPORTS__, {',
  '  get(target, prop, receiver) {',
  '    if (prop in target) return target[prop];',
  "    if (prop === '__esModule') return true;",
  "    if (prop === 'default') return receiver;",
  "    if (typeof prop === 'symbol') return undefined;",
  '    const ctx = __TAVERN_HOST_WIN__.SillyTavern?.getContext?.();',
  '    if (ctx && prop in ctx) return ctx[prop];',
  '    return undefined;',
  '  },',
  '});',
].join('\n');

export function parseNamedClauseItemsFromText(
  braceExpr: string,
): Array<{ imported: string; local: string }> {
  const inner = braceExpr.trim().replace(/^\{/, '').replace(/\}$/, '');
  const items: Array<{ imported: string; local: string }> = [];
  let pos = 0;
  const len = inner.length;
  const skipLocalWs = () => {
    while (pos < len && /[ \t\r\n\f\v]/.test(inner[pos])) pos += 1;
  };
  const readName = (): string | null => {
    skipLocalWs();
    if (pos >= len) return null;
    if (inner[pos] === '"' || inner[pos] === "'") {
      const q = inner[pos];
      const start = pos;
      pos += 1;
      while (pos < len) {
        if (inner[pos] === '\\') {
          pos += 2;
          continue;
        }
        if (inner[pos] === q) {
          pos += 1;
          break;
        }
        pos += 1;
      }
      return decodeJsStringLiteral(inner.slice(start, pos));
    }
    const cp = inner.codePointAt(pos) ?? 0;
    const cpStr = cp > 0xffff ? String.fromCodePoint(cp) : inner[pos];
    if (!/^[\p{ID_Start}_$]$/u.test(cpStr)) return null;
    const start = pos;
    pos += cpStr.length;
    while (pos < len) {
      const ncp = inner.codePointAt(pos) ?? 0;
      const nStr = ncp > 0xffff ? String.fromCodePoint(ncp) : inner[pos];
      if (!/^[\p{ID_Continue}$]$/u.test(nStr)) break;
      pos += nStr.length;
    }
    return inner.slice(start, pos);
  };
  while (pos < len) {
    skipLocalWs();
    if (pos >= len) break;
    if (inner[pos] === ',') {
      pos += 1;
      continue;
    }
    const first = readName();
    if (first == null) break;
    skipLocalWs();
    let second = first;
    const savePos = pos;
    const maybeAs = readName();
    if (maybeAs === 'as') {
      const aliased = readName();
      if (aliased != null) second = aliased;
    } else {
      pos = savePos;
    }
    items.push({ imported: first, local: second });
    skipLocalWs();
    if (pos < len && inner[pos] === ',') pos += 1;
  }
  return items;
}

function convertNamedImportBraces(braceExpr: string): string {
  const items = parseNamedClauseItemsFromText(braceExpr);
  if (items.length === 0) return '';
  const parts = items.map(({ imported, local }) => {
    const isSimpleIdent = /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(imported);
    if (isSimpleIdent && imported === local && imported !== 'default') {
      return local;
    }
    return `${isSimpleIdent ? imported : JSON.stringify(imported)}: ${local}`;
  });
  return `{ ${parts.join(', ')} }`;
}

export function convertImportClauseToTargetExpr(
  rawClause: string,
  targetExpr: string,
  exactDefault = false,
): string {
  const clause = rawClause.trim();
  const defaultExpr = exactDefault
    ? `(${targetExpr}).default`
    : `(${targetExpr}).default ?? ${targetExpr}`;
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const destruct = convertNamedImportBraces(clause);
    return destruct ? `const ${destruct} = ${targetExpr};` : `void ${targetExpr};`;
  }
  const starMatch = /^\*\s*as\s+([\p{ID_Start}_$][\p{ID_Continue}$]*)$/u.exec(clause);
  if (starMatch) {
    return `const ${starMatch[1]} = ${targetExpr};`;
  }
  const commaIdx = clause.indexOf(',');
  if (commaIdx > 0) {
    const defPart = clause.slice(0, commaIdx).trim();
    const restPart = clause.slice(commaIdx + 1).trim();
    const stmts = [`const ${defPart} = ${defaultExpr};`];
    if (restPart.startsWith('{') && restPart.endsWith('}')) {
      const destruct = convertNamedImportBraces(restPart);
      if (destruct) stmts.push(`const ${destruct} = ${targetExpr};`);
    } else {
      const restStar = /^\*\s*as\s+([\p{ID_Start}_$][\p{ID_Continue}$]*)$/u.exec(restPart);
      if (restStar) {
        stmts.push(`const ${restStar[1]} = ${targetExpr};`);
      }
    }
    return stmts.join(' ');
  }
  if (/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(clause)) {
    return `const ${clause} = ${defaultExpr};`;
  }
  return `void ${targetExpr};`;
}

export function convertCyclicImportClause(rawClause: string, targetRelJson: string): string {
  const clause = rawClause.trim();
  const bindNamedList = (braceExpr: string): string => {
    const items = parseNamedClauseItemsFromText(braceExpr);
    if (items.length === 0) return `void __TAVERN_CYCLE_NS__(${targetRelJson});`;
    return items
      .map(
        ({ imported, local }) =>
          `const ${local} = __TAVERN_CYCLE_BIND__(${targetRelJson}, ${JSON.stringify(imported)});`,
      )
      .join(' ');
  };

  if (clause.startsWith('{') && clause.endsWith('}')) {
    return bindNamedList(clause);
  }
  const starMatch = /^\*\s*as\s+([\p{ID_Start}_$][\p{ID_Continue}$]*)$/u.exec(clause);
  if (starMatch) {
    return `const ${starMatch[1]} = __TAVERN_CYCLE_NS__(${targetRelJson});`;
  }
  const commaIdx = clause.indexOf(',');
  if (commaIdx > 0) {
    const defPart = clause.slice(0, commaIdx).trim();
    const restPart = clause.slice(commaIdx + 1).trim();
    const stmts = [`const ${defPart} = __TAVERN_CYCLE_BIND__(${targetRelJson}, "default");`];
    if (restPart.startsWith('{') && restPart.endsWith('}')) {
      stmts.push(bindNamedList(restPart));
    } else {
      const restStar = /^\*\s*as\s+([\p{ID_Start}_$][\p{ID_Continue}$]*)$/u.exec(restPart);
      if (restStar) {
        stmts.push(`const ${restStar[1]} = __TAVERN_CYCLE_NS__(${targetRelJson});`);
      }
    }
    return stmts.join(' ');
  }
  if (/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(clause)) {
    return `const ${clause} = __TAVERN_CYCLE_BIND__(${targetRelJson}, "default");`;
  }
  return `void __TAVERN_CYCLE_NS__(${targetRelJson});`;
}

export function replaceRanges(
  src: string,
  edits: Array<{ start: number; end: number; replacement: string }>,
): string {
  if (edits.length === 0) return src;
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const parts: string[] = [];
  let cursor = 0;
  for (const edit of sorted) {
    if (edit.start < cursor) continue;
    parts.push(src.slice(cursor, edit.start), edit.replacement);
    cursor = edit.end;
  }
  parts.push(src.slice(cursor));
  return parts.join('');
}

export function collectSourceMapStripEdits(
  src: string,
  spans: Array<[number, number]>,
): Array<{ start: number; end: number; replacement: string }> {
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  for (const [start, end] of spans) {
    if (src[start] === '/' && src[start + 1] === '/') {
      const comment = src.slice(start, end);
      if (/^\/\/[#@][ \t]*sourceMappingURL=/i.test(comment)) {
        edits.push({ start, end, replacement: '' });
      }
    }
  }
  return edits;
}

export function collectImportMetaEdits({ commentAndTemplateMasked: code, nonCodeSpans }: JsMaskAnalysis) {
  const edits = [];
  for (const { index, 0: match } of code.matchAll(/\bimport\.meta\.url\b/g)) {
    const end = index + match.length;
    if (isOffsetInSpans(index, nonCodeSpans) || isPrecededByDotOrIdentPart(code, index) ||
        isFollowedByIdentPart(code, end)) continue;
    edits.push({ start: index, end, replacement: '__TAVERN_EXT_META_URL__' });
  }
  return edits;
}

export function rewriteManagedExtensionModuleJs(
  jsText: string,
  ext: { id: string; jsFile: string },
  rawOrigin?: string,
): { syntheticMetaUrl: string; patchedJs: string } {
  const origin =
    rawOrigin && rawOrigin !== 'null' && /^https?:\/\//i.test(rawOrigin)
      ? rawOrigin
      : 'https://tavern.local';
  const cleanJsFile = ext.jsFile.split(/[?#]/, 1)[0].replace(/^(?:\.\/|\/)+/, '');
  const syntheticMetaUrl = new URL(
    `/scripts/extensions/third-party/${ext.id}/${cleanJsFile}`,
    origin,
  ).href;
  const cleanSource = String(jsText ?? '').replace(/^\uFEFF/, '');
  const rewritten = rewriteHostImports(cleanSource, false, syntheticMetaUrl);
  const patchedJs =
    `const __TAVERN_EXT_META_URL__ = ${JSON.stringify(syntheticMetaUrl)};\n` +
    (rewritten ?? cleanSource);
  return { syntheticMetaUrl, patchedJs };
}

function isHostImport(spec: string, allowRelative: boolean, base?: string) {
  if (!allowRelative && !spec.startsWith('/')) return false;
  if (!/^(?:\.{1,2}\/|\/(?!\/)|https?:\/\/)/i.test(spec)) return false;
  try {
    const url = new URL(spec, base ?? 'https://tavern.local/');
    return (url.origin === 'https://tavern.local' || (base && url.origin === new URL(base).origin) || (typeof location !== 'undefined' && url.origin === location.origin)) &&
      /^\/(?:script\.js$|scripts\/(?!extensions\/)|lib\/)/i.test(url.pathname);
  } catch { return false; }
}

// 只改扫描器确认的 import，避免改写字符串、示例代码、注释和第三方文件。
// 经典脚本在全局运行，按需在表达式内创建代理，避免多个脚本重复声明顶层变量。
function rewriteHostImports(source: string, classic: boolean, base?: string) {
  if (!/\bimport\b/.test(source)) return null;
  const { statements, analysis } = scanModuleImportExportStatements(source);
  const edits = base ? collectImportMetaEdits(analysis) : [];
  let needsStub = false;
  for (const { kind, start, end, spec, clause } of statements) {
    if (!isHostImport(spec, !classic, base)) continue;
    const stub = '__TAVERN_ST_MODULE_STUB__';
    if (kind === 'dynamic-import') {
      const target = classic ? '(() => {\n' + ST_MODULE_STUB_PREAMBLE + '\nreturn ' + stub + ';\n})()' : stub;
      edits.push({ start, end, replacement: 'Promise.resolve(' + target + ')' });
    } else if (!classic && (kind === 'static-import' || kind === 'side-effect-import')) {
      edits.push({ start, end, replacement: clause ? convertImportClauseToTargetExpr(clause, stub) : 'void ' + stub + ';' });
    } else continue;
    needsStub = !classic;
  }
  if (!edits.length) return null;
  return (needsStub ? ST_MODULE_STUB_PREAMBLE + '\n' : '') + replaceRanges(source, edits);
}

export function rewriteClassicHostImports(source: string) {
  return rewriteHostImports(source, true) ?? source;
}

export function rewriteStInternalModuleScript(jsText: string) {
  return rewriteHostImports(jsText, false);
}
