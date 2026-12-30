import { modelName, serviceOf } from '../core/api-services.js';
import { modelIds, providerHeaders } from './api-services.js';
import { defaultApiParameters, writerApiEndpoint, type ReaderApiSettings } from '../core/reader-writer.js';
import { estimateContextTokens } from '../core/story-log.js';
import { writerInstructions, type WriterReply } from './codex-writer-client.js';
import { ChatEventStream } from './chat-event-stream.js';
import { fetchExternalApiTarget } from './external-api-client.js';
import { publicWriterText } from './writer-text.js';

interface Connection {
  api: ReaderApiSettings;
  apiKey?: string;
}

const instructions = writerInstructions.baseInstructions + '\n' + writerInstructions.developerInstructions;
export function apiPromptBudget(api: ReaderApiSettings) {
  return Math.max(0, api.contextTokens - (api.maxTokens ?? 0) - estimateContextTokens(instructions));
}

// Only locally worded errors may reach a reader. Upstream errors, even malformed
// JSON and redirects, can contain authorization headers or entire story prompts.
class WriterApiError extends Error {}

interface ApiReply extends WriterReply {
  candidates?: string[];
}

function httpError(status: number, models: boolean, diagnostic: string) {
  let hint: string;
  if (status === 401 || status === 403) hint = '请检查 API 密钥和模型访问权限。';
  else if (status === 429) hint = '请求过多或额度不足，请检查配额后重试。';
  else if (models) hint = '请检查 API 地址。接口未提供模型列表时，可手动填写模型 ID。';
  else if (status === 413 || /context.length|context.window|too many tokens|prompt is too long|上下文.{0,6}(超|长)/i.test(diagnostic)) {
    hint = '剧情资料超出模型容量，请使用更长上下文的模型，或缩短历史和预设。';
  } else if (status === 404) hint = '请核对 Chat Completions 地址和模型 ID。';
  else if (status === 400 || status === 422) {
    if (/max_completion_tokens|max_tokens|maximum output/i.test(diagnostic)) {
      hint = '请检查最大回复长度和上限参数名，也可以留空使用模型默认值。';
    } else if (/\bn\b|multiple choices/i.test(diagnostic)) hint = '服务可能不支持多个回复，请将每次生成的回复数设为 1。';
    else hint = '请检查模型 ID、流式开关和生成参数，也可将采样参数留空。';
  }
  else hint = '请检查 API 服务和模型可用性。';
  return new WriterApiError('写手 API 返回 HTTP ' + status + '。' + hint);
}

async function readReply(response: Response, count: number, progress?: (text: string) => void, thinking?: () => void) {
  if (!response.body) throw new WriterApiError('写手 API 没有返回数据。');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let stream: ChatEventStream | undefined;
  let buffered = '';
  let json = false;
  let size = 0;
  // Detect the actual format. Some gateways ignore stream or set an incorrect Content-Type.
  for await (const bytes of response.body) {
    size += bytes.length;
    // In SSE, every token can carry hundreds of bytes of framing and metadata.
    if (size > (stream ? 128 * count : 64) * 1024 * 1024) throw new WriterApiError('写手 API 回复过大，已停止接收。');
    const part = decoder.decode(bytes, { stream: true });
    if (!stream) {
      buffered += part;
      if (json || !buffered.trimStart()) continue;
      json = /^\s*[\[{]/.test(buffered);
      if (json) continue;
      stream = new ChatEventStream(progress, thinking);
    }
    const complete = stream.push(buffered || part);
    buffered = '';
    if (complete) return complete;
  }
  if (stream) throw new WriterApiError('写手 API 的流式回复中途结束，未保存残缺正文。可关闭流式接收后重试。');
  return JSON.parse(buffered + decoder.decode());
}

async function request(
  { api, apiKey }: Connection, signal: AbortSignal,
  body?: Record<string, unknown>, progress?: (text: string) => void, thinking?: () => void,
) {
  const url = writerApiEndpoint(api.baseUrl, body ? 'chat/completions' : 'models');
  let received = false;
  try {
    const response = await fetchExternalApiTarget(url, {
      method: body ? 'POST' : 'GET', signal,
      headers: {
        Accept: body && api.stream ? 'text/event-stream, application/json' : 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...providerHeaders(api.baseUrl, apiKey, !body),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    received = true;
    if (!response.ok) {
      let diagnostic = '';
      if ((response.status === 400 || response.status === 422) && response.body) {
        for await (const chunk of response.body) {
          diagnostic = new TextDecoder().decode(chunk.subarray(0, 2048));
          break;
        }
      }
      await response.body?.cancel().catch(() => {});
      throw httpError(response.status, !body, diagnostic);
    }
    return await readReply(response, body ? api.replyCount : 1, progress, thinking);
  } catch (error) {
    if (error instanceof WriterApiError) throw error;
    if (signal.aborted) throw new WriterApiError('写手 API 请求已取消。');
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    if (code && /TIMEOUT/.test(code)) throw new WriterApiError('写手 API 连接等待超时，请检查服务端或网络。');
    if (code === 'UND_ERR_SOCKET' || code === 'ECONNRESET') throw new WriterApiError('写手 API 连接中断，本轮未写完。');
    throw new WriterApiError(received ? '写手 API 回复格式异常或连接中断，请检查接口是否兼容。'
      : '无法连接写手 API，请检查地址和网络。接口需直接可用，不能依赖重定向。');
  }
}

export async function listWriterModels(connection: Connection, signal: AbortSignal) {
  const result = await request(connection, signal);
  const ids = modelIds(result, connection.apiKey);
  if (!ids.length) throw new WriterApiError('未获取到模型列表，可手动填写模型 ID。');
  return [...new Set(ids.map(id => modelName(id, connection.api.baseUrl)).filter(Boolean))];
}

function echoesKey(text: string, key: string) {
  return text.trim() === key || text.includes('Bearer ' + key) || (key.length >= 8 && text.includes(key));
}

// null is an explicit, user-initiated connectivity probe. It never compiles a turn.
export async function writeWithApi(
  connection: Connection, prompt: string | null, signal: AbortSignal, progress?: (text: string) => void, thinking?: () => void,
): Promise<ApiReply> {
  const { api, apiKey } = connection;
  const messages = prompt === null ? [
    { role: 'system', content: '这是一条连接测试。' },
    { role: 'user', content: '请只回复 OK。' },
  ] : [
    { role: 'system', content: instructions },
    // Already compiled in preset order, including history depth, state, scripts and the current action.
    { role: 'user', content: prompt },
  ];
  // n is the total, including the first reply. A connection test always costs one short reply.
  const n = prompt === null ? 1 : api.replyCount;
  const service = serviceOf(api.baseUrl);
  const body: Record<string, unknown> = { model: modelName(api.model, api.baseUrl), messages, stream: api.stream, n };
  if (api.temperature != null) body.temperature = api.temperature;
  if (api.frequencyPenalty != null) body.frequency_penalty = api.frequencyPenalty;
  if (api.presencePenalty != null) body.presence_penalty = api.presencePenalty;
  if (api.topP != null) body.top_p = api.topP;
  if (api.maxTokens != null) body[api.tokenField] = api.maxTokens;
  if (service === 'claude' && api.maxTokens == null) body.max_tokens = defaultApiParameters.maxTokens;
  const result = await request(connection, signal, body, api.stream ? progress : undefined, thinking);
  if (result?.error || !Array.isArray(result?.choices) || !result.choices.length) {
    throw new WriterApiError('写手 API 未正常完成对话，未保存本轮。');
  }
  const candidates: string[] = [];
  let failure: unknown;
  for (const choice of result.choices.slice(0, n).sort((a: any,b: any) => (a?.index ?? 0) - (b?.index ?? 0))) {
    try { candidates.push(readChoice(choice, apiKey)); }
    catch (error) { failure ??= error; }
  }
  if (!candidates.length) throw failure;
  const tokens = result.usage?.total_tokens;
  return {
    text: candidates[0], candidates: n > 1 ? candidates : undefined,
    contextTokens: Number.isSafeInteger(tokens) && tokens > 0 ? tokens : 0,
    contextWindow: api.contextTokens,
  };
}

function readChoice(choice: any, apiKey?: string) {
  const message = choice?.message;
  if (choice?.finish_reason === 'length') throw new WriterApiError('回复达到输出上限，未保存截断的正文。请调高输出上限或缩短本楼。');
  if (message?.refusal || choice?.finish_reason === 'content_filter') throw new WriterApiError('写手 API 未能提供本轮正文。');
  if (choice?.error || message?.tool_calls?.length || message?.function_call ||
      (choice?.finish_reason && choice.finish_reason !== 'stop')) {
    throw new WriterApiError('写手 API 未正常完成对话，未保存本轮。');
  }
  const content = message?.content;
  const text = Array.isArray(content) ? content.map(part =>
    (!part?.type || part.type === 'text' || part.type === 'output_text') && typeof part?.text === 'string' ? part.text : '',
  ).join('') : content;
  if (typeof text !== 'string' || !text.trim() || (apiKey && echoesKey(text, apiKey))) {
    throw new WriterApiError('写手 API 没有返回有效的公开正文，请核对模型和对话接口。');
  }
  return publicWriterText(text);
}
