// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import type { MacroContext } from './macro-engine.js';
import type { Preset, PresetMacroSnapshot, ScopedVariablesBuckets } from './types.js';

type Data = Record<string,unknown>;
const record = (v: unknown): Data => v && typeof v === 'object' && !Array.isArray(v) ? v as Data : {};

function settings(rows: unknown, ctx: MacroContext): string {
  if (!Array.isArray(rows)) return '';
  return rows.map(record).flatMap(row => {
    if (row.enabled === false || typeof row.text !== 'string' || !row.text.trim()) return [];
    const text = row.text.trim().replace(/\{\{\s*(user|char|group|charIfNotGroup)\s*\}\}|<(user|char|bot|group|charIfNotGroup)>/gi,
      (_, a, b) => (a ?? b).toLowerCase() === 'user' ? ctx.user : ctx.char);
    return ['- ' + text.replace(/\r?\n/g, '\n  ')];
  }).join('\n');
}

function pool(source: unknown, female: boolean, random: () => number) {
  const weights = record(source);
  function pick(key: string) {
    const items = Object.entries(record(weights[key])).flatMap(([label,value]) => {
      const weight = Number(value);
      return weight > 0 && weight <= 10 && Number.isInteger(weight) ? [{label,weight}] : [];
    });
    let value = items.reduce((sum, item) => sum + item.weight, 0) * random();
    return items.find(item => (value -= item.weight) < 0)?.label;
  }
  const choices = Array.from({length:3}, () => female
    ? [pick('female_build'), pick('female_bust')].filter(Boolean).join('·')
    : pick('male_build')).filter(Boolean);
  return choices.length ? '[' + choices.join(', ') + ']' : '';
}

// Headless story_get_state and a still-loading frame cannot call the JS registry.
// Read the assistant's persisted managed_values protocol only from the enabled
// script on this preset and save. Never guess from another frame's cached settings.
export function savedPresetValues(
  preset: Preset, ctx: MacroContext, scopes: ScopedVariablesBuckets | undefined, storyKey: string,
) {
  const script = preset.tavernHelperScripts?.find(item => item.enabled &&
    item.data?.managed_values && item.data.managed_values_version != null);
  if (!script) return;
  const saved = script.id ? scopes?.scriptByStoryKey?.[storyKey]?.[script.id] : undefined;
  const values = { ...record(script.data?.managed_values), ...record(saved?.managed_values) };
  const person = values.narration_person;
  const voice = person === 'first' ? '第一' : person === 'second' ? '第二' : '第三';
  const min = String(values.min_hanzi ?? ''), max = String(values.max_hanzi ?? min);
  const length = values.length_mode === 'range' ? min + '—' + max
    : values.length_mode === 'maximum' ? '不多于' + max : '不少于' + min;
  const global = settings(values.global_settings, ctx);
  const random = ctx.rng ?? Math.random;
  const macros: Record<string,() => string> = {
    字数: () => min, 字数要求: () => length, 正文语言: () => String(values.body_language ?? ''),
    思维链语言: () => String(values.thinking_language ?? ''), 战斗回合: () => String(values.combat_rounds ?? ''),
    对白比例: () => String(values.dialogue_ratio ?? ''), 对白轮次: () => String(values.dialogue_round_trips ?? ''),
    人称: () => voice === '第三' ? 'third' : String(person),
    人称要求: () => '必须以' + voice + '人称有限视角创作正文',
    全局设定: () => global, 全局偏好: () => global,
    用户附加设定: () => settings(values.user_additional_settings, ctx),
    女性体型池: () => pool(values.body_pool, true, random),
    男性体型池: () => pool(values.body_pool, false, random),
  };
  const mode = scopes?.chatByStoryKey?.[storyKey]?.destined_discussion_mode;
  return {
    stored: record(saved?.managed_values),
    variables: new Map([['本轮场外讨论', mode === true || mode === 'discussion' ? '1' : '0']]),
    value(token: string) {
      if (/^<user>$/i.test(token)) return ctx.user;
      if (/^<(?:char|bot|group|charIfNotGroup)>$/i.test(token)) return ctx.char;
      if (token === '{{destined_prompt_noise}}') return '';
      if (!token.startsWith('<|')) return;
      const name = token.slice(2, -2);
      if (Object.hasOwn(macros, name)) return macros[name]();
    },
  };
}

// The reader drains its own pending writes before staging. Another open reader
// may still hold yesterday's macro results. Reconcile only values actually
// persisted for this save. Random pools and third-party slots stay untouched.
export function reconcileReaderMacros(snapshot: PresetMacroSnapshot, preset: Preset, ctx: MacroContext,
  scopes: ScopedVariablesBuckets | undefined, storyKey: string): PresetMacroSnapshot {
  if (snapshot.presetId !== preset.id) return snapshot;
  const saved = savedPresetValues(preset,ctx,scopes,storyKey);
  if (!saved) return snapshot;
  const fields: Record<string,string> = {
    人称:'narration_person',人称要求:'narration_person',字数:'min_hanzi',字数要求:'length_mode',
    正文语言:'body_language',思维链语言:'thinking_language',战斗回合:'combat_rounds',
    对白比例:'dialogue_ratio',对白轮次:'dialogue_round_trips',全局设定:'global_settings',
    全局偏好:'global_settings',用户附加设定:'user_additional_settings',
  };
  return {...snapshot,values:snapshot.values.map(([key,value]) => {
    const name = /^<\|([^|]+)\|>$/.exec(key)?.[1];
    const persistedLength = name === '字数要求' &&
      (Object.hasOwn(saved.stored,'min_hanzi') || Object.hasOwn(saved.stored,'max_hanzi'));
    if (name && Object.hasOwn(fields,name) && (persistedLength || Object.hasOwn(saved.stored,fields[name]))) {
      return [key,saved.value(key) ?? value];
    }
    return [key,value];
  })};
}
