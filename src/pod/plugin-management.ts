import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import type { Channel } from './channel.js';
import type { PlatformWriter } from '../core/reader-writer.js';
import { PluginLink } from './plugin-link.js';
import { CodexSessions } from './codex-sessions.js';
import { AntigravitySessions } from './antigravity-sessions.js';

export type PluginOperation = 'status' | 'install' | 'connect' | 'remove';
type Response = { approved?: boolean; installed?: boolean; enabled?: boolean; note?: string };

// A standalone sidebar may be the only window. Open our own packaged desktop
// for its native confirmation, never an executable selected by the web page.
async function showDesktop(get: () => Channel | undefined) {
  const runtime = path.dirname(process.execPath);
  const exe = path.resolve(runtime, '../../../PoemOfDestiny.exe');
  if (process.platform !== 'win32' || path.basename(runtime) !== 'runtime' ||
      !fs.statSync(exe,{throwIfNoEntry:false})?.isFile()) return;
  const child = spawn(exe, [], { cwd:path.dirname(exe), detached:true, stdio:'ignore' });
  let failed=false;
  child.once('error',()=>{failed=true;});
  child.unref();
  for(let i=0;i<80 && !failed;i++){
    const desktop=get();
    if(desktop)return desktop;
    await delay(150);
  }
}

// Only the desktop can approve a plugin. A manually connected writer uses the
// same PluginLink, session lifecycle and request transport as its /pod panel.
export class ManagedWriters {
  private readonly links = new Map<PlatformWriter,PluginLink>();
  private busy = false;
  constructor(private desktop:()=>Channel | undefined, private online:(p:PlatformWriter)=>boolean,
    private writing:()=>boolean) {}

  owns(platform:PlatformWriter) { return this.links.has(platform); }
  release(platform:PlatformWriter) {
    const link=this.links.get(platform);
    this.links.delete(platform);
    link?.close();
  }
  close() {
    this.release('codex');
    this.release('antigravity');
  }

  async request(platform:PlatformWriter, operation:PluginOperation, signal:AbortSignal) {
    const peek=operation==='status';
    if(!peek && (this.busy || this.writing()))throw Error('正在处理其他操作，请结束后再试。');
    if(!peek)this.busy=true;
    try {
      if(operation==='connect' && this.online(platform))return {connected:true};
      let desktop=this.desktop();
      if(!desktop && !peek)desktop=await showDesktop(this.desktop);
      signal.throwIfAborted();
      if(!desktop) {
        if(peek)return {connected:this.online(platform)};
        throw Error('请在电脑打开命定之诗桌面版，再点这里的按钮。');
      }
      const reply=await desktop.call<Response>('desktop/plugin',{platform,operation},peek?55000:180000);
      if(peek)return {...reply,connected:this.online(platform)};
      if(!reply?.approved)return {canceled:true,connected:this.online(platform)};
      if(operation==='remove') {
        this.release(platform);
        return {removed:true,connected:this.online(platform)};
      }
      signal.throwIfAborted();
      if(!this.online(platform)){
        const link=platform==='codex'
          ? new PluginLink(platform,()=>new CodexSessions())
          : new PluginLink(platform,()=>new AntigravitySessions());
        this.links.set(platform,link);
        try {
          const client=await link.join(false);
          if(!client?.channel.open)throw Error('插件已安装，连接暂未建立，请重试。');
          client.channel.onClose(()=>{if(this.links.get(platform)===link)this.links.delete(platform);});
        } catch(error){this.release(platform);throw error;}
      }
      return {connected:this.online(platform),installed:true};
    } finally {if(!peek)this.busy=false;}
  }
}
