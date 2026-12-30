// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import type { ArtCard } from '../../core/art-wardrobe.js';
import type { ScriptEntry, ScriptMode } from '../../core/floor-art.js';
import { readImageGen } from './settings.js';

const empty = '（暂无被触发的角色）';
const compact = (title: string) => title.replace(/\s+/g, '');
const missing = (title: string) => new Error('默认编排缺少「' + title + '」占位区，请检查生图提示词。');

// Both marker conventions are in active use. Match the original line breaks,
// but never interpret dollar signs in prose/names as replacement directives.
function fill(text: string, field: string, value: string) {
  const marker = '<' + field + '>';
  const start = text.indexOf(marker);
  if (start < 0) throw missing(field);
  const after = start + marker.length;
  const twin = text.indexOf(marker, after);
  const end = twin < 0 ? text.indexOf('</' + field + '>', after) : twin;
  if (end < 0) throw missing(field);
  return text.slice(0, after) + '\n' + value + (twin < 0 ? '\n' : '\n\n') + text.slice(end);
}

function rosterSection(text: string, names: string) {
  const area = /(当前可用\*\*绘图\*\*特定角色列表[：:]\s*\n\*{5}\s*\n)([\s\S]*?)(\n\*{5})/;
  if (area.test(text)) return text.replace(area, (_, before: string, _old: string, after: string) => before + names + after);
  if (text.includes(empty)) return text.replace(empty, () => names);
  throw missing('可用绘图角色列表');
}

// Always replace saved examples, including for an empty roster and local previews.
export function sequence(mode: ScriptMode, input?: { story: string; cards: ArtCard[] }): ScriptEntry[] {
  const settings = readImageGen();
  const builder = mode === 'builder';
  const entries = builder ? settings.builderLexiconEntries : settings.lexiconEntries;
  const order = builder ? settings.builderPlanningEntries : settings.planningEntries;
  const kind = builder ? '生图建档' : '获取生图提示词';
  const invalid = () => new Error('「' + kind + '」默认编排不完整，请检查条目和顺序。');
  // A fresh installation uses the built-in instructions. If a sequence exists,
  // never silently skip a missing entry, invalid order or unfilled placeholder.
  const absent = (items: unknown) => items == null || (Array.isArray(items) && items.length === 0);
  if (absent(entries) && absent(order)) return [];
  if (!Array.isArray(entries) || !Array.isArray(order) || !order.length) throw invalid();
  const index = new Map<string, ScriptEntry>();
  for (const item of entries) if (item && typeof item.id === 'string') index.set(item.id, item);
  const story = input?.story ?? '〔当前楼层正文〕';
  const names = input ? (input.cards.filter(c => c.enabled && c.kind === 'character')
    .map(c => [c.fields.zhName, c.fields.enName].filter(Boolean).join(builder ? '|' : ' | '))
    .filter(Boolean).join('\n') || empty) : '〔当前存档已启用的角色名单〕';
  let hasStory = false;
  let hasRoster = false;
  const output: ScriptEntry[] = [];
  for (const slot of order) {
    const entry = index.get(slot?.entryId);
    if (!entry || typeof entry.title !== 'string' || typeof entry.content !== 'string' ||
      !['user', 'assistant', 'system'].includes(entry.role)) throw invalid();
    const { role, title } = entry;
    let { content } = entry;
    const key = compact(title);
    if (builder && key === '构建04') {
      // Resolve the roster before the prose: a quote in the floor cannot
      // masquerade as a template marker and leave old names in the payload.
      content = fill(content, '已设计的角色', names);
      content = fill(content, '历史前文', story);
      hasRoster = hasStory = true;
    } else if (!builder && key === '提示词获取14') {
      content = fill(content, '剧情原文', story);
      hasStory = true;
    } else if (!builder && key === '提示词获取05') {
      content = rosterSection(content, names);
      hasRoster = true;
    }
    if (content.trim()) output.push({ role, title, content });
  }
  if (!hasStory || !hasRoster) throw invalid();
  return output;
}

export function defaultMessages(mode: ScriptMode, story: string, cards: ArtCard[]) {
  return sequence(mode, { story, cards }).map(({ role, content }) => ({ role, content }));
}
