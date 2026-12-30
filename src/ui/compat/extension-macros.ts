// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { trackExtensionEffect } from './extension-effects';

type LegacyValue = string | ((nonce: string) => unknown);
type MacroDefinition = {
  description?: string;
  handler: (context: { unnamedArgs: string[] }) => unknown;
};

// 注册跟随扩展生命周期，取值跟随当前对话。仅在宿主的扩展模板入口展开，不扫描用户正文。
export function createExtensionMacros(
  names: () => { user: string; char: string },
  uuid: () => string,
) {
  return createMacroStore(names, uuid, trackExtensionEffect);
}

// The restricted sidebar owns a separate document and cleans up its entire
// registry on unload. This factory is also serialized into that document.
export function createMacroStore(
  names: () => { user: string; char: string },
  uuid: () => string,
  track: (cleanup: () => void) => void,
) {
  function sanitizeMacroValue(value: unknown): string {
    if (value == null || typeof value === 'function' || value instanceof Promise) return '';
    if (value instanceof Date) return value.toISOString();
    return typeof value === 'object' ? JSON.stringify(value) ?? '' : String(value);
  }
  const entries = new Map<string, {
    key: string; description: string; value: LegacyValue; definition?: MacroDefinition;
  }>();
  const resolving = new Set<string>();

  function register(key: string, value: LegacyValue, description = '', definition?: MacroDefinition) {
    key = key.trim();
    if (!key || key.startsWith('{{') || key.endsWith('}}')) throw new Error('Invalid macro name');
    const id = key.toLowerCase();
    const entry = { key, description, value, definition };
    entries.set(id, entry);
    track(() => {
      if (entries.get(id) === entry) entries.delete(id);
    });
  }

  function registerMacro(key: string, definition: MacroDefinition) {
    if (typeof definition?.handler !== 'function') throw new TypeError('Missing macro handler');
    register(key, () => definition.handler({ unnamedArgs: [] }), definition.description, definition);
  }

  const unregisterMacro = (key: string) => entries.delete(key.toLowerCase());
  const has = (key: string) => entries.has(key.toLowerCase());
  const MacrosParser = {
    registerMacro(key: string, value: unknown, description?: string) {
      register(key, typeof value === 'function' ? value as LegacyValue : sanitizeMacroValue(value), description);
    },
    get: (key: string) => entries.get(key.toLowerCase())?.value,
    has, unregisterMacro, sanitizeMacroValue,
    populateEnv(env: Record<string, unknown>) {
      for (const { key, value } of entries.values()) {
        Object.defineProperty(env, key, { value, enumerable: true, writable: true, configurable: true });
      }
    },
    *[Symbol.iterator]() {
      for (const { key, description } of entries.values()) yield { key, description };
    },
  };
  const macros = {
    register: registerMacro,
    registry: { registerMacro, unregisterMacro, hasMacro: has },
  };

  function substituteParams(input: unknown) {
    let nonce: string | undefined;
    return String(input ?? '').replace(/\{\{([^{}\r\n]+)\}\}/g, (token, raw: string) => {
      const [name, ...args] = raw.split('::');
      const id = name.toLowerCase();
      if (!args.length && (id === 'user' || id === 'char')) return names()[id];
      const entry = entries.get(id);
      if (!entry || (args.length && !entry.definition) || resolving.has(id)) return token;
      resolving.add(id);
      try {
        if (entry.definition) return sanitizeMacroValue(entry.definition.handler({ unnamedArgs: args }));
        return typeof entry.value === 'function' ? sanitizeMacroValue(entry.value(nonce ??= uuid())) : entry.value;
      } catch (error) {
        console.warn('扩展宏取值失败', name, error);
        return '';
      } finally {
        resolving.delete(id);
      }
    });
  }
  return {
    MacrosParser, macros, registerMacro: MacrosParser.registerMacro, unregisterMacro,
    substituteParams, substituteParamsExtended: substituteParams,
  };
}
