import { randomUUID } from 'node:crypto';
import type { WriterConnector } from '../agy/codex-writer.js';
import type { WriterProgress, WriterReply, WriterThread } from '../agy/codex-writer-client.js';
import type { CodexWriterCatalog } from '../core/types.js';
import type { Channel } from './channel.js';

// A retained session is bound to the plugin process that started it. If that
// process exits, a different host may start a clean session on the next turn,
// but it must never retry an in-flight prompt or claim to have its context.
class PluginThread implements WriterThread {
  private readonly handle = randomUUID();
  private closed = false;
  id = '';
  model = '';
  constructor(private channel: Channel, private platform: string) {}
  get alive() { return !this.closed && this.channel.open; }
  async start() {
    const instance = await this.channel.call<{id: string; model: string; hookTransport?: number}>('writer/start', { handle: this.handle }, 60000);
    if (!this.alive || !instance?.id) throw new Error('本轮写手已取消或未成功启动。');
    // An older plugin can survive a desktop upgrade. Reject it before it
    // submits any content as a single, potentially truncated user message.
    if (this.platform === 'Antigravity' && instance.hookTransport !== 1) {
      this.close();
      throw new Error('当前反重力插件尚未支持分段发送。请在桌面版更新插件后重新打开 /pod，本轮尚未发送。');
    }
    this.id = instance.id;
    this.model = instance.model;
  }
  async write(prompt: string, progress: WriterProgress, settings: {model:string; effort:string}) {
    if (!this.alive || !this.id) throw new Error('写手已经断开连接。');
    const reply = await this.channel.call<WriterReply>('writer/write', { handle: this.handle, prompt, settings }, 0,
      part => { if (this.alive) progress(part as Parameters<WriterProgress>[0]); });
    if (!this.alive || typeof reply?.text !== 'string') throw new Error('写手没有返回有效正文。');
    return reply;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.channel.open) void this.channel.call('writer/close', { handle: this.handle }).catch(() => {});
  }
}

export class PluginConnector implements WriterConnector {
  private readonly hosts = new Set<Channel>();
  constructor(private changed: () => void, private platform = 'Codex') {}
  get online() { return !!this.hosts.size; }
  get count() { return this.hosts.size; }
  attach(channel: Channel) {
    this.hosts.add(channel);
    channel.onClose(() => { this.hosts.delete(channel); this.changed(); });
    this.changed();
  }
  private select() {
    const channel = this.hosts.values().next().value;
    if (!channel?.open) throw new Error(this.platform + ' 插件未连接，请在 ' + this.platform + ' 中打开 /pod。');
    return channel;
  }
  createThread() { return new PluginThread(this.select(),this.platform); }
  listModels() { return this.select().call<CodexWriterCatalog>('writer/models', {}, 60000); }
}
