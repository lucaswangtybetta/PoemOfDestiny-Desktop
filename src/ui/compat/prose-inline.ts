// The reader has already escaped the prose and generated its own Markdown.
// Restore only bare, paired typography tags and line breaks. This keeps the
// paragraph in the reader's theme without passing arbitrary HTML to the DOM.
const inline = /<code>[^<]*<\/code>|\\?&lt;(?:(br)[ \t]*\/?|(\/?)(b|strong|i|em|u|s|del|ins|mark|small|sub|sup))[ \t]*&gt;/gi;

export function restoreInlineProse(escaped: string): string {
  if (!escaped.includes('&lt;')) return escaped;
  const parts: string[] = [];
  const open: { name: string; index: number }[] = [];
  let cursor = 0;
  for (const match of escaped.matchAll(inline)) {
    if (!match[1] && !match[3]) continue; // literal code, including its escaped tags
    parts.push(escaped.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    if (match[1]) {
      parts.push('<br>');
      continue;
    }
    const name = match[3].toLowerCase();
    if (!match[2]) {
      open.push({ name, index: parts.length });
    } else if (open.at(-1)?.name === name) {
      const start = open.pop()!;
      parts[start.index] = '<' + name + '>';
      parts.push('</' + name + '>');
      continue;
    }
    // Unmatched tags stay literal and cannot style the rest of the floor.
    parts.push(match[0]);
  }
  return parts.join('') + escaped.slice(cursor);
}
