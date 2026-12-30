interface ChatToolCall {
  index: number;
  id?: string;
  type?: string;
  function: { name: string; arguments: string };
}

interface ChatChoice {
  index: number;
  message: {
    role: 'assistant';
    content?: string;
    reasoning?: string;
    reasoning_content?: string;
    refusal?: string;
    tool_calls?: ChatToolCall[];
  };
  finish_reason: string | null;
}

// The proxy buffers a whole response. The reader feeds decoded chunks as they
// arrive. Both require complete SSE frames and [DONE] before accepting any text.
export class ChatEventStream {
  private choices = new Map<number, ChatChoice>();
  private meta: Record<string, unknown> = { object: 'chat.completion' };
  private pending = '';

  constructor(private progress?: (text: string) => void, private thinking?: () => void) {}

  push(text: string) {
    this.pending += text;
    // A CRLF pair can itself be split between two network reads.
    const tail = this.pending.endsWith('\r') ? '\r' : '';
    const frames = this.pending.slice(0, this.pending.length - tail.length).replace(/\r\n?/g, '\n').split('\n\n');
    this.pending = frames.pop()! + tail;
    for (const frame of frames) {
      const result = this.consume(frame);
      if (!result) throw new Error('流式回复格式错误或包含错误事件。');
      if (result !== true) return result;
    }
  }

  private consume(frame: string) {
    const { choices, meta } = this;
    const lines = frame.split('\n');
    if (lines.some(line => /^event: *error\s*$/.test(line))) return;
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n').trim();
    if (!data) return true;
    if (data === '[DONE]') {
      if (!choices.size) return;
      return { ...meta, choices: Array.from(choices.values()).sort((a, b) => a.index - b.index) };
    }
    let chunk;
    try { chunk = JSON.parse(data); } catch { return; }
    if (chunk?.error || chunk?.type === 'error' || !Array.isArray(chunk?.choices)) return;
    for (const key of ['id', 'model', 'created', 'usage', 'system_fingerprint']) {
      if (chunk[key] != null) meta[key] = chunk[key];
    }
    for (const [position, part] of chunk.choices.entries()) {
      const index = part?.index ?? position;
      if (!Number.isSafeInteger(index) || index < 0 || !part || part.error || part.finish_reason === 'error') return;
      const choice: ChatChoice = choices.get(index) ?? { index, message: { role: 'assistant' }, finish_reason: null };
      const delta = part.delta ?? part.message;
      if (!delta && !part.finish_reason) return;
      if (part.finish_reason) choice.finish_reason = part.finish_reason;
      const message = choice.message;
      for (const key of ['content', 'reasoning', 'reasoning_content', 'refusal'] as const) {
        const value = delta?.[key];
        if (typeof value !== 'string') continue;
        // The proxy still returns the provider's original response. The story writer
        // only needs a phase signal, never a copy of the model's private notes.
        if (this.thinking && (key === 'reasoning' || key === 'reasoning_content')) {
          if (index === 0 && value) this.thinking();
          continue;
        }
        message[key] = (message[key] ?? '') + value;
      }
      if (Array.isArray(delta?.tool_calls)) {
        const calls: ChatToolCall[] = message.tool_calls ??= [];
        for (const [pos, tool] of delta.tool_calls.entries()) {
          const id = tool?.index ?? pos;
          if (!Number.isSafeInteger(id) || id < 0 || !tool) return;
          let call = calls.find(c => c.index === id);
          if (!call) {
            call = { index: id, function: { name: '', arguments: '' } };
            calls.push(call);
          }
          if (tool.id) call.id = tool.id;
          if (tool.type) call.type = tool.type;
          call.function.name += tool.function?.name ?? '';
          call.function.arguments += tool.function?.arguments ?? '';
        }
      }
      choices.set(index, choice);
      if (index === 0 && delta?.content && message.content) this.progress?.(message.content);
    }
    return true;
  }
}

export function parseChatEventStream(text: string) {
  try { return new ChatEventStream().push(text); }
  catch { return undefined; }
}
