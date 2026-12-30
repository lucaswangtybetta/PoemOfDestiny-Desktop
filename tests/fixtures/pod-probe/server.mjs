// Developer-only contract probe. No credentials, stories, hooks or model APIs.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import fs from 'node:fs';

const server = new McpServer({name:'pod-probe',version:'0.1.0'});
const uri = 'ui://pod-probe/check.html';
const mimeType = 'text/html;profile=mcp-app';
const text = fs.readFileSync(new URL('check.html',import.meta.url),'utf8');
const challenge = new URL('challenge.txt',import.meta.url);
let delivered;
server.resource('probe',uri,{mimeType},async()=>({contents:[{uri,mimeType,text}]}));
server.registerTool('open_probe',{
  description:'Open the isolated panel test.',inputSchema:{},
  _meta:{ui:{resourceUri:uri},'com.google.antigravity/ui':{entrypoints:[{type:'aux_pane',title:'命定之诗 · 连接测试'}]}},
},async()=>({content:[{type:'text',text:'本地连接测试'}]}));
server.registerTool('next_probe',{
  description:'Read one fixed local test signal.',inputSchema:{ack:z.string().optional()},
  _meta:{ui:{visibility:['app']}},
},async({ack})=>{
  const id = fs.existsSync(challenge)?fs.readFileSync(challenge,'utf8'):'';
  if(ack && id===ack)delivered=id;
  const pending=/^pod-test-[0-9]+$/.test(id) && delivered!==id;
  return {content:[{type:'text',text:pending?id:''}]};
});
await server.connect(new StdioServerTransport());
