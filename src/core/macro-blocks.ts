// Pair tags before evaluating anything. A skipped branch may contain assignments,
// dice rolls or nested conditions, none of which may execute or reach the writer.
interface Tag {
  start: number;
  end: number;
  op: string;
  arg?: string;
}

function blockTags(input: string): Tag[] {
  const tags: Tag[] = [];
  const stack: Array<{ tag: Tag; otherwise?: Tag }> = [];
  const pairs = /\{\{|\}\}/g;
  let depth = 0, start = 0;
  for (const match of input.matchAll(pairs)) {
    if (match[0] === '{{') {
      if (!depth++) start = match.index!;
      continue;
    }
    if (!depth || --depth) continue;
    const end = match.index! + 2;
    const raw = input.slice(start + 2, end - 2).trim();
    const open = /^#?(if|(?:set|add)(?:global)?var)\s+([\s\S]+)$/i.exec(raw);
    if (open) {
      stack.push({ tag: { start, end, op: open[1].toLowerCase(), arg: open[2].trim() } });
      continue;
    }
    const top = stack.at(-1);
    if (!top) continue;
    const op = raw.toLowerCase();
    if (op === 'else' && top.tag.op === 'if' && !top.otherwise) {
      top.otherwise = { start, end, op };
    } else if (op === '/' + top.tag.op) {
      stack.pop();
      tags.push(top.tag);
      if (top.otherwise) tags.push(top.otherwise);
      tags.push({ start, end, op });
    }
  }
  // Leave unmatched tags to the normal unknown-macro handling.
  return tags.sort((a,b) => a.start - b.start);
}

function truthy(expression: string, render: (s: string) => string) {
  const negated = expression.startsWith('!');
  const value = render(negated ? expression.slice(1) : expression).trim();
  const truth = !/^(?:0|false|off|no|null|undefined)?$/i.test(value);
  return negated ? !truth : truth;
}

export function renderMacroBlocks(
  input: string,
  inline: (s: string) => string,
  assign: (op: string, key: string, value: string) => void,
): string {
  const tags = blockTags(input);
  let cursor = 0, out = '', active = true;
  const frames: Array<{ parent: boolean; previous: string; key: string }> = [];
  for (const tag of tags) {
    if (active && cursor < tag.start) out += inline(input.slice(cursor, tag.start));
    cursor = tag.end;
    if (tag.op === 'else') {
      active = frames.at(-1)!.parent && !active;
    } else if (tag.op.startsWith('/')) {
      const frame = frames.pop()!;
      if (tag.op !== '/if') {
        if (active && frame.key) assign(tag.op.slice(1), frame.key, out);
        out = frame.previous;
      }
      active = frame.parent;
    } else if (tag.op === 'if') {
      frames.push({ parent: active, previous: '', key: '' });
      active = active && truthy(tag.arg!, inline);
    } else {
      frames.push({ parent: active, previous: out, key: active ? inline(tag.arg!).trim() : '' });
      out = '';
    }
  }
  return out + inline(input.slice(cursor));
}
