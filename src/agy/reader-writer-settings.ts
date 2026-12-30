// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  defaultApiParameters as defaults, validateApiParameters, writerApiEndpoint,
  type ReaderApiSettings, type ReaderWriterSettings, type WriterTarget,
} from '../core/reader-writer.js';
import { validateExternalProxyTargetUrl } from './external-api-client.js';
import { writePrivateJsonAtomic } from './update-store.js';

// One atomic local file binds the key to its destination. Nothing here is part of
// config.json, the story import/export format, an analyzer or a card's proxy.
export const READER_WRITER_FILE = 'reader-writer.local.json';
export const BREAKLINE_WRITER_FILE = 'reader-breakline.local.json';
const profileFile = (target: WriterTarget) =>
  target === 'breakline' ? BREAKLINE_WRITER_FILE : READER_WRITER_FILE;
const apiSettings = z.object({
  baseUrl: z.string().trim().min(1, '请填写 API 地址。').max(1024),
  model: z.string().trim().max(256).regex(/^[^\x00-\x1f\x7f]*$/, '模型 ID 不能含换行或控制字符。'),
  contextUnlocked: z.boolean().default(defaults.contextUnlocked),
  contextTokens: z.number().default(defaults.contextTokens),
  maxTokens: z.number().nullable().default(defaults.maxTokens),
  tokenField: z.enum(['max_tokens', 'max_completion_tokens']).default(defaults.tokenField),
  replyCount: z.number().default(defaults.replyCount),
  stream: z.boolean().default(defaults.stream),
  temperature: z.number().nullable().default(defaults.temperature),
  frequencyPenalty: z.number().nullable().default(defaults.frequencyPenalty),
  presencePenalty: z.number().nullable().default(defaults.presencePenalty),
  topP: z.number().nullable().default(defaults.topP),
}).superRefine((api, ctx) => {
  const message = validateApiParameters(api);
  if (message) ctx.addIssue({code:'custom', message});
});
const apiKey = z.string().trim().max(4096).regex(/^[\x20-\x7e]*$/, '密钥包含无效字符。')
  .transform(value => value.replace(/^Bearer\s+/i, '').trim());
const revision = z.string().max(64);
export const providerInput = {
  revision, provider: z.enum(['codex', 'antigravity', 'openai']), api: apiSettings.optional(), apiKey: apiKey.optional(),
};
export const probeInput = {
  revision, probe: z.enum(['models', 'chat']), api: apiSettings, apiKey: apiKey.optional(),
};
const stored = z.object(providerInput).extend({ revision: z.string().uuid() });
type Profile = z.infer<typeof stored>;

function endpoint(api: ReaderApiSettings, needModel: boolean) {
  const url = writerApiEndpoint(api.baseUrl, 'chat/completions');
  const checked = validateExternalProxyTargetUrl(url);
  if (!checked.ok) throw new Error(checked.reason);
  if (needModel && !api.model) throw new Error('请填写或选择写手模型 ID。');
  return url;
}

function read(root: string, target: WriterTarget, standalone = false): Profile {
  try {
    const file = path.join(root, profileFile(target));
    if (!fs.existsSync(file)) return { provider: standalone || target === 'breakline' ? 'openai' : 'codex', revision: '' };
    const profile = stored.parse(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
    if (target === 'breakline' && profile.provider !== 'openai') throw new Error();
    if (profile.api) endpoint(profile.api, true);
    else if (profile.provider === 'openai' || profile.apiKey) throw new Error();
    return profile;
  } catch {
    // A damaged profile must never silently route the next turn to a different account.
    throw new Error(target === 'breakline' ? '无法读取破线发送配置，请重新保存破线 API。'
      : '无法读取本机写手配置，请检查 reader-writer.local.json 或重新保存写手设置。');
  }
}

export function readerWriterSettings(root: string, target: WriterTarget = 'primary', standalone = false): ReaderWriterSettings {
  try {
    const { provider, revision, api, apiKey } = read(root, target, standalone);
    return { provider, revision, api, hasApiKey: Boolean(apiKey) };
  } catch (error) {
    return { provider: standalone || target === 'breakline' ? 'openai' : 'codex', revision: 'unavailable',
      hasApiKey: false, error: (error as Error).message };
  }
}

export function currentWriter(root: string, expectedRevision: string, target: WriterTarget = 'primary', standalone = false) {
  const current = read(root, target, standalone);
  if (current.revision !== expectedRevision) throw new Error(
    target === 'breakline' ? '破线发送设置已变更，请刷新页面核对后再试。' : '写手设置已变更，请刷新页面核对后再试。');
  return current;
}

function resolveApi(current: Profile, api: ReaderApiSettings, key: string | undefined, needModel: boolean) {
  const target = endpoint(api, needModel);
  const same = current.api && target === writerApiEndpoint(current.api.baseUrl, 'chat/completions');
  // Omitted = keep only at the same endpoint. Explicit empty = remove, including for a local model.
  return { api, apiKey: key ?? (same ? current.apiKey : undefined) };
}

function editableProfile(root: string, revision: string, target: WriterTarget): Profile {
  if (revision === 'unavailable' && readerWriterSettings(root,target).error) {
    return { provider: target === 'breakline' ? 'openai' : 'codex', revision: '' };
  }
  return currentWriter(root, revision, target);
}

export function probeWriterSettings(root: string, input: z.infer<z.ZodObject<typeof probeInput>>, target: WriterTarget = 'primary') {
  const current = editableProfile(root, input.revision, target);
  return resolveApi(current, input.api, input.apiKey, input.probe === 'chat');
}

export function saveReaderWriter(root: string, input: Profile, target: WriterTarget = 'primary') {
  if (target === 'breakline' && input.provider !== 'openai') throw new Error('破线发送只支持独立的 API。');
  const current = editableProfile(root, input.revision, target);
  if (input.provider === 'openai' && !input.api) throw new Error('请先填写 API 写手设置。');
  const connection = input.provider === 'openai'
    ? resolveApi(current, input.api!, input.apiKey, true)
    : { api: current.api, apiKey: current.apiKey };
  try {
    writePrivateJsonAtomic(path.join(root, profileFile(target)), {
      revision: randomUUID(), provider: input.provider, ...connection,
    });
  } catch {
    throw new Error('无法保存写手设置，请检查本机数据目录的写入权限。');
  }
}
