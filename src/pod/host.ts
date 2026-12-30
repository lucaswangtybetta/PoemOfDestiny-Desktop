import fs from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { randomBytes } from 'node:crypto';
import { writePrivateJsonAtomic } from '../agy/update-store.js';
import { coreGeneration, coreVersion, type PodEnvironment } from './environment.js';
import { Channel, type ClientRole, type HostState } from './channel.js';
import { PluginConnector } from './connector.js';
import { ManagedWriters } from './plugin-management.js';

interface Services {
  writing: () => boolean;
  phone: () => boolean;
  connected: () => void;
  panel?: (method: string, input: unknown, signal: AbortSignal) => unknown;
  stop: () => Promise<void>;
}

// Reserve the named pipe before opening the library. Multiple desktop/plugin
// launches can race, but only one process may write a given library.
export class PodHost {
  private readonly server = createServer(socket => this.accept(socket));
  private readonly clients = new Map<Channel, ClientRole>();
  private readonly token = randomBytes(32).toString('hex');
  private services?: Services;
  private idle?: NodeJS.Timeout;
  private closing = false;
  private changed = () => {
    if (!this.closing) { this.services?.connected(); this.checkIdle(); }
  };
  readonly connector = new PluginConnector(this.changed);
  readonly antigravity = new PluginConnector(this.changed, 'Antigravity');
  readonly plugins = new ManagedWriters(
    () => [...this.clients].find(([,role]) => role === 'desktop')?.[0],
    platform => platform === 'codex' ? this.connector.online : this.antigravity.online,
    () => !!this.services?.writing() || this.closing,
  );
  connectionStatus() {
    const {desktop,phone,writing,codex,antigravity,url} = this.state();
    return {desktop,phone,writing,codex,antigravity,url};
  }

  constructor(readonly pod: PodEnvironment, private managed: boolean) {}

  async reserve() {
    await new Promise<void>((resolve, reject) => {
      const failure = (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE'
        ? new Error('资料库已有运行中的命定之诗，请使用已启动的窗口。') : error);
      this.server.once('error', failure);
      this.server.listen({ path: this.pod.pipe, exclusive: true }, () => {
        this.server.off('error', failure);
        resolve();
      });
    });
  }

  ready(services: Services) {
    this.services = services;
    writePrivateJsonAtomic(this.pod.tokenPath, { protocol: coreVersion, token: this.token, pid: process.pid });
    this.checkIdle();
  }

  private state(): HostState {
    return { protocol: coreVersion, generation: coreGeneration, pid: process.pid, library: this.pod.relative, url: this.pod.origin + '/',
      codex: this.connector.online, antigravity: this.antigravity.online,
      externalWriters: this.hasExternalWriters(),
      desktop: [...this.clients.values()].includes('desktop'),
      phone: this.services?.phone() ?? false, writing: this.services?.writing() ?? false };
  }

  private accept(socket: Socket) {
    if (this.closing || !this.services) { socket.destroy(); return; }
    const deadline = setTimeout(() => socket.destroy(), 5000);
    const lifetime = new AbortController();
    const channel = new Channel(socket, (method, input) => {
      const role = this.clients.get(channel);
      if (!role) {
        const hello = input as { protocol: number; token: string; role: ClientRole; hookTransport?: number };
        if (method !== 'hello' || hello?.protocol !== coreVersion || hello?.token !== this.token ||
            !['desktop', 'codex', 'antigravity', 'inspect'].includes(hello?.role)) {
          channel.close();
          return;
        }
        clearTimeout(deadline);
        this.clients.set(channel, hello.role);
        if (hello.role === 'codex') this.connector.attach(channel);
        // An older open panel may still read the library while the plugin is
        // updating. Only route writing to a host capable of accepting steps.
        if (hello.role === 'antigravity' && hello.hookTransport === 1) this.antigravity.attach(channel);
        this.checkIdle();
        return this.state();
      }
      if (method === 'status') return this.state();
      if (role === 'antigravity' && (method === 'panel/action' || method === 'panel/status') && this.services?.panel)
        return this.services.panel(method, input, lifetime.signal);
      if (role === 'desktop' && method === 'shutdown') {
        if (this.services?.writing()) throw new Error('请等待本轮正文或生图任务完成。');
        setTimeout(() => void this.close(), 50);
        return true;
      }
      throw new Error('当前入口不支持此操作。');
    });
    channel.onClose(() => {
      clearTimeout(deadline);
      lifetime.abort();
      this.clients.delete(channel);
      this.checkIdle();
    });
  }

  // A local on-demand writer must not keep its own server alive on exit.
  private hasExternalWriters() {
    return this.connector.count > Number(this.plugins.owns('codex')) ||
      this.antigravity.count > Number(this.plugins.owns('antigravity'));
  }

  private checkIdle() {
    clearTimeout(this.idle);
    if (!this.managed || this.closing || this.state().desktop || this.hasExternalWriters()) return;
    this.idle = setTimeout(() => {
      if (this.state().writing || this.state().phone) this.checkIdle();
      else void this.close();
    }, 30000);
    this.idle.unref();
  }

  async close() {
    if (this.closing) return;
    this.closing = true;
    this.plugins.close();
    clearTimeout(this.idle);
    for (const client of this.clients.keys()) client.close();
    try {
      const current = JSON.parse(fs.readFileSync(this.pod.tokenPath, 'utf8'));
      if (current.pid === process.pid && current.token === this.token) fs.unlinkSync(this.pod.tokenPath);
    } catch { /* Failed startup or already stopped. */ }
    try { await this.services?.stop(); }
    finally { if (this.server.listening) await new Promise<void>(resolve => this.server.close(() => resolve())); }
  }
}
