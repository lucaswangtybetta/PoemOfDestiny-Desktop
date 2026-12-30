// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
export type PlatformWriter = 'codex' | 'antigravity';
export type ReaderWriterProvider = PlatformWriter | 'openai';
export function writerLabel(provider?: ReaderWriterProvider) {
  return provider === 'antigravity' ? 'Antigravity' : provider === 'openai' ? 'API' : 'Codex';
}
export type WriterTarget = 'primary' | 'breakline';

export interface WriterApiParameters {
  contextUnlocked: boolean;
  contextTokens: number;
  maxTokens: number | null;
  tokenField: 'max_tokens' | 'max_completion_tokens';
  replyCount: number;
  stream: boolean;
  temperature: number | null;
  frequencyPenalty: number | null;
  presencePenalty: number | null;
  topP: number | null;
}

// One set of defaults for new drafts and for profiles with missing fields.
// An explicit null omits an optional parameter for models that reject it.
export const defaultApiParameters = {
  contextUnlocked: true, contextTokens: 2_000_000,
  maxTokens: 60_000, tokenField: 'max_tokens', replyCount: 1, stream: true,
  temperature: 1, frequencyPenalty: 0, presencePenalty: 0, topP: 0.95,
} as const satisfies WriterApiParameters;

export const standardContextLimit = 200_000;
export const maxReplyCount = 128;

export interface ReaderApiSettings extends WriterApiParameters {
  baseUrl: string;
  model: string;
}

export function validateApiParameters(api: WriterApiParameters) {
  if (!Number.isSafeInteger(api.contextTokens) || api.contextTokens < 1) return '上下文长度请填正整数。';
  if (!api.contextUnlocked && api.contextTokens > standardContextLimit) return '请先解锁上下文上限。';
  if (api.maxTokens !== null) {
    if (!Number.isSafeInteger(api.maxTokens) || api.maxTokens < 1) return '最大回复长度请填正整数，或留空。';
    if (api.maxTokens >= api.contextTokens) return '最大回复长度要小于上下文长度，给剧情资料留出空间。';
  }
  if (!Number.isInteger(api.replyCount) || api.replyCount < 1 || api.replyCount > maxReplyCount) {
    return '每次生成的回复总数请填 1 到 ' + maxReplyCount + ' 之间的整数。';
  }
  for (const [name, value, min, max] of [
    ['温度', api.temperature, 0, 2], ['频率惩罚', api.frequencyPenalty, -2, 2],
    ['存在惩罚', api.presencePenalty, -2, 2], ['Top P', api.topP, 0, 1],
  ] as const) {
    if (value !== null && !(value >= min && value <= max)) return name + ' 请填 ' + min + ' 到 ' + max + ' 之间的数字，或留空。';
  }
}

/** Only this projection can travel to a reader. Credentials stay with the local writer. */
export interface ReaderWriterSettings {
  provider: ReaderWriterProvider;
  revision: string;
  api?: ReaderApiSettings;
  hasApiKey: boolean;
  /** True only when a writer plugin has an active connection to this library. */
  codexOnline?: boolean;
  antigravityOnline?: boolean;
  apiReady?: boolean;
  apiContextTokens?: number;
  error?: string;
}

// Bare hosts default to /v1. Honor custom API prefixes and full endpoints literally.
// Use the same canonical target when deciding whether a stored key still applies.
export function writerApiEndpoint(value: string, route: 'chat/completions' | 'models') {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error('请填写完整的 API 地址，例如 https://api.openai.com/v1。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      /[?#\\\s]/.test(value.trim())) {
    throw new Error('请使用不含账号、密码、空格或查询参数的 HTTP / HTTPS 地址。');
  }
  const path = url.pathname.replace(/\/+$/, '');
  const base = path ? path.replace(/\/(?:chat\/completions|models)$/i, '') : '/v1';
  url.pathname = base + '/' + route;
  return url.href;
}
