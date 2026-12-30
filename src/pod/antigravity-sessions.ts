import { randomUUID } from 'node:crypto';
import { AntigravityCli, agyModel } from './antigravity-cli.js';
import type { CodexWriterCatalog } from '../core/types.js';

interface Session {
  id:string;
  controller:AbortController;
  busy:boolean;
  conversation?:string;
  model?:string;
}

// Only this plugin holds the native conversation IDs. The shared core supplies
// opaque handles scoped to the current connector, never a platform chat ID.
export class AntigravitySessions {
  private sessions = new Map<string,Session>();
  private lifetime = new AbortController();
  private cached?:{expires:number; catalog:Promise<CodexWriterCatalog>};

  constructor(private cli:Pick<AntigravityCli,'models'|'write'|'close'> = new AntigravityCli()) {}

  private models() {
    if (this.cached && this.cached.expires > Date.now()) return this.cached.catalog;
    const catalog = this.cli.models(this.lifetime.signal);
    this.cached = {expires:Date.now()+300000,catalog};
    void catalog.catch(()=>{if(this.cached?.catalog===catalog)this.cached=undefined;});
    return catalog;
  }

  receive = async (method:string, input:unknown, report:(value:unknown)=>void) => {
    if (this.lifetime.signal.aborted) throw Error('Antigravity 连接已关闭。');
    if (method === 'writer/models') return this.models();
    const {handle,prompt,settings} = (input ?? {}) as {
      handle:string;prompt?:string;settings?:{model:string;effort:string};
    };
    if (typeof handle !== 'string' || !/^[0-9a-f-]{36}$/.test(handle)) throw Error('本轮写手标识无效。');
    if (method === 'writer/start') {
      if (this.sessions.has(handle)) throw Error('本轮写手已经启动。');
      const session:Session = { id:randomUUID(),controller:new AbortController(),busy:true };
      this.sessions.set(handle,session);
      try {
        const catalog = await this.models();
        if (session.controller.signal.aborted) throw Error('Antigravity 启动已取消。');
        session.busy=false;
        return { id:session.id, model:catalog.defaultModel, hookTransport:1 };
      } catch (error) {
        if (this.sessions.get(handle)===session) this.sessions.delete(handle);
        throw error;
      }
    }
    const session = this.sessions.get(handle);
    if (method === 'writer/close') {
      this.sessions.delete(handle);
      session?.controller.abort();
      return true;
    }
    if (method!=='writer/write' || !session || session.busy || typeof prompt!=='string' ||
        !prompt.trim() || typeof settings?.model!=='string' || typeof settings.effort!=='string')
      throw Error('本轮 Antigravity 写手尚未就绪或正在生成。');
    session.busy = true;
    try {
      const model = agyModel(await this.models(),settings.model,settings.effort);
      const { signal } = session.controller;
      if (signal.aborted) throw Error('已取消本轮。');
      if (session.model && session.model !== model) throw Error('Antigravity 模型已更改，请重置写手。');
      const {conversation,...reply} = await this.cli.write(model,session.conversation,prompt,
        event=>{if(!signal.aborted) report(event);},signal);
      if (signal.aborted || this.sessions.get(handle)!==session) throw Error('本轮写作已取消。');
      session.conversation = conversation;
      session.model = model;
      return reply;
    } catch (e) {
      // Never resume a session after a partial response, cancellation or timeout.
      if (this.sessions.get(handle)===session) this.sessions.delete(handle);
      session.controller.abort();
      throw e;
    } finally { session.busy=false; }
  };

  close() {
    this.lifetime.abort();
    for (const s of this.sessions.values()) s.controller.abort();
    this.sessions.clear();
    this.cli.close();
  }
}
