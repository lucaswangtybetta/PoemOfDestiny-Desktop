import { expect, it, vi } from 'vitest';
import { beginExtensionCapture } from '../src/ui/compat/extension-effects';
import { createExtensionMacros } from '../src/ui/compat/extension-macros';
import { createExtensionPromptRegistry } from '../src/ui/compat/extension-prompts';
import { rewriteClassicHostImports, rewriteStInternalModuleScript } from '../src/ui/compat/extension-rewrite';

it('expands registered macros in extension prompts with fresh chat names and one nonce per substitution', async () => {
  let char = 'East';
  const uuid = vi.fn(() => 'ticket');
  const { MacrosParser, substituteParams } = createExtensionMacros(() => ({ user: 'Player', char }), uuid);
  const prompts = createExtensionPromptRegistry(substituteParams);
  const owner = beginExtensionCapture('journal');
  MacrosParser.registerMacro(' day ', (nonce: string) => ({ nonce, char }));
  owner.finish();
  prompts.api.setExtensionPrompt('note', '{{user}}/{{char}} {{day}} {{DAY}} {{other}}', 1, 0);
  char = 'West';
  expect(await prompts.api.getExtensionPromptByName('note')).toEqual(
    'Player/West {"nonce":"ticket","char":"West"} {"nonce":"ticket","char":"West"} {{other}}',
  );
  expect(uuid).toHaveBeenCalledTimes(1);
  owner.dispose();
  expect(substituteParams('{{day}}')).toBe('{{day}}');
});

it('does not clear a replacement owner or execute unknown and recursive macros', () => {
  const { MacrosParser, macros, substituteParams } = createExtensionMacros(() => ({ user: 'A', char: 'B' }), () => 'id');
  expect(() => MacrosParser.registerMacro('{{skip}}', 'bad')).toThrow();
  const first = beginExtensionCapture('first');
  MacrosParser.registerMacro('note', 'old');
  first.finish();
  const second = beginExtensionCapture('second');
  macros.register('note', { handler: ({ unnamedArgs }) => unnamedArgs.join('/') });
  MacrosParser.registerMacro('loop', () => substituteParams('{{loop}}'));
  MacrosParser.registerMacro('quote', '{{user}}');
  second.finish();
  first.dispose();
  expect(substituteParams('{{note::north::east}} {{loop}} {{quote}} {{quote::x}}')).toBe('north/east {{loop}} {{user}} {{quote::x}}');
  expect(macros.registry.hasMacro('note')).toBe(true);
  second.dispose();
  expect(macros.registry.hasMacro('note')).toBe(false);
});

it('leaves inline module examples, unrelated relative files and third-party paths untouched', () => {
  const untouched = [
    '// import("/script.js")', 'const sample = \'import("/scripts/tools.js")\';',
    'import("./local.js");', 'import("/scripts/extensions/third-party/other/entry.js");',
    'import("./liberal.js");', 'import("https://example.invalid/scripts/tools.js");',
  ].join('\n');
  expect(rewriteStInternalModuleScript(untouched)).toBeNull();
  expect(rewriteStInternalModuleScript(untouched + '\nimport("./scripts/tools.js");')).toContain(untouched);
});

it('redirects only real host imports in classic scripts without polluting global declarations', () => {
  const untouched = [
    '// import("/script.js")', 'const sample = \'import("/scripts/tools.js")\';',
    'import("./local.js");', 'import("/scripts/extensions/third-party/other/entry.js");',
    'import(url);', 'import("https://example.invalid/scripts/tools.js");',
  ].join('\n');
  const result = rewriteClassicHostImports(untouched + '\nconst read = () => import("/scripts/macros.js");');
  expect(result.startsWith(untouched + '\nconst read = () => Promise.resolve(')).toBe(true);
  expect(result).not.toContain('import("/scripts/macros.js")');
});
