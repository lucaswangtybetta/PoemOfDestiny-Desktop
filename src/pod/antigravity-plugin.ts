import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { PluginLink } from './plugin-link.js';
import { AntigravitySessions } from './antigravity-sessions.js';
import { readMapPart } from '../agy/reader-map.js';
import { ATLAS_IMAGES } from '../core/reader-map.js';
import { readWelcomePart } from '../agy/welcome-media.js';
import type { HostState } from './channel.js';

const server = new McpServer({name:'pod',version:'1.0.0'});
const link = new PluginLink('antigravity',()=>new AntigravitySessions());
const uri = 'ui://poem-of-destiny/reader.html';
const mimeType = 'text/html;profile=mcp-app';
const panelKey = randomBytes(32).toString('hex');
// Only the built-in card's public resource origins are needed for its optional
// online modules and images. Keep API requests on the local reader transport.
const modules = ['https://cdn.poem-of-destiny.com','https://testingcf.jsdelivr.net',
  'https://cdn.jsdelivr.net','https://fastly.jsdelivr.net','https://gcore.jsdelivr.net','https://cdnjs.cloudflare.com'];
const meta = {ui:{prefersBorder:false,csp:{
  resourceDomains:['blob:',...modules,'https://fonts.gstatic.com','https://fonts.googleapis.com',
    'https://i.ibb.co','https://l.urusai.cc','https://i.urusai.cc','https://img.baibai.cv'],
  frameDomains:['blob:'],connectDomains:['blob:',...modules,'https://i.ibb.co'],
}}};

// Loading the static UI never puts a save, credentials or the desktop session
// key in a tool result. Only the local view can dispatch the registered actions.
server.resource('poem-of-destiny',uri,{mimeType,_meta:meta},async()=>{
  const boot = {version:'1.0.0',podPanel:true,panelKey,authenticated:true,desktopRelayOnline:true};
  const html = fs.readFileSync(new URL('../ui/index.html',import.meta.url),'utf8');
  const text = html.replace(/<head\b[^>]*>/i,tag=>tag+'<script>window.__TAVERN_COMPANION__='+JSON.stringify(boot)+';</script>');
  return {contents:[{uri,mimeType,text,_meta:meta}]};
});
server.registerTool('open_reader',{
  title:'命定之诗',
  description:'Open the POEM OF DESTINY side panel. Does not submit a game action or create a turn.',
  inputSchema:{},
  _meta:{ui:{resourceUri:uri},'com.google.antigravity/ui':{
    entrypoints:[{type:'aux_pane',title:'命定之诗'},{type:'global',title:'命定之诗'}],
  }},
},async()=>{
  try {
    if (!await link.join(true)) throw Error('当前写手进程无法打开侧栏。');
    return {content:[{type:'text',text:'命定之诗已连接。'}]};
  } catch(error) {
    return {isError:true,content:[{type:'text',text:error instanceof Error ? error.message : '请打开新版命定之诗。'}]};
  }
});
server.registerTool('reader_status',{
  description:'Check whether POEM OF DESTINY is connected. No story, model or account data.',
  inputSchema:{},
},async()=>{
  const connection=await link.join(false);
  const state=await connection?.channel.call<HostState>('status');
  return {content:[{type:'text',text:state?'已连接':'独立版未启动'}],
    structuredContent:{connected:!!state, desktop:!!state?.desktop,phone:!!state?.phone,
      writing:!!state?.writing,codex:!!state?.codex,antigravity:!!state?.antigravity}};
});
const onlyApp = {ui:{visibility:['app']}};
async function panel(key:string,start:boolean) {
  if (key!==panelKey) throw Error('请用 /pod 重新打开命定之诗侧栏。');
  const connection=await link.join(start);
  if (!connection) throw Error('连接已断开，请用 /pod 重新打开命定之诗。');
  return connection.channel;
}
server.registerTool('story_app_call',{
  description:'Internal side-panel event.',_meta:onlyApp,
  inputSchema:{panelKey:z.string(),action:z.string().regex(/^story_app_[a-z0-9_]+$/),params:z.record(z.string(),z.unknown()).optional()},
},async({panelKey:key,action,params})=>{
  const channel=await panel(key,action==='story_app_bootstrap');
  return channel.call<CallToolResult>('panel/action',{action,params},0);
});
server.registerTool('pod_panel_media',{
  description:'Read one part of the bundled map, MV or captions.',_meta:onlyApp,
  inputSchema:{panelKey:z.string(),file:z.enum(['video','lyrics','map']),mapId:z.number().int().min(0).max(ATLAS_IMAGES.length-1).optional(),
    index:z.number().int().min(0).max(4095)},
},async({panelKey:key,file,mapId,index})=>{
  await panel(key,false);
  return {content:[],structuredContent:file==='map' ? await readMapPart(mapId ?? -1,index) : await readWelcomePart(file,index)};
});
server.registerTool('pod_panel_status',{
  description:'Internal view synchronization.',_meta:onlyApp,inputSchema:{panelKey:z.string()},
},async({panelKey:key})=>{
  const channel=await panel(key,false);
  const state=await channel.call<Record<string,unknown>>('panel/status');
  return {content:[],structuredContent:state};
});
let stopping=false;
function stop() {
  if(stopping)return;
  stopping=true;
  link.close();
  void server.close();
}
process.stdin.once('end',stop);
process.once('SIGTERM',stop);
process.once('SIGINT',stop);
await server.connect(new StdioServerTransport());
link.watch();
