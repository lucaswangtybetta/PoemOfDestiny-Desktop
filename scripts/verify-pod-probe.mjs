// Model-free developer test for an optional future Antigravity entry point.
// Its only conversation host is an in-memory mock. No profile installation.
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=fs.mkdtempSync(path.join(root,'data','pod-probe-'));
const folder=path.join(temp,'pod-probe');
fs.mkdirSync(folder);
const file=name=>path.join(folder,name);
fs.copyFileSync(path.join(root,'plugin','assets','pod','pod.svg'),file('logo.svg'));
const source=name=>path.join(root,'tests','fixtures','pod-probe',name);
const cli=process.env.AGY_CLI||path.join(os.homedir(),'.gemini','bin','agy.exe');
const env={...process.env,USERPROFILE:temp,HOME:temp,GEMINI_CLI_HOME:temp,APPDATA:path.join(temp,'settings'),LOCALAPPDATA:path.join(temp,'local')};
fs.writeFileSync(file('plugin.json'),JSON.stringify({name:'pod-connection-probe',logo:'logo.svg',version:'0.1.0',displayName:'命定之诗连接测试',
  description:'Developer-only local protocol and connection availability check. No account, game data, or story generation.'}));
fs.writeFileSync(file('mcp_config.json'),JSON.stringify({mcpServers:{probe:{command:'node',args:['$'+'{PLUGIN_ROOT}/server.mjs']}}}));
fs.copyFileSync(source('server.mjs'),file('server.mjs'));
const panel=(await build({entryPoints:[source('panel.mjs')],format:'esm',platform:'browser',bundle:true,write:false,minify:true})).outputFiles[0].text;
fs.writeFileSync(file('check.html'),'<html lang="zh"><meta charset="utf-8"><title>连接测试</title><body><output></output><script type=module>'+
  panel.replace(/<\/script/gi,'<\\/script')+'</script></body></html>');
execFileSync(cli,['plugin','validate',folder,'--strict'],{env,windowsHide:true,cwd:temp,stdio:'inherit'});
console.log('PASS isolated plugin manifest, no installation');
const client=new Client({name:'pod-background-harness',version:'0.1.0'});
const browser=await chromium.launch({executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const page=await browser.newPage();
await page.route('http://pod-test.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
await page.goto('http://pod-test.invalid/');
page.on('crash',()=>console.error('Browser page crashed'));
browser.on('disconnected',()=>console.log('Browser disconnected'));
const messages=[];
const errors=[];
let ticks=0;
try{
  await client.connect(new StdioClientTransport({command:process.execPath,args:[file('server.mjs')],cwd:folder}));
  const {tools}=await client.listTools();
  const detail=tools.find(t=>t.name==='open_probe');
  assert.equal(detail._meta['com.google.antigravity/ui'].entrypoints[0].type,'aux_pane');
  const {contents}=await client.readResource({uri:detail._meta.ui.resourceUri});
  assert.equal(contents[0].mimeType,'text/html;profile=mcp-app');
  assert(Buffer.byteLength(contents[0].text)<10*1024*1024);
  page.on('pageerror',err=>{errors.push(err.message);console.error(err.message.slice(0,130));});
  await page.exposeFunction('relay',async payload=>{
    if(payload.method==='ui/message'){
      const value=payload.params.content[0].text;
      assert.match(value,/^pod-test-[0-9]+$/);
      messages.push(value);
      return {isError:false};
    }
    if(payload.method==='tools/call'){
      assert.equal(payload.params.name,'next_probe');
      ticks++;
      return await client.callTool(payload.params);
    }
  });
  async function mount(message){
    await page.evaluate(({html,message})=>{
      document.body.innerHTML='<iframe sandbox="allow-scripts"></iframe>';
      const frame=document.querySelector('iframe');
      window.onmessage=async event=>{
        const packet=event.data;
        if(event.source!==frame.contentWindow || packet?.jsonrpc!=='2.0' || packet.id===undefined)return;
        const result=packet.method==='ui/initialize'?{
          protocolVersion:packet.params.protocolVersion,hostInfo:{name:'pod-background-harness',version:'0.1.0'},
          hostCapabilities:message?{serverTools:{},message:{text:{}}}:{serverTools:{}},hostContext:{theme:'dark'},
        }:await window.relay(packet);
        frame.contentWindow?.postMessage({jsonrpc:'2.0',id:packet.id,result},'*');
      };
      frame.srcdoc=html;
    },{html:contents[0].text,message});
    await page.frameLocator('iframe').getByText(message?'等待本地测试':'当前窗口没有会话，无法发送').waitFor({timeout:8000});
  }
  await mount(false);
  assert.equal(ticks,0);
  await mount(true);
  console.log('PASS full page without a conversation stays offline, conversation view connected');
  await page.locator('iframe').evaluate(frame=>{frame.style.display='none';});
  const start=Date.now();
  const long=process.argv.includes('--ten-minutes');
  await delay(long?601000:1200);
  const ping=async index=>{
    fs.writeFileSync(file('challenge.txt'),'pod-test-'+index);
    for(let n=0;n<150&&messages.length<index;n++)await delay(100);
    assert.equal(messages[index-1],'pod-test-'+index);
    await delay(1300);
    assert.equal(messages.length,index);
  };
  await ping(1);
  console.log('PASS hidden browser frame after',Math.round((Date.now()-start)/1000),'seconds, delivered once to simulated host');
  await page.locator('iframe').evaluate(frame=>frame.remove());
  fs.writeFileSync(file('challenge.txt'),'pod-test-2');
  await delay(1600);
  assert.equal(messages.length,1);
  await mount(true);
  await delay(1200);
  assert.deepEqual(messages,['pod-test-1','pod-test-2']);
  assert.deepEqual(errors,[]);
  console.log('PASS unloaded view did not send, reconnected view consumed pending local signal once');
}finally{await browser.close();await client.close();}
