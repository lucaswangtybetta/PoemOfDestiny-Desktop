// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { mountStatusAtlas } from './status-atlas/mount';
import { applyRegexScripts, splitFloorSegments } from '../../core/regex-engine';
import type { RegexScript } from '../../core/types';
import type { StoryTurnItem } from '../app-model';

// Only move a standalone status widget. Mixed text, captures and other card rules
// still need the floor's normal regex pipeline.
export function detachStatusWidget(rules: RegexScript[], enabled: boolean) {
  if (enabled) {
    const anchor = '<StatusPlaceHolderImpl/>';
    for (const rule of rules) {
      if (rule.scriptName?.trim() !== '状态栏' || rule.findRegex !== anchor) continue;
      const output = applyRegexScripts(anchor, [rule], { placement: 2, target: 'display', depth: 0 });
      const parts = splitFloorSegments(output);
      if (parts.length === 1 && parts[0].kind === 'widget') {
        // Still consume explicit anchors, even in raw-tag mode and beyond the
        // original depth limit. An empty replacement never creates a missing anchor.
        const stripAnchor = { ...rule, replaceString: '', minDepth: null, maxDepth: null };
        return { html: mountStatusAtlas(parts[0].html), rules: rules.map(r => r === rule ? stripAnchor : r) };
      }
    }
  }
  return { rules, html: undefined };
}

export function statusFloors(turns: StoryTurnItem[], earlier: StoryTurnItem[] = []) {
  const seen = new Set<string>();
  return [...earlier, ...turns].reverse().filter(turn => {
    if (turn.userOnly || !turn.turnId || seen.has(turn.turnId)) return false;
    seen.add(turn.turnId);
    return true;
  });
}
