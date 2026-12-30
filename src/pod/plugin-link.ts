import { connectCore, ensureCore, upgradeIdleCore, type Connection } from './client.js';
import { coreGeneration } from './environment.js';
import type { PlatformWriter } from '../core/reader-writer.js';

type Sessions = { receive: NonNullable<Parameters<typeof connectCore>[1]>; close: () => void };

// Both plugins attach to an existing library in the background. Only a user's
// explicit panel open can start a standalone process. A CLI writer may itself
// load plugins, so its nested server must never acquire its own writer.
export class PluginLink {
  private connection?: Connection;
  private attempt?: Promise<Connection | null>;
  private timer?: NodeJS.Timeout;
  private closed = false;
  private readonly nested = process.env.POD_WRITER_WORKER === '1';
  constructor(private role:PlatformWriter, private create:()=>Sessions) {}

  async join(start:boolean):Promise<Connection|null> {
    if (this.nested || this.closed) return null;
    if (this.connection?.channel.open) return this.connection;
    if (this.attempt) {
      const pending = await this.attempt;
      return pending || !start ? pending : this.join(true);
    }
    this.attempt = this.attach(start).finally(()=>{this.attempt=undefined;});
    return this.attempt;
  }
  private async attach(start:boolean) {
    if (start && this.role === 'antigravity' && await upgradeIdleCore() === 'busy')
      throw Error('电脑或手机正在使用旧版。请在本轮结束后退出旧版，再打开新版命定之诗。');
    const sessions = this.create();
    try {
      const next = start ? await ensureCore(this.role,process.execPath,sessions.receive)
        : await connectCore(this.role,sessions.receive);
      if (this.closed || !next?.channel.open ||
          (this.role === 'antigravity' && (next.state.generation ?? 0) < coreGeneration)) {
        next?.channel.close();
        sessions.close();
        return null;
      }
      this.connection = next;
      next.channel.onClose(()=>{
        if (this.connection === next) this.connection = undefined;
        sessions.close();
      });
      return next;
    } catch(e) {sessions.close(); throw e;}
  }

  watch() {
    if (this.closed || this.nested || this.timer) return;
    const check=()=>{if (!this.connection) void this.join(false).catch(()=>{});};
    this.timer=setInterval(check,1800);
    this.timer.unref();
    check();
  }

  close() {
    this.closed=true;
    clearInterval(this.timer);
    this.connection?.channel.close();
  }
}
