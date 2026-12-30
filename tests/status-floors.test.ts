// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { describe, expect, it } from 'vitest';
import { local } from '../src/ui/compat/embedded/resources';
import type { RegexScript } from '../src/core/types.js';
import { applyRegexScripts, splitFloorSegments } from '../src/core/regex-engine.js';
import type { StoryTurnItem } from '../src/ui/app-model.js';
import { detachStatusWidget, statusFloors } from '../src/ui/reader/status-floors.js';

const anchor = '<StatusPlaceHolderImpl/>';
const widget = '<body><script>window.showStatus()</script></body>';
const rule: RegexScript = {
  scriptName: '状态栏', findRegex: anchor, replaceString: widget,
  placement: [2], disabled: false, markdownOnly: true, maxDepth: 2,
};

describe('reader status panel', () => {
  it('restores only the known atlas at render time without mutating the saved card', () => {
    const original = '<body><script>/* destiny:resource-root */' +
      'const config={"key":"命定之诗","version":"1.2.2"};' +
      'var found = await resolve(config, "frontend/status/index.html");</script></body>';
    const cardRule = { ...rule, replaceString:original };
    const before = local.statusPanel;
    let html: string | undefined;
    try {
      delete local.statusPanel;
      expect(detachStatusWidget([cardRule], true).html).toBe(original);
      local.statusPanel = 'dGVzdA==';
      html = detachStatusWidget([cardRule],true).html ?? undefined;
    } finally {
      if (before === undefined) delete local.statusPanel;
      else local.statusPanel = before;
    }
    expect(html).toContain('STAR_ATLAS_V2');
    expect(cardRule.replaceString).toBe(original);
    for (const other of [original.replace('1.2.2','2.0.0'), original.replace('命定之诗','其他'),
      original.replace('frontend/status','custom/status'), html!]) {
      expect(detachStatusWidget([{...rule,replaceString:other}],true).html).toBe(other);
    }
  });

  it('moves the card widget only, without changing the card or duplicating it in prose', () => {
    const other = { ...rule, scriptName: '旁白', findRegex: '叙述', replaceString: '正文', maxDepth: null };
    const result = detachStatusWidget([other, rule], true);
    expect(result.html).toContain('showStatus');
    expect(result.rules[0]).toBe(other);
    expect(rule.replaceString).toBe(widget);
    for (const depth of [0, 2, 15]) {
      for (const text of ['叙述', '叙述' + anchor, '叙述' + anchor + anchor]) {
        const prose = applyRegexScripts(text, result.rules, {
          placement: 2, target: 'display', depth, supplyMissingStatusPlaceholder: true,
        });
        expect(prose).toBe('正文');
        expect(splitFloorSegments(prose).some(p => p.kind === 'widget')).toBe(false);
      }
    }
  });

  it('preserves unrelated, disabled, non-display and non-widget rules', () => {
    for (const patch of [
      { disabled: true }, { placement: [1] }, { strictPlacement: true, placement: [] },
      { markdownOnly: false, promptOnly: true }, { minDepth: 2 },
      { scriptName: '其他卡片' }, { findRegex: '别的内容' }, { replaceString: '普通文字' },
    ]) {
      const original = [{ ...rule, ...patch }];
      expect(detachStatusWidget(original, true)).toEqual({ rules: original, html: undefined });
    }
    expect(detachStatusWidget([rule], false).html).toBeUndefined();
  });

  it('lists saved replies newest first by stable ID, including earlier pages, without changing the transcript', () => {
    const turn = (index: number): StoryTurnItem => ({
      turnId: 't' + index, index, narrative: 'reply', createdAt: '2026-12-29',
    });
    const current = [turn(2), turn(3), { ...turn(4), userOnly: true as const }];
    const earlier = [turn(1), { ...turn(2), narrative: 'overlap' }];
    expect(statusFloors(current, earlier)).toEqual([current[1], current[0], earlier[0]]);
    expect(current[0].index).toBe(2);
    expect(statusFloors([])).toEqual([]);
    expect(statusFloors([current[2]])).toEqual([]);
  });
});
