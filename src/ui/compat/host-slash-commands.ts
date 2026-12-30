import { captureExtensionCallback, trackExtensionEffect } from './extension-effects';

type Args = Record<string, unknown>;
type Callback = (named: Args, unnamed: string | string[]) => unknown;
interface Command {
  name: string;
  aliases?: string[];
  callback?: Callback;
  namedArgumentList?: Array<{ name?: string; acceptsMultiple?: boolean }>;
  splitUnnamedArgument?: boolean;
  splitUnnamedArgumentCount?: number;
  rawQuotes?: boolean;
  [key: string]: unknown;
}
interface Options {
  handleParserErrors?: boolean;
  handleExecutionErrors?: boolean;
  abortController?: AbortController;
  scope?: unknown;
  parserFlags?: unknown;
  debugController?: unknown;
  onProgress?: (done: number, total: number) => void;
}

class SlashCommandEnumValue {
  constructor(
    public value: string, public description: string | null = null, public type = 'enum', public typeIcon = '◊',
    public matchProvider?: (input: string) => boolean, public valueProvider?: (input: string) => string,
    public makeSelectable = false,
  ) {}
  toString() { return this.value; }
}

const ARGUMENT_TYPE = {
  STRING: 'string', NUMBER: 'number', BOOLEAN: 'bool', LIST: 'list', RANGE: 'range',
  SUBCOMMAND: 'subcommand', VARIABLE_NAME: 'varname', CLOSURE: 'closure', DICTIONARY: 'dictionary',
} as const;

// 只有助手已实现的命令才允许进入 triggerSlash。它对普通文本有发送行为，不能用来兜底未知命令。
const composer = new Set(['setinput', 'send', 'sendas', 'trigger', 'swipes-go']);
const helperNames = new Set([
  ...composer, 'setvar', 'addvar', 'getvar', 'echo', 'getcharbook', 'getchatbook',
  'findentry', 'getentryfield', 'setentryfield', 'createentry', 'preset', 'char',
  'go', 'input', 'inject', 'hide', 'unhide', 'reload-page',
]);

// 在替换 {{pipe}} 之前划分参数和命令，回调返回的竖线必须作为文本保留。
function boundary(text: string, start: number, splitSpace: boolean) {
  let quote = '';
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (quote) {
      if (quote === c) quote = '';
    } else if ((c === '"' || c === "'") && (i === start || /[\s=:[,]/.test(text[i - 1]))) {
      quote = c;
    } else if (c === '[' || c === '{') {
      depth++;
    } else if (c === ']' || c === '}') {
      depth = Math.max(0, depth - 1);
    } else if (!depth && (splitSpace ? /\s/.test(c) : c === '|')) {
      return i;
    }
  }
  if (quote) throw new Error('斜杠命令的引号未闭合');
  return text.length;
}

function unquote(text: string, raw = false) {
  const quoted = /^(['"])[\s\S]*\1$/.test(text);
  return (quoted && !raw ? text.slice(1, -1) : text).replace(/\\([\\'"|{}])/g, '$1');
}

function parseArguments(text: string, command: Command) {
  const named: [string, string][] = [];
  let match: RegExpExecArray | null;
  while ((match = /^([\w-]+)=/.exec(text))) {
    const start = match[0].length;
    const end = boundary(text, start, true);
    named.push([match[1], unquote(text.slice(start, end))]);
    text = text.slice(end).trimStart();
  }
  const values: string[] = [];
  while (text) {
    const split = command.splitUnnamedArgument &&
      (!command.splitUnnamedArgumentCount || values.length < command.splitUnnamedArgumentCount);
    const end = split ? boundary(text, 0, true) : text.length;
    values.push(unquote(text.slice(0, end), command.rawQuotes));
    text = text.slice(end).trimStart();
  }
  return { named, values };
}

function substitute(text: string, pipe: string) {
  return text.replace(/\{\{pipe\}\}/gi, () => pipe);
}

function pipeText(value: unknown) {
  if (value == null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
}

type Registration = { command: Command; callback: Callback; keys: string[] };
type Helper = (cmd: string) => Promise<unknown>;
type Step = { start: number; end: number; piped: boolean; name: string } & (
  { entry: Registration; args: ReturnType<typeof parseArguments> } | { entry: null }
);

function parseSteps(text: string, lookup: (name: string) => Registration | undefined, helper?: Helper) {
  const steps: Step[] = [];
  let piped = false;
  for (let start = 0; start < text.length;) {
    const end = boundary(text, start, false);
    const part = text.slice(start, end).trim();
    const match = /^\/([^\s|]+)(?:\s+([\s\S]*))?$/.exec(part);
    if (!match) throw new Error('需要以 / 开头的命令');
    const name = match[1];
    const step = { name, start, end, piped };
    const entry = lookup(name);
    if (entry) {
      steps.push({ ...step, entry, args: parseArguments(match[2] ?? '', entry.command) });
    } else {
      if (!helperNames.has(name.toLowerCase())) throw new Error('未知命令 /' + name);
      if (!helper) throw new Error('助手尚未就绪，无法执行 /' + name);
      steps.push({ ...step, entry: null });
    }
    piped = text[end + 1] !== '|';
    start = end + (piped ? 1 : 2);
  }
  return steps;
}

function failure(error: unknown) {
  return { pipe: '', isAborted: false, isError: true, errorMessage: error instanceof Error ? error.message : String(error) };
}

export function createHostSlashCommandRegistry() {
  const commands: Record<string, Command> = Object.create(null);
  const owners = new Map<string, Registration[]>();
  const lookup = (name: string) => {
    const current = owners.get(name)?.at(-1);
    return current?.command === commands[name] ? current : undefined;
  };

  function remove(entry: Registration) {
    for (const key of entry.keys) {
      const stack = owners.get(key);
      if (!stack || !stack.includes(entry)) continue;
      stack.splice(stack.indexOf(entry), 1);
      if (!stack.length) owners.delete(key);
      if (commands[key] !== entry.command) continue;
      const previous = stack.at(-1);
      if (previous) commands[key] = previous.command;
      else delete commands[key];
    }
  }

  function addCommandObject(command: Command) {
    if (!command || typeof command.callback !== 'function') throw new Error('斜杠命令缺少回调');
    const names = [command.name, ...(command.aliases ?? [])];
    if (names.some(name => typeof name !== 'string' || !name || /[\s|]/.test(name) || /^[/:#]/.test(name))) {
      throw new Error('斜杠命令名称无效');
    }
    const keys = [...new Set(names)].filter(key => !composer.has(key.toLowerCase()));
    const local = command.callback instanceof Function;
    const entry = { command, keys, callback: local ? captureExtensionCallback(command.callback) : command.callback };
    for (const key of keys) {
      const stack = owners.get(key) ?? [];
      stack.push(entry);
      owners.set(key, stack);
      commands[key] = command;
    }
    // 同名别名可能属于多个扩展。停用只移除自身登记，避免覆盖者退出后恢复已卸载的回调。
    if (local) trackExtensionEffect(() => remove(entry));
  }

  function registerSlashCommand(name: string, callback: Callback, aliases: string[] = [], helpString = '') {
    addCommandObject({ name, callback, aliases, helpString });
  }

  async function executeSlashCommandsWithOptions(input: string, options: Options = {}) {
    const text = String(input ?? '').trim();
    const host = typeof window !== 'undefined' ? window as Window & { triggerSlash?: Helper } : undefined;
    const helper = host?.triggerSlash?.bind(host);
    let steps: Step[];
    try {
      steps = parseSteps(text, lookup, helper);
    } catch (error) {
      if (options.handleParserErrors === false) throw error;
      return failure(error);
    }
    const abortController = options.abortController ?? new AbortController();
    const scope = { parent: options.scope, pipe: '' };
    let sent = false;
    try {
      for (let i = 0; i < steps.length; i++) {
        if (abortController.signal.aborted) break;
        const step = steps[i];
        options.onProgress?.(i, steps.length);
        if (!step.entry) {
          // /setinput 和 /trigger 依赖同一次助手调用的暂存文本及回执。相邻内置命令必须原样成组传递。
          if (sent && /^trigger$/i.test(step.name)) continue;
          let first = text.slice(step.start, step.end).trimStart();
          const inject = step.piped && first.trimEnd() === '/' + step.name && !/^trigger$/i.test(step.name);
          if (scope.pipe && (inject || /\{\{pipe\}\}/i.test(first))) {
            if (scope.pipe.includes('|')) throw new Error('助手命令参数不能安全接收含竖线的管道结果');
            first = inject ? first.trimEnd() + ' ' + scope.pipe : substitute(first, scope.pipe);
          }
          const start = i;
          while (steps[i + 1]?.entry === null && !(sent && /^trigger$/i.test(steps[i + 1].name))) i++;
          const result = await helper!((first + text.slice(step.end, steps[i].end)).trimEnd());
          if (result === undefined) return failure('助手未接受命令');
          // /send 已触发生成。即便中间插入插件命令，尾随 /trigger 也不能再发送一次。
          sent ||= steps.slice(start, i + 1).some(s => /^(send|sendas|trigger)$/i.test(s.name));
          scope.pipe = pipeText(result);
        } else {
          if (lookup(step.name) !== step.entry) throw new Error('命令已停用或重新注册 /' + step.name);
          const { command, callback } = step.entry;
          const named: Args = Object.create(null);
          for (const [key, raw] of step.args.named) {
            const value = substitute(raw, scope.pipe);
            if (command.namedArgumentList?.some(arg => arg.name === key && arg.acceptsMultiple)) {
              ((named[key] ??= []) as string[]).push(value);
            } else named[key] = value;
          }
          const values = step.args.values.map(value => substitute(value, scope.pipe));
          Object.assign(named, {
            _scope: scope, _parserFlags: options.parserFlags, _abortController: abortController,
            _debugController: options.debugController, _hasUnnamedArgument: !!values.length || step.piped,
          });
          if (!values.length) values.push(step.piped ? scope.pipe : '');
          scope.pipe = pipeText(await callback.call(command, named, command.splitUnnamedArgument ? values : values[0]));
        }
        options.onProgress?.(i + 1, steps.length);
      }
      const { aborted, reason } = abortController.signal;
      if (aborted) return { pipe: '', isAborted: true, isError: false, abortReason: String(reason ?? '') };
      return { pipe: scope.pipe, isAborted: false, isError: false };
    } catch (error) {
      if (!options.handleExecutionErrors) throw error;
      return failure(error);
    }
  }

  const argument = { fromProps: (props: Args) => ({ ...props }) };
  return {
    ARGUMENT_TYPE, SlashCommandEnumValue,
    SlashCommand: { fromProps: (props: Command) => ({ aliases: [], namedArgumentList: [], unnamedArgumentList: [], ...props }) },
    SlashCommandArgument: argument,
    SlashCommandNamedArgument: argument,
    SlashCommandParser: {
      commands, addCommandObject, addCommand: registerSlashCommand,
      removeCommand(name: string) {
        const entry = lookup(name);
        if (entry) remove(entry);
      },
    },
    registerSlashCommand, executeSlashCommandsWithOptions,
    executeSlashCommands(
      text: string, handleParserErrors = true, scope?: unknown, handleExecutionErrors = false,
      parserFlags?: unknown, abortController?: AbortController, onProgress?: Options['onProgress'],
    ) {
      return executeSlashCommandsWithOptions(text, { handleParserErrors, scope, handleExecutionErrors, parserFlags, abortController, onProgress });
    },
  };
}
