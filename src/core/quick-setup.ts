import type { Preset, ScopedVariablesBuckets } from './types.js';

// Only the assistant's writing preferences travel to new games. Other scripts,
// configuration libraries, credentials, summary history and chat variables do not.
const fields = [
  'managed_values_version', 'style_structure_version', 'managed_values',
  'noise_padding', 'input_escape', 'gemini_low_reasoning', 'custom_models', 'model_tail_modes',
] as const;

export function quickSetupValues(data?: Record<string, unknown>) {
  if (!data || !data.managed_values || typeof data.managed_values !== 'object' ||
      Array.isArray(data.managed_values) || data.managed_values_version == null) return;
  return Object.fromEntries(fields.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]));
}

export function seedQuickSetup(scopes: ScopedVariablesBuckets | undefined, preset: Preset | null, storyKey: string) {
  if (!scopes || !preset) return false;
  const saved = scopes.quickSetupByPreset?.[preset.id];
  if (!saved || !preset.tavernHelperScripts?.some(s => s.enabled && s.id === saved.scriptId)) return false;
  const initial = quickSetupValues(saved.values);
  if (!initial || scopes.scriptByStoryKey?.[storyKey]?.[saved.scriptId]) return false;
  const target = (scopes.scriptByStoryKey ??= {})[storyKey] ??= {};
  target[saved.scriptId] = structuredClone(initial);
  return true;
}
