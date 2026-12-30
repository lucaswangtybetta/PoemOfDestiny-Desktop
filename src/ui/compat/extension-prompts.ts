import type { ScriptInjectedPrompt } from '../../core/types';
import { trackExtensionEffect } from './extension-effects';

export const extension_prompt_types = Object.freeze({ NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 });
export const extension_prompt_roles = Object.freeze({ SYSTEM: 0, USER: 1, ASSISTANT: 2 });
export const MAX_INJECTION_DEPTH = 10000;
const roles = ['system', 'user', 'assistant'] as const;

interface ExtensionPrompt {
  value: string;
  position: number;
  depth: number;
  scan: boolean;
  role: number;
  filter: (() => boolean | Promise<boolean>) | null;
}

function getExtensionPromptRoleByName(name: unknown) {
  const index = roles.findIndex((role, i) => role === name || i === name);
  return index < 0 ? extension_prompt_roles.SYSTEM : index;
}

function positionOf(prompt: ExtensionPrompt) {
  switch (prompt.position) {
    case extension_prompt_types.BEFORE_PROMPT: return 'before_char';
    case extension_prompt_types.IN_PROMPT: return 'after_char';
    case extension_prompt_types.IN_CHAT:
      if (Number.isInteger(prompt.depth) && prompt.depth >= 0 && prompt.depth <= MAX_INJECTION_DEPTH && roles[prompt.role]) {
        return 'in_chat';
      }
  }
  return 'none';
}

function isCandidate(prompt: ExtensionPrompt) {
  // 扩展也可直接写入公开对象。缺少正文的记录不能阻塞其他扩展或普通发送。
  return typeof prompt?.value === 'string' && !!prompt.value.trim() && (prompt.scan || positionOf(prompt) !== 'none');
}

async function passes(prompt: ExtensionPrompt) {
  return typeof prompt.filter !== 'function' || await prompt.filter();
}

// 注册表属于当前聊天。扩展可能在入口就解构并长期保存 extension_prompts，换档要原地清空。
export function createExtensionPromptRegistry(substituteParams: (text: string) => string = text => text) {
  const extensionPrompts: Record<string, ExtensionPrompt> = Object.create(null);
  const releases = new Map<string, () => void>();

  function setExtensionPrompt(
    key: string, value: unknown, position: number | string, depth?: number | string,
    scan = false, role: number | string | null = extension_prompt_roles.SYSTEM, filter: ExtensionPrompt['filter'] = null,
  ) {
    const entry = {
      value: String(value), position: Number(position), depth: Number(depth), scan: !!scan,
      role: Number(role ?? extension_prompt_roles.SYSTEM), filter,
    };
    // 同名键按最后一次写入生效。卸载旧扩展不能撤销后来者的提示词。
    releases.get(key)?.();
    extensionPrompts[key] = entry;
    releases.set(key, trackExtensionEffect(() => {
      if (extensionPrompts[key] === entry) delete extensionPrompts[key];
      releases.delete(key);
    }));
  }

  function clear() {
    for (const release of releases.values()) release();
    releases.clear();
    for (const key of Object.keys(extensionPrompts)) delete extensionPrompts[key];
  }

  async function getExtensionPromptByName(key: string) {
    const entry = key && extensionPrompts[key];
    if (!entry || !await passes(entry) || extensionPrompts[key] !== entry) return '';
    return substituteParams(entry.value);
  }

  async function matching(predicate: (entry: ExtensionPrompt) => boolean, isolateErrors = false) {
    const entries = Object.keys(extensionPrompts).sort()
      .map(key => [key, extensionPrompts[key]] as const)
      .filter(([, entry]) => predicate(entry));
    const keep = await Promise.all(entries.map(async ([key, entry]) => {
      try {
        return await passes(entry);
      } catch (error) {
        if (!isolateErrors) throw error;
        console.warn('跳过过滤器执行失败的扩展提示词', key, error);
        return false;
      }
    }));
    // 过滤器可能等待异步结果。只保留仍在原位的记录，避免撤销、换档或停用后又注入旧内容。
    return entries.filter(([key, entry], i) => keep[i] && extensionPrompts[key] === entry);
  }

  async function getExtensionPrompt(
    position: number = extension_prompt_types.IN_PROMPT, depth?: number, separator = '\n', role?: number, wrap = true,
  ) {
    const entries = await matching(entry => entry?.position == position && typeof entry.value === 'string' && !!entry.value
      && (depth === undefined || entry.depth === undefined || entry.depth === depth)
      && (role === undefined || entry.role === undefined || entry.role === role));
    let text = entries.map(([, entry]) => entry.value.trim()).join(separator);
    if (!text) return '';
    if (wrap && !text.startsWith(separator)) text = separator + text;
    if (wrap && !text.endsWith(separator)) text += separator;
    return substituteParams(text);
  }

  async function resolve(signal?: AbortSignal): Promise<ScriptInjectedPrompt[]> {
    signal?.throwIfAborted();
    let onAbort: () => void;
    const aborted = signal && new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const pending = matching(isCandidate, true);
      const entries = await (aborted ? Promise.race([pending, aborted]) : pending);
      signal?.throwIfAborted();
      const result: ScriptInjectedPrompt[] = [];
      for (const [key, entry] of entries) {
        if (extensionPrompts[key] !== entry) continue;
        const content = substituteParams(entry.value.trim());
        if (!content) continue;
        result.push({
          id: 'st:' + key, native: true, content, position: positionOf(entry),
          depth: Number.isFinite(entry.depth) ? entry.depth : 0,
          role: roles[entry.role] ?? 'system', should_scan: entry.scan,
        });
      }
      return result;
    } finally {
      signal?.removeEventListener('abort', onAbort!);
    }
  }

  const api = {
    extensionPrompts, extension_prompts: extensionPrompts, setExtensionPrompt,
    getExtensionPrompt, getExtensionPromptByName, getExtensionPromptRoleByName,
    getExtensionPromptMaxDepth: () => MAX_INJECTION_DEPTH,
    extension_prompt_types, extension_prompt_roles, MAX_INJECTION_DEPTH,
  };
  return { api, clear, resolve, hasPrompts: () => Object.values(extensionPrompts).some(isCandidate) };
}
