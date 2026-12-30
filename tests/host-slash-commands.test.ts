import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHostSlashCommandRegistry } from '../src/ui/host-compat';
import { executeManagedExtensionModuleGraph } from '../src/ui/compat/extension-graph';
import { rewriteStInternalModuleScript } from '../src/ui/compat/extension-rewrite';
import { beginExtensionCapture } from '../src/ui/compat/extension-effects';

afterEach(() => vi.unstubAllGlobals());

describe('managed extension slash commands', () => {
  it('waits for command callbacks and passes named arguments, implicit pipes and explicit substitutions', async () => {
    const host = createHostSlashCommandRegistry();
    const { SlashCommand, SlashCommandParser, SlashCommandNamedArgument } = host;
    const calls: unknown[] = [];
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
      name: 'decorate', aliases: ['d'],
      namedArgumentList: [SlashCommandNamedArgument.fromProps({ name: 'tag', acceptsMultiple: true })],
      async callback(args, text) {
        await Promise.resolve();
        calls.push([args.tag, text, args._hasUnnamedArgument]);
        return '[' + text + ']';
      },
    }));
    host.registerSlashCommand('suffix', (args, text) => String(text) + args.end, ['last']);
    const result = await host.executeSlashCommandsWithOptions('/d tag="a b" tag=c "x | y" | /decorate | /last end="!" got {{pipe}}');
    expect(result).toMatchObject({ pipe: 'got [[x | y]]!', isAborted: false });
    expect(calls).toEqual([[['a b', 'c'], 'x | y', true], [undefined, '[x | y]', true]]);
    expect((await host.executeSlashCommands('/d text || /d')).pipe).toBe('[]');
    expect(calls.at(-1)).toEqual([undefined, '', false]);
  });

  it('passes lists, quoted tokens, literal delimiters and JSON results without executing the output', async () => {
    const host = createHostSlashCommandRegistry();
    host.SlashCommandParser.addCommandObject({
      name: 'tokens', splitUnnamedArgument: true, splitUnnamedArgumentCount: 2,
      callback: (args, text) => ({ numbers: args.numbers, text }),
    });
    const result = await host.executeSlashCommandsWithOptions('/tokens numbers=[1, 2] "a b" x\\|y the rest');
    expect(JSON.parse(result.pipe)).toEqual({ numbers: '[1, 2]', text: ['a b', 'x|y', 'the rest'] });
    host.registerSlashCommand('raw', () => 'x | /send never');
    host.registerSlashCommand('copy', (_, value) => value);
    const helper = vi.fn();
    vi.stubGlobal('window', { triggerSlash: helper });
    expect((await host.executeSlashCommandsWithOptions('/raw | /copy')).pipe).toBe('x | /send never');
    expect(helper).not.toHaveBeenCalled();
  });

  it('returns errors or rejects as requested and never executes a later step after cancellation or failure', async () => {
    const host = createHostSlashCommandRegistry();
    const next = vi.fn();
    host.registerSlashCommand('bad', () => { throw new Error('broken'); });
    host.registerSlashCommand('next', next);
    await expect(host.executeSlashCommandsWithOptions('/bad | /next')).rejects.toThrow('broken');
    expect(await host.executeSlashCommandsWithOptions('/bad | /next', { handleExecutionErrors: true }))
      .toMatchObject({ isError: true, errorMessage: 'broken' });
    expect(await host.executeSlashCommandsWithOptions('/next | /missing')).toMatchObject({ isError: true });
    await expect(host.executeSlashCommandsWithOptions('/missing', { handleParserErrors: false })).rejects.toThrow('missing');
    const abortController = new AbortController();
    host.registerSlashCommand('stop', () => abortController.abort('stop'));
    expect(await host.executeSlashCommandsWithOptions('/stop | /next', { abortController }))
      .toMatchObject({ isAborted: true, abortReason: 'stop' });
    expect(next).not.toHaveBeenCalled();
  });

  it('forwards the entire original helper chain once and keeps the send receipt', async () => {
    const host = createHostSlashCommandRegistry();
    const shadow = vi.fn();
    host.registerSlashCommand('fake', shadow, ['setinput', 'send', 'trigger']);
    expect((await host.executeSlashCommandsWithOptions('/send no helper')).isError).toBe(true);
    const helper = vi.fn(async (_cmd: string) => 'receipt');
    vi.stubGlobal('window', { triggerSlash: helper });
    for (const chain of ['/setinput text || /trigger', '/send hello | /trigger']) {
      expect((await host.executeSlashCommandsWithOptions(chain)).pipe).toBe('receipt');
      expect(helper).toHaveBeenLastCalledWith(chain);
    }
    host.registerSlashCommand('make', () => 'custom');
    expect((await host.executeSlashCommandsWithOptions('/make | /setinput {{pipe}} || /trigger')).pipe).toBe('receipt');
    expect(helper).toHaveBeenLastCalledWith('/setinput custom || /trigger');
    await host.executeSlashCommandsWithOptions('/send hello | /make | /trigger');
    expect(helper).toHaveBeenLastCalledWith('/send hello');
    expect(shadow).not.toHaveBeenCalled();
    expect(helper).toHaveBeenCalledTimes(4);
  });

  it('scopes registrations from a command callback to the original extension, including alias collisions', async () => {
    const host = createHostSlashCommandRegistry();
    const first = beginExtensionCapture('one');
    host.registerSlashCommand('one', async () => {
      await Promise.resolve();
      host.registerSlashCommand('nested', () => 'nested');
    }, ['shared']);
    first.finish();
    const second = beginExtensionCapture('two');
    host.registerSlashCommand('two', () => 'second', ['shared']);
    second.finish();
    await host.executeSlashCommandsWithOptions('/one');
    expect((await host.executeSlashCommandsWithOptions('/nested')).pipe).toBe('nested');
    first.dispose();
    expect((await host.executeSlashCommandsWithOptions('/nested')).isError).toBe(true);
    expect((await host.executeSlashCommandsWithOptions('/shared')).pipe).toBe('second');
    second.dispose();
    expect(Object.keys(host.SlashCommandParser.commands)).toEqual([]);
  });

  it('removes aliases together without losing earlier owners of the same alias', async () => {
    const host = createHostSlashCommandRegistry();
    const parser = host.SlashCommandParser;
    parser.addCommand('a', () => 'a', ['shared']);
    parser.addCommand('b', () => 'b', ['shared', 'b2']);
    parser.removeCommand('b2');
    expect(parser.commands.b).toBeUndefined();
    expect((await host.executeSlashCommandsWithOptions('/shared')).pipe).toBe('a');
    parser.addCommand('b', () => 'b', ['shared']);
    parser.removeCommand('a');
    parser.removeCommand('b');
    expect(parser.commands.shared).toBeUndefined();
    expect((await host.executeSlashCommandsWithOptions('/shared')).isError).toBe(true);
  });

  it('uses the same registry through graph imports, re-exports, inline modules and getContext', async () => {
    const host = createHostSlashCommandRegistry();
    const eventSource = { emit: vi.fn() };
    vi.stubGlobal('SillyTavern', { getContext: () => ({ ...host, eventSource, eventTypes: { APP_READY: 'app_ready' } }) });
    const graph = await executeManagedExtensionModuleGraph({ id: 'command-test', jsFile: 'index.js' }, {
      'index.js': [
        'import { SlashCommandParser, SlashCommand, executeSlashCommandsWithOptions, eventSource, event_types } from "./barrel.js";',
        'import { getContext } from "../../../extensions.js";',
        'SlashCommandParser.addCommandObject(SlashCommand.fromProps({ name: "imported", callback: (_, value) => value }));',
        'export const check = () => executeSlashCommandsWithOptions("/imported ok");',
        'export const shared = getContext().eventSource === eventSource && event_types.APP_READY === "app_ready";',
      ].join('\n'),
      'barrel.js': 'export * from "../../../slash-commands.js";',
    }, 'https://tavern.local');
    try {
      expect(graph.namespace.shared).toBe(true);
      expect(await (graph.namespace.check as () => Promise<unknown>)()).toMatchObject({ pipe: 'ok' });
      const rewritten = rewriteStInternalModuleScript('import { registerSlashCommand as add } from "./scripts/slash-commands.js"; add("inline", () => "inline-ok");');
      new Function(rewritten!)();
      expect((await host.executeSlashCommandsWithOptions('/inline')).pipe).toBe('inline-ok');
    } finally {
      graph.dispose();
    }
  });
});
