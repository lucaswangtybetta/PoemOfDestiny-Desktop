import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginExtensionCapture } from '../src/ui/compat/extension-effects';
import { executeManagedExtensionModuleGraph } from '../src/ui/compat/extension-graph';
import { createExtensionPromptRegistry } from '../src/ui/compat/extension-prompts';
import { rewriteStInternalModuleScript } from '../src/ui/compat/extension-rewrite';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SillyTavern extension prompts', () => {
  it('uses ST key order, separator wrapping, depth, role and named lookup semantics', async () => {
    const { api } = createExtensionPromptRegistry(text => text.replace('{{char}}', 'Alice'));
    const { setExtensionPrompt, getExtensionPrompt, getExtensionPromptByName } = api;
    setExtensionPrompt('z', '  last ', 0, 4, false, 2);
    setExtensionPrompt('b', ' excluded ', 0, 1, false, 1, async () => false);
    setExtensionPrompt('a', ' {{char}} ', '0', '1', true, '1');
    setExtensionPrompt('other', ' |body| ', 1, 1, false, 1);
    expect(await getExtensionPrompt()).toBe('\nAlice\nlast\n');
    expect(await getExtensionPrompt(0, 1, '|', 1, false)).toBe('Alice');
    expect(await getExtensionPrompt(0, 1, '|', 2)).toBe('');
    expect(await getExtensionPrompt(1, 1, '|', 1)).toBe('|body|');
    expect(await getExtensionPromptByName('a')).toBe(' Alice ');
    expect(await getExtensionPromptByName('b')).toBe('');
    expect(await getExtensionPromptByName('missing')).toBe('');
    expect(api.getExtensionPromptMaxDepth()).toBe(10000);
    expect(['system', 'user', 'assistant', 2, '1', 'bad'].map(api.getExtensionPromptRoleByName)).toEqual([0, 1, 2, 2, 0, 0]);
    expect(api.extensionPrompts.a).toEqual({ value: ' {{char}} ', position: 0, depth: 1, scan: true, role: 1, filter: null });
  });

  it('resolves active entries once per generation and includes scan-only text without rendering it', async () => {
    const { api, resolve, hasPrompts } = createExtensionPromptRegistry(text => text.replace('{{char}}', 'Alice'));
    const { setExtensionPrompt, extension_prompt_types: types } = api;
    const filter = vi.fn(async () => true);
    setExtensionPrompt('bad-depth', 'ignored', types.IN_CHAT, 10001);
    setExtensionPrompt('bad-role', 'ignored', types.IN_CHAT, 0, false, 3);
    setExtensionPrompt('none', 'ignored', types.NONE, 0);
    expect(hasPrompts()).toBe(false);
    setExtensionPrompt('scan', ' keyword ', types.NONE, 0, true, null, filter);
    expect(hasPrompts()).toBe(true);
    expect(filter).not.toHaveBeenCalled();
    setExtensionPrompt('c', ' third ', types.IN_CHAT, 3, true, 2);
    setExtensionPrompt('a', ' {{char}} ', types.BEFORE_PROMPT, 0);
    setExtensionPrompt('b', ' second ', types.IN_PROMPT, 0, false, 1);
    setExtensionPrompt('d', 'excluded', types.IN_CHAT, 1, true, 1, async () => false);
    expect(await resolve()).toEqual([
      { id: 'st:a', native: true, content: 'Alice', depth: 0, role: 'system', position: 'before_char', should_scan: false },
      { id: 'st:b', native: true, content: 'second', depth: 0, role: 'user', position: 'after_char', should_scan: false },
      { id: 'st:c', native: true, content: 'third', depth: 3, role: 'assistant', position: 'in_chat', should_scan: true },
      { id: 'st:scan', native: true, content: 'keyword', depth: 0, role: 'system', position: 'none', should_scan: true },
    ]);
    expect(filter).toHaveBeenCalledTimes(1);
    filter.mockResolvedValueOnce(false);
    expect(await resolve()).toHaveLength(3);
  });

  it('replaces keys and releases only the current owner on disable', async () => {
    const { api, hasPrompts, resolve } = createExtensionPromptRegistry();
    const first = beginExtensionCapture('first');
    api.setExtensionPrompt('shared', 'old', 0, 0);
    api.setExtensionPrompt('first', 'first', 0, 0);
    first.finish();
    const second = beginExtensionCapture('second');
    api.setExtensionPrompt('shared', 'replacement', 0, 0);
    second.finish();
    first.dispose();
    expect((await resolve()).map(p => p.content)).toEqual(['replacement']);
    second.dispose();
    expect(hasPrompts()).toBe(false);
    api.setExtensionPrompt('x', 'revoke', 0, 0);
    api.setExtensionPrompt('x', '', 0, 0);
    expect(api.extension_prompts.x.value).toBe('');
    expect(hasPrompts()).toBe(false);
    api.setExtensionPrompt('x', 'delete', 0, 0);
    delete api.extensionPrompts.x;
    expect(await resolve()).toEqual([]);
  });

  it('drops in-flight registrations on a chat change and preserves imported references', async () => {
    const { api, resolve, clear } = createExtensionPromptRegistry();
    const imported = api.extension_prompts;
    let release!: (yes: boolean) => void;
    const gate = new Promise<boolean>(finish => { release = finish; });
    const owner = beginExtensionCapture('persistent');
    api.setExtensionPrompt('key', 'old', 0, 0, true, 0, () => gate);
    owner.finish();
    const pending = resolve();
    clear();
    expect(Object.keys(imported)).toEqual([]);
    api.setExtensionPrompt('key', 'new', 0, 0);
    owner.dispose();
    release(true);
    expect(await pending).toEqual([]);
    expect(imported.key.value).toBe('new');
    expect(await api.getExtensionPromptByName('key')).toBe('new');
  });

  it('isolates failed filters during generation and aborts a stalled filter on cancellation', async () => {
    const { api, resolve } = createExtensionPromptRegistry();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.setExtensionPrompt('failed', 'ignored', 0, 0, true, 0, async () => { throw Error('failed'); });
    api.setExtensionPrompt('good', 'kept', 0, 0);
    await expect(api.getExtensionPrompt()).rejects.toThrow('failed');
    expect((await resolve()).map(p => p.content)).toEqual(['kept']);
    api.setExtensionPrompt('failed', 'never', 0, 0, true, 0, () => new Promise(() => {}));
    const controller = new AbortController();
    const pending = resolve(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(resolve(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('uses the same registry in re-exports, inline imports and getContext()', async () => {
    const { api } = createExtensionPromptRegistry();
    const stopGeneration = vi.fn();
    vi.stubGlobal('SillyTavern', { getContext: () => ({ ...api, stopGeneration }) });
    const graph = await executeManagedExtensionModuleGraph({ id: 'prompts', jsFile: 'index.js' }, {
      'index.js': [
        'import { setExtensionPrompt, extension_prompt_types, extension_prompt_roles, extension_prompts, getExtensionPromptByName, stopGeneration } from "./barrel.js";',
        'import { getContext } from "../../../extensions.js";',
        'setExtensionPrompt("shared", "one", extension_prompt_types.IN_CHAT, 2, true, extension_prompt_roles.USER);',
        'export const same = extension_prompts === getContext().extensionPrompts;',
        'export const stop = stopGeneration;',
        'export const read = () => getExtensionPromptByName("shared");',
      ].join('\n'),
      'barrel.js': 'export * from "../../../../script.js";',
    }, 'https://tavern.local');
    try {
      expect(graph.namespace.same).toBe(true);
      expect(graph.namespace.stop).toBe(stopGeneration);
      expect(api.extensionPrompts.shared).toMatchObject({ value: 'one', position: 1, depth: 2, scan: true, role: 1 });
      const inline = rewriteStInternalModuleScript('import { setExtensionPrompt } from "./script.js"; setExtensionPrompt("shared", "two", 0, 0);');
      new Function(inline!)();
      expect(await (graph.namespace.read as () => Promise<string>)()).toBe('two');
    } finally {
      graph.dispose();
    }
  });
});
