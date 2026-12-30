import { App } from '@modelcontextprotocol/ext-apps';
import { callAppTool, type AppCallOptions, type AppToolResult } from './app-rpc';
import type { CompanionBootMeta, CompanionSseEvent } from './companion-client';
import { ATLAS_IMAGES } from '../core/reader-map';

let current: PodPanelClient|undefined;

export async function panelImages(evt:MessageEvent, cardId?:string, readOnly?:boolean) {
  const port = evt.ports?.[0];
  if (!port) return;
  const {kind, op, key, value} = evt.data;
  const client = current;
  try {
    if (!client || !cardId || (readOnly && op !== 'list' && op !== 'get')) throw Error();
    const response = await callAppTool({callServerTool:client.call.bind(client)},'story_app_panel_images',
      {cardId,kind,op,key,value});
    if (response.isError || !response.structuredContent) throw Error();
    port.postMessage({ok:true,result:response.structuredContent.value});
  } catch {port.postMessage({ok:false});}
  finally {port.close();}
}

async function panelAsset(file:'video'|'lyrics'|'map', signal:AbortSignal, mapId?:number, progress?:(percent:number)=>void) {
  const client=current;
  if(!client)throw Error('侧栏还没有连接。');
    const parts:Blob[]=[];
    let next=0,total=1,completed=0;
    const read=async()=>{
      while(next<total) {
        const index=next++;
        if(signal.aborted)throw Error('已停止加载。');
        const response=await client.call({name:'pod_panel_media',arguments:{file,index,...(file==='map'?{mapId}:{})}},{signal});
        const value=response.structuredContent as {index:number;data:string;total:number}|undefined;
        if(response.isError || !value || value.index!==index || !Number.isInteger(value.total) ||
          value.total<1 || value.total>(file==='map'?69:4096) || (index && value.total!==total))
          throw Error(file==='map'?'无法读取内置地图。':'无法读取内置 MV。');
        total=value.total;
        const raw=atob(value.data);
        const bytes=new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
        parts[index]=new Blob([bytes]);
        if(file==='video' && !signal.aborted)progress?.(Math.floor(++completed/total*100));
        if(index===0)break;
      }
    };
    await read();
    await Promise.all([read(),read(),read()]);
    return new Blob(parts,{type:file==='map'?ATLAS_IMAGES[mapId!][2]:file==='video'?'video/mp4':'text/vtt'});
}

export function panelMap(mapId:number,signal:AbortSignal) {
  return panelAsset('map',signal,mapId);
}

export async function panelMovie(signal:AbortSignal, progress:(percent:number)=>void) {
  const lyrics=await panelAsset('lyrics',signal);
  const video=await panelAsset('video',signal,undefined,progress);
  return {lyrics,video};
}

// A panel runs in an opaque origin. Keep its transport separate from both the
// LAN pairing cookie and the loopback browser key. Leave a fourth host request
// slot free for status so a multi-megabyte bootstrap cannot bury the controls.
export class PodPanelClient {
  private app = new App({ name:'poem-of-destiny',version:'1.0.0' },{}, {autoResize:false});
  private timer?: ReturnType<typeof setTimeout>;
  private revision?:string;
  private stamp='';
  private closed=false;
  private offline=false;
  private pending=0;
  private queue:Array<()=>void>=[];
  constructor(private boot:CompanionBootMeta, private emit:(event:CompanionSseEvent)=>void) {}

  async connect() {
    this.app.onteardown=async()=>{ this.stop(); return {}; };
    await this.app.connect();
    if (!this.closed) {
      current=this;
      await this.tick();
    }
  }

  private async tick() {
    if(this.closed)return;
    try {
      const reply=await this.app.callServerTool({name:'pod_panel_status',arguments:{panelKey:this.boot.panelKey}},{timeout:12000});
      if(this.closed)return;
      const data=reply.structuredContent as {revision?:string;writer?:CompanionSseEvent['status']} | undefined;
      if(reply.isError || typeof data?.revision !== 'string')throw Error('侧栏已断开。');
      const changed=this.offline || (this.revision!==undefined && data.revision!==this.revision);
      this.offline=false;
      this.revision=data.revision;
      if(changed)this.emit({type:'revision',desktopRelayOnline:true});
      const status=data.writer;
      const stamp=status ? [status.submissionId,status.updatedAt,status.phase,status.chars].join(':') : '';
      if(status && stamp!==this.stamp)this.emit({type:'writer',status});
      this.stamp=stamp;
    } catch {
      if(!this.closed && !this.offline)this.emit({type:'status',desktopRelayOnline:false});
      this.offline=true;
    } finally {
      if(!this.closed)this.timer=setTimeout(()=>void this.tick(),this.offline || document.hidden ? 3000 : 1000);
    }
  }
  async call(params:{name:string;arguments?:Record<string,unknown>},options?:AppCallOptions):Promise<AppToolResult> {
    if(params.name!=='story_app_call' && params.name!=='pod_panel_media')throw Error('侧栏操作不可用。');
    if(this.pending>=3)await new Promise<void>(ready=>this.queue.push(ready));
    this.pending++;
    try {
      if(this.closed || options?.signal?.aborted)throw Error('本次操作已取消。');
      const result=await this.app.callServerTool({...params,arguments:{...params.arguments,panelKey:this.boot.panelKey}},options);
      if(this.closed)throw Error('侧栏已关闭。');
      return result;
    } finally {
      this.pending--;
      this.queue.shift()?.();
    }
  }
  private stop(){
    this.closed=true;
    if(current===this)current=undefined;
    clearTimeout(this.timer);
    for(const ready of this.queue.splice(0))ready();
  }
  async close(){
    this.stop();
    await this.app.close();
  }
}
