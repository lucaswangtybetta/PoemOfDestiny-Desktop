import { describe, expect, it } from 'vitest';
import type { PresetSummary } from '../src/ui/app-model';
import { syncCompletionSettings } from '../src/ui/completion-settings';

const preset: PresetSummary = {
  id: 'rain', name: 'Rain', regexCount: 0, samplingMeta: { temperature: 0.5 },
  prompts: [{
    identifier: 'main', name: 'Main', role: 'system', enabled: true,
    marker: false, isSectionHeader: false, charLength: 9,
  }],
};

describe('completion settings used by host extensions', () => {
  it('refreshes the same preset in place and keeps live script additions', () => {
    const main = { identifier: 'main', name: 'Old', content: 'script edit' };
    const extra = { identifier: 'extra', content: 'runtime' };
    const prompts = [main, extra];
    const prompt_order = [
      { character_id: 100000, order: [] },
      { character_id: 100001, order: [{ identifier: 'extra', enabled: false }] },
    ];
    const settings = { prompts, prompt_order, extensions: { regex_scripts: ['custom'] } };
    syncCompletionSettings(settings, preset, false);
    expect(settings.prompts).toBe(prompts);
    expect(settings.prompts[0]).toBe(main);
    expect(main).toMatchObject({ name: 'Main', content: 'script edit', enabled: true });
    expect(settings.prompts[1]).toBe(extra);
    expect(settings.prompt_order).toBe(prompt_order);
    expect(prompt_order[1].order).toEqual([
      { identifier: 'main', enabled: true }, { identifier: 'extra', enabled: false },
    ]);
    expect(settings.extensions.regex_scripts).toEqual(['custom']);
  });

  it('does not carry prompt text, sampling overrides or regexes into another preset', () => {
    const settings: Record<string, unknown> = {
      top_p: 0.8, prompts: [{ identifier: 'main', content: 'previous text' }, { identifier: 'extra' }],
      extensions: { regex_scripts: ['previous script'] },
    };
    syncCompletionSettings(settings, preset, true);
    expect(settings.top_p).toBeUndefined();
    expect(settings.temperature).toBe(0.5);
    expect(settings.prompts).toEqual([expect.objectContaining({ identifier: 'main', content: '' })]);
    expect(settings.extensions).toEqual({ regex_scripts: [] });
  });
});
