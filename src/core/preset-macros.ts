import { savedPresetValues } from './managed-preset.js';
import type { MacroContext } from './macro-engine.js';
import type { Preset, PresetMacroSnapshot, ScopedVariablesBuckets } from './types.js';

export interface PresetMacroSource {
  storyKey: string;
  scopes?: ScopedVariablesBuckets;
  snapshot?: PresetMacroSnapshot;
}

export interface PresetSection {
  id: string;
  name: string;
  text: string;
}

// The template may save a slot in one entry and read it much later. Carry an
// opaque marker through the macro engine so a setting containing {{...}} or EJS
// is never executed, and identify exactly which output section used the slot.
export function presetMacros(preset: Preset, ctx: MacroContext, source?: PresetMacroSource) {
  const live = source?.snapshot?.presetId === preset.id ? source.snapshot : undefined;
  const saved = savedPresetValues(preset, ctx, source?.scopes, source?.storyKey ?? '');
  if (!saved && !live) return;
  const values = new Map(live?.values);
  const variables = new Map(saved?.variables);
  for (const [key, value] of live?.variables ?? []) {
    if (/^(__proto__|constructor|prototype)$/.test(key)) continue;
    if (preset.prompts.some(p => p.enabled && !p.unused && p.content.includes('{{getvar::' + key + '}}'))) {
      variables.set(key, value);
    }
  }
  const previous = new Map<string,string|undefined>();
  for (const [key, value] of variables) {
    previous.set(key, Object.hasOwn(ctx.vars, key) ? ctx.vars[key] : undefined);
    ctx.vars[key] = value;
  }
  const slots = new Map<string,number>();
  const results: string[] = [];
  const sections: PresetSection[] = [];
  const marker = /\0ST_SLOT:(\d+)\0/g;
  function mark(raw: string) {
    return raw.replace(/<\|[^<>\r\n|]{1,128}\|>|<(?:user|char|bot|group|charIfNotGroup)>|\{\{[\w.-]+(?::[^{}\r\n]{0,157})?\}\}/giu, token => {
      let index = slots.get(token);
      if (index === undefined) {
        const value = values.get(token) ?? saved?.value(token);
        if (value === undefined) return token;
        index = results.push(value) - 1;
        slots.set(token, index);
      }
      return '\0ST_SLOT:' + index + '\0';
    });
  }
  function expand(raw: string) {
    return raw.replace(marker, (original, index) => results[Number(index)] ?? original);
  }
  function finish() {
    for (const key of Object.keys(ctx.vars)) {
      const value = ctx.vars[key];
      if (typeof value === 'string' && value.includes('\0ST_SLOT:')) ctx.vars[key] = expand(value);
    }
    for (const [key, value] of previous) {
      if (value === undefined) delete ctx.vars[key];
      else ctx.vars[key] = value;
    }
  }
  return { mark, expand, finish, sections, variables };
}
