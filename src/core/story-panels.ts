export type InfoCardTag = 'item_info' | 'task_info' | 'scene_info';
export type StoryPanel =
  | { kind: 'info'; tag: InfoCardTag; html: string }
  | { kind: 'panel'; tag: 'char_info' | 'action_info'; content: string };

const heading = /^[{｛【]([^{}｛｝【】\n]+)[}｝】]\s*(.*)$/;

export function isActionWidget(html: string) {
  return html.includes('mockBattleText') && html.includes('parseActionInfo(');
}

export function actionSections(content: string) {
  const sections: Array<{ title: string; rows: string[] }> = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const title = heading.exec(line);
    if (title) sections.push({ title: title[1].trim(), rows: [] });
    if (!sections.length) sections.push({ title: '行动记录', rows: [] });
    const row = title ? title[2] : line;
    if (row) sections.at(-1)!.rows.push(row);
  }
  return sections;
}

// The battle/crafting widget silently ignores any line without two outer
// pipes and only understands ASCII braces. Format its display copy alone.
export function actionWidgetInput(match: string): string | undefined {
  const body = /^<action_info>\s*([\s\S]*?)\s*<\/action_info>$/i.exec(match)?.[1];
  // The original widget interpolates $0 into a JS template literal. Keep
  // literal delimiters, markup and macros in the text-only reader instead.
  if (!body || /[\\`]|\$\{|\{\{|<\/?[a-z]/i.test(body)) return;
  const lines = actionSections(body).flatMap(({ title, rows }) => [
    '{' + title + '}',
    ...rows.map(row => '| ' + row.replace(/｜/g, '|').replace(/^\||\|$/g, '').trim() + ' |'),
  ]);
  return '<action_info>\n' + lines.join('\n') + '\n</action_info>';
}

// Display rules run first. Only known visual protocols pass this check.
// Keep arbitrary XML, metadata and active content under the unknown-tag policy.
export function storyPanel(tag: string, inner: string): StoryPanel | undefined {
  const body = inner.trim();
  if (tag === 'char_info' || tag === 'action_info') {
    if (/<\/?[a-z][\w:-]*(?:\s[^>]*)?\/?>/i.test(body)) return;
    const valid = tag === 'char_info'
      ? /^\s*(?:姓名|名字|名称|name)\s*[:：]\s*\S/im.test(body)
      : body.split(/\r?\n/).some(line => heading.test(line.trim())) && /[|｜:：]/.test(body);
    if (valid) return { kind: 'panel', tag, content: body };
  } else if (tag === 'item_info' || tag === 'task_info' || tag === 'scene_info') {
    if (/^<(?:style|div|section|article|aside|main|table|figure|details|header)\b/i.test(body)
      && /<(?:div|section|article|aside|main|table|figure|details)\b[^>]*>/i.test(body)
      && !/<(?:script|iframe|object|embed|html|head|body|form|link|meta|base)\b|[\s/]on[a-z]+\s*=/i.test(body)) {
      return { kind: 'info', tag, html: body };
    }
  }
}
