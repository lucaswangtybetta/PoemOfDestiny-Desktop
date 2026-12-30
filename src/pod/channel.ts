import type { Socket } from 'node:net';
import { randomUUID } from 'node:crypto';

// Messages on the private Windows pipe are never exposed as HTTP/MCP actions.
// Both sides issue requests. A write can report progress until that exact id
// completes or its owning socket closes.
interface Packet {
  id: string;
  method?: string;
  progress?: boolean;
  value?: unknown;
  error?: string;
}
type Reporter = (value: unknown) => void;
type Handler = (method: string, input: unknown, report: Reporter) => unknown;
interface Pending {
  resolve: Reporter;
  reject: (err: Error) => void;
  report?: Reporter;
  timer?: NodeJS.Timeout;
}
const limit = 32 * 1024 * 1024;

export class Channel {
  private buffer = '';
  private readonly requests = new Map<string, Pending>();
  private readonly listeners = new Set<() => void>();
  private ended = false;

  constructor(private socket: Socket, private handle: Handler = () => { throw new Error('不支持的插件操作。'); }) {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      let pos: number;
      while ((pos = this.buffer.indexOf('\n')) !== -1) {
        if (pos > limit) return this.close();
        const raw = this.buffer.slice(0, pos);
        this.buffer = this.buffer.slice(pos + 1);
        try {
          const packet: Packet = JSON.parse(raw);
          if (typeof packet?.id !== 'string' || packet.id.length > 80) return this.close();
          this.receive(packet);
        } catch { return this.close(); }
      }
      if (this.buffer.length > limit) this.close();
    });
    socket.on('error', () => this.close());
    socket.on('close', () => this.close());
  }

  get open() { return !this.ended && !this.socket.destroyed; }

  onClose(fn: () => void) {
    if (this.ended) fn(); else this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private send(packet: Packet) {
    if (!this.open) return;
    const text = JSON.stringify(packet);
    if (text.length > limit) { this.close(); return; }
    this.socket.write(text + '\n');
  }

  call<T>(method: string, value: unknown = {}, timeout = 10000, report?: Reporter): Promise<T> {
    if (!this.open) return Promise.reject(new Error('插件连接已经关闭，请重新连接。'));
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const pending: Pending = { resolve: result => resolve(result as T), reject, report };
      if (timeout) pending.timer = setTimeout(() => {
        this.requests.delete(id);
        reject(new Error('等待本机插件响应超时。'));
      }, timeout);
      this.requests.set(id, pending);
      this.send({ id, method, value });
    });
  }

  private receive({ id, method, progress, value, error }: Packet) {
    if (method) {
      const report = (part: unknown) => this.send({ id, progress: true, value: part });
      void Promise.resolve().then(() => this.handle(method, value, report)).then(
        reply => this.send({ id, value: reply }),
        reason => this.send({ id, error: reason instanceof Error ? reason.message : '插件操作失败。' }),
      );
      return;
    }
    const pending = this.requests.get(id);
    if (!pending) return;
    if (progress) { pending.report?.(value); return; }
    clearTimeout(pending.timer);
    this.requests.delete(id);
    if (error) pending.reject(new Error(error));
    else pending.resolve(value);
  }

  close() {
    if (this.ended) return;
    this.ended = true;
    this.socket.destroy();
    for (const pending of this.requests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('本机插件连接中断，已停止这次请求。'));
    }
    this.requests.clear();
    for (const fn of this.listeners) fn();
    this.listeners.clear();
  }
}

export type ClientRole = 'desktop' | 'codex' | 'antigravity' | 'inspect';
export type HostState = {
  generation?: number;
  protocol: number;
  pid: number;
  url: string;
  library: string;
  codex: boolean;
  antigravity: boolean;
  externalWriters?: boolean;
  desktop: boolean;
  writing: boolean;
  phone: boolean;
};
