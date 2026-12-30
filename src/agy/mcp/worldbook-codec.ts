import type { Lorebook } from '../../core/types.js';
import { worldInfoEntryKey } from '../../core/world-info.js';
import { getEntryDisplayIndex } from './asset-metadata.js';

// 助手脚本使用 entryKey 区分同名条目，不能按界面排序或数字 uid 重新定位。
export function serializeWorldbookEntryForSandbox(e: Lorebook['entries'][number]) {
  return {
    uid: /^(0|[1-9]\d*)$/.test(e.uid) && Number.isSafeInteger(Number(e.uid)) ? Number(e.uid) : e.uid,
    entryKey: worldInfoEntryKey(e),
    name: e.comment,
    comment: e.comment,
    enabled: e.enabled,
    disable: !e.enabled,
    content: e.content,
    keys: e.keys,
    secondary_keys: e.secondaryKeys,
    constant: e.constant,
    selective: e.selective,
    selective_logic: e.selectiveLogic,
    order: e.order,
    ...(getEntryDisplayIndex(e) !== undefined ? { displayIndex: getEntryDisplayIndex(e) } : {}),
    position: e.position,
    depth: e.depth,
    role: e.role,
    case_sensitive: e.caseSensitive,
    match_whole_words: e.matchWholeWords,
    exclude_recursion: e.excludeRecursion,
    prevent_recursion: e.preventRecursion,
    delay_until_recursion: e.delayUntilRecursion,
    strategy: {
      type: e.constant ? ('constant' as const) : ('selective' as const),
      keys: e.keys,
      keys_secondary: {
        logic:
          e.selectiveLogic === 3
            ? 'and_all'
            : e.selectiveLogic === 2
              ? 'not_any'
              : e.selectiveLogic === 1
                ? 'not_all'
                : 'and_any',
        keys: e.secondaryKeys,
      },
      scan_depth: e.scanDepth ?? ('same_as_global' as const),
    },
  };
}

export function normalizeSandboxEntryToLorebookEntry(
  raw: Record<string, unknown>,
  fallbackIndex: number,
): Lorebook['entries'][number] {
  const strat =
    raw.strategy && typeof raw.strategy === 'object'
      ? (raw.strategy as Record<string, unknown>)
      : null;
  const stratSec =
    strat?.keys_secondary && typeof strat.keys_secondary === 'object'
      ? (strat.keys_secondary as Record<string, unknown>)
      : null;
  const keys = Array.isArray(raw.keys)
    ? raw.keys.map(String)
    : Array.isArray(strat?.keys)
      ? (strat.keys as unknown[]).map(String)
      : [];
  const secondaryKeys = Array.isArray(raw.secondary_keys)
    ? raw.secondary_keys.map(String)
    : Array.isArray(raw.secondaryKeys)
      ? raw.secondaryKeys.map(String)
      : Array.isArray(stratSec?.keys)
        ? (stratSec.keys as unknown[]).map(String)
        : [];
  const constant =
    typeof raw.constant === 'boolean'
      ? raw.constant
      : strat?.type === 'constant';
  const enabled =
    typeof raw.enabled === 'boolean'
      ? raw.enabled
      : typeof raw.disable === 'boolean'
        ? !raw.disable
        : true;
  const rawLogic = raw.selective_logic ?? raw.selectiveLogic;
  let selectiveLogic: 0 | 1 | 2 | 3 = 0;
  if (rawLogic === 1 || rawLogic === 2 || rawLogic === 3) {
    selectiveLogic = rawLogic;
  } else if (stratSec?.logic === 'and_all') {
    selectiveLogic = 3;
  } else if (stratSec?.logic === 'not_any') {
    selectiveLogic = 2;
  } else if (stratSec?.logic === 'not_all') {
    selectiveLogic = 1;
  }
  const posRaw = String(raw.position ?? 'after_char');
  const position: 'before_char' | 'after_char' | 'in_chat' =
    posRaw === 'before_char' || posRaw === 'in_chat' ? posRaw : 'after_char';
  const roleRaw = raw.role;
  const role: 'system' | 'user' | 'assistant' | undefined =
    roleRaw === 'system' || roleRaw === 'user' || roleRaw === 'assistant' ? roleRaw : undefined;
  return {
    uid:
      raw.uid !== undefined && raw.uid !== null && String(raw.uid) !== ''
        ? String(raw.uid)
        : `wb-${Date.now()}-${fallbackIndex}`,
    keys,
    secondaryKeys,
    selective: typeof raw.selective === 'boolean' ? raw.selective : !constant,
    selectiveLogic,
    constant,
    content: typeof raw.content === 'string' ? raw.content : '',
    comment:
      typeof raw.comment === 'string'
        ? raw.comment
        : typeof raw.name === 'string'
          ? raw.name
          : '',
    enabled,
    order: typeof raw.order === 'number' && !Number.isNaN(raw.order) ? raw.order : 100,
    position,
    depth: typeof raw.depth === 'number' ? raw.depth : undefined,
    role,
    caseSensitive:
      typeof raw.case_sensitive === 'boolean'
        ? raw.case_sensitive
        : typeof raw.caseSensitive === 'boolean'
          ? raw.caseSensitive
          : undefined,
    matchWholeWords:
      typeof raw.match_whole_words === 'boolean'
        ? raw.match_whole_words
        : typeof raw.matchWholeWords === 'boolean'
          ? raw.matchWholeWords
          : undefined,
    excludeRecursion:
      typeof raw.exclude_recursion === 'boolean'
        ? raw.exclude_recursion
        : typeof raw.excludeRecursion === 'boolean'
          ? raw.excludeRecursion
          : undefined,
    preventRecursion:
      typeof raw.prevent_recursion === 'boolean'
        ? raw.prevent_recursion
        : typeof raw.preventRecursion === 'boolean'
          ? raw.preventRecursion
          : undefined,
    delayUntilRecursion:
      typeof raw.delay_until_recursion === 'boolean'
        ? raw.delay_until_recursion
        : typeof raw.delayUntilRecursion === 'boolean'
          ? raw.delayUntilRecursion
          : undefined,
    scanDepth:
      typeof strat?.scan_depth === 'number'
        ? strat.scan_depth
        : typeof raw.scanDepth === 'number'
          ? raw.scanDepth
          : undefined,
  };
}
