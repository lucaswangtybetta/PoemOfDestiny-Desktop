import { storyPanel } from './story-panels.js';

export type Field = { key: string; value: string };

// Model output may contain unquoted [tags][like this] and multiline notes.
// Group by indentation instead of dropping a sheet on a YAML parse error.
export function characterFields(text: string): Field[] {
  const fields: Field[] = [];
  const lines = text.split(/\r?\n/);
  // storyPanel trims the block, including indentation on its very first line.
  // Restore the common left margin for a nested YAML sheet starting with a name.
  let indent = 0;
  if (/^(?:姓名|名字|名称|name)\s*[:：]\s*\S/i.test(lines[0])) {
    const rest = lines.slice(1).filter(line => line.trim() && line.trim() !== '---');
    indent = rest.reduce((min, line) => Math.min(min, line.search(/\S/)), rest[0]?.length || 0);
  }
  for (const [index, raw] of lines.entries()) {
    const line = index && indent ? raw.slice(indent) : raw;
    const match = /^([^ \t:：][^:：]{0,38}?)\s*[:：]\s*(.*)$/.exec(line);
    if (match) {
      fields.push({ key: match[1].trim(), value: /^[|>][-+]?$/.test(match[2]) ? '' : match[2] });
    } else if (line.trim() && line.trim() !== '---') {
      const field = fields.at(-1);
      if (field) field.value += (field.value ? '\n' : '') + line.trimEnd();
      else fields.push({ key: '备注', value: line.trim() });
    }
  }
  return fields;
}

export function sheetName(fields: Field[]) {
  const field = fields.find(f => /^(姓名|名字|名称|name)$/i.test(f.key));
  const name = field?.value.trim().replace(/^(["'])(.*)\1$/, '$2').trim() ?? '';
  return { field, name };
}

export type SheetRef = { ref: string; name: string };

// The browser only identifies a saved sheet. Never accept its DOM, arbitrary
// text or another floor as the input to a character build.
export function savedSheets(text: string) {
  const sheets = new Map<string, Record<string, string> | null>();
  for (const match of text.matchAll(/<char_info\s*>([\s\S]*?)<\/char_info\s*>/gi)) {
    const panel = storyPanel('char_info', match[1]);
    if (panel?.tag !== 'char_info') continue;
    const fields = characterFields(panel.content);
    const { name } = sheetName(fields);
    if (!name) continue;
    // Two same-name sheets on one floor cannot safely be distinguished by name.
    sheets.set(name, sheets.has(name) ? null : Object.fromEntries(fields.map(f => [f.key, f.value.trim()])));
  }
  return sheets;
}
