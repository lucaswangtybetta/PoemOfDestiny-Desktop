export function isVersionLessThan(a: string, b: string) {
  const parts = (value: string) => String(value || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const left = parts(a), right = parts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff < 0;
  }
  return false;
}

export function presetManager(selected: () => string, names: () => string[]) {
  return {
    getSelectedPresetName: selected,
    getPresetList: () => ({ presets: {}, preset_names: Object.fromEntries(names().map((name, i) => [name, i])) }),
  };
}

export const ST_POPUP_TYPE = {
  TEXT: 1,
  CONFIRM: 2,
  INPUT: 3,
  DISPLAY: 4,
  CROP: 5,
} as const;

export const ST_POPUP_RESULT = {
  AFFIRMATIVE: 1,
  NEGATIVE: 0,
  CANCELLED: null,
  CUSTOM1: 1001, CUSTOM2: 1002, CUSTOM3: 1003,
  CUSTOM4: 1004, CUSTOM5: 1005, CUSTOM6: 1006,
  CUSTOM7: 1007, CUSTOM8: 1008, CUSTOM9: 1009,
} as const;
