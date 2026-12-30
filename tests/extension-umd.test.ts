import { describe, expect, it, vi } from 'vitest';
import { collectUmdLoaderEdits, createUmdImporter } from '../src/ui/compat/extension-umd';
import { createResilientPublicReadFetch } from '../src/ui/st-api-proxy';

const loader = [
  'const body = await resource.text();',
  'const read = new Function("window", "define", "exports",',
  '  `${body}; return window[${JSON.stringify(name)}] || this[${JSON.stringify(name)}];`);',
].join('\n');
const edits = collectUmdLoaderEdits;

describe('installed UMD dependencies', () => {
  it('recognizes isolated export lookups without touching arbitrary constructors or literals', () => {
    expect(edits(loader)).toHaveLength(1);
    for (const code of [
      '/* ' + loader + ' */', JSON.stringify(loader),
      loader.replace('await resource.text()', 'userText'),
      loader.replace('return window', 'run(); return window'),
      loader.replace('return window', 'return other'),
      loader.replace('this[${JSON.stringify(name)}]', 'this.other'),
      loader.replace('const read', 'function other() { const read') + '}',
    ]) expect(edits(code)).toEqual([]);
  });

  it('matches the actual asynchronous block, independent of spacing or distance', () => {
    const read = loader.replace('const read', '/*' + 'x'.repeat(3000) + '*/ const read')
      .replace('new Function', 'new /* vendor */ Function');
    expect(edits(read)).toHaveLength(1);
    expect(edits(loader.replace('const read = ', 'const read = () => '))).toEqual([]);
    expect(edits(loader.replace('const read = ', 'const read = (Function) => '))).toEqual([]);
    expect(edits(loader.replace('return window', 'return other() || window'))).toEqual([]);
  });

  it('preserves local constructors and isolates an unrelated malformed template', () => {
    expect(edits('async function open(Function) {\n' + loader + '\n}')).toEqual([]);
    expect(edits('const Function = custom;\n' + loader)).toEqual([]);
    const other = loader.replace('return window', 'return (window');
    expect(edits('async function other() {\n' + other + '\n}\n' + loader)).toHaveLength(1);
  });

  it('never passes modified, unrelated or uninstalled text to the compiler', async () => {
    const source = 'if (define.amd) define(exports);';
    const load = vi.fn(async () => ({ install: vi.fn() }));
    const read = createUmdImporter({ 'local.js': source, 'other.js': 'alert(1)' }, load);
    for (const text of [source + 'alert(1)', source.slice(1), 'alert(1)', 'other();' + source]) {
      await expect(read(text, 'lib', [])).rejects.toThrow('UMD');
    }
    expect(load).not.toHaveBeenCalled();
  });

  it('only serves exact library reads and preserves abort, integrity and non-GET behavior', async () => {
    const native = vi.fn(async () => new Response('external'));
    const path = 'https://example.org/pkg@1/library.js';
    const request = createResilientPublicReadFetch(native, { readLibrary: url => url === path ? 'local' : undefined });
    expect(await (await request(path)).text()).toBe('local');
    expect(await (await request(path, { method: 'HEAD' })).text()).toBe('');
    await expect(request(path, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(native).not.toHaveBeenCalled();
    await request(path + '?v=2');
    await request(path, { method: 'POST' });
    await request(path, { integrity: 'sha256-test' });
    expect(native).toHaveBeenCalledTimes(3);
  });
});
