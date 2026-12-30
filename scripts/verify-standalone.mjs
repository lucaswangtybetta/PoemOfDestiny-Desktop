// Run only against throwaway branches. Never call a real provider or the installed plugin.
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {chromium} from 'playwright-core';
import jsQR from 'jsqr';
import {TavernStorage} from '../dist/core/storage.js';
import {StoryLogStore,getActiveStoryKey} from '../dist/core/story-log.js';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {openWriterMenu,seedDemo} from './verify-codex-writer.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'data','shared-preview');
fs.mkdirSync(out,{recursive:true});
const home=fs.mkdtempSync(path.join(os.tmpdir(),'pod-share-'));
const worker=fs.mkdtempSync(path.join(home,'codex-verify-'));
const library=path.join(home,'Library');
// Packaged builds now start with the real card. Keep this protocol test on
// its own synthetic story and let the launcher test check the fresh defaults.
seedDemo(library);
const mock=path.join(root,'tests','fixtures','codex-writer.mjs');
const apps=process.env.POD_TEST_PACKAGE ? path.resolve(process.env.POD_TEST_PACKAGE) : root;
const node=apps===root?process.execPath:path.join(apps,'runtime','node.exe');
const runtime=await import('node:url').then(({pathToFileURL})=>import(pathToFileURL(path.join(apps,'dist','pod','client.js')).href));
const probe=net.createServer().listen(28000+Math.floor(Math.random()*6500),'127.0.0.1');
await once(probe,'listening');
const port=probe.address().port;
await new Promise(ok=>probe.close(ok));
Object.assign(process.env,{POD_HOME:home,POD_PORT:String(port),TAVERN_CODEX_BIN:mock,TAVERN_DATA_DIR:worker,
  CODEX_HOME:path.join(home,'isolated-codex')});
fs.mkdirSync(process.env.CODEX_HOME);
const executablePath = [process.env.TAVERN_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
const calls=[];
function response(n) {
  return '<recorder_output><recorder_body><tp>清晨@石桥@晴</tp><gametxt>星港的第'+n+'盏灯亮了。</gametxt></recorder_body>\n'+
    '<UpdateVariable><JSONPatch>'+JSON.stringify([{op:'add',path:'/writer_fixture',value:n}])+'</JSONPatch></UpdateVariable>\n'+
    '<summary>引航人点亮第'+n+'盏灯。</summary></recorder_output>';
}
const api=http.createServer(async(req,res)=>{
  console.log('fixture',req.method,req.url);
  res.setHeader('Content-Type','application/json');
  const parts=[];for await (const part of req) parts.push(part);
  if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'fixture-api'}]}));
  if(req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
  const payload=JSON.parse(Buffer.concat(parts).toString());
  assert.equal(payload.model,'fixture-api');
  calls.push({payload,auth:req.headers.authorization});
  const text=response(calls.length===1?1:6);
  if(payload.stream){
    res.setHeader('Content-Type','text/event-stream');
    res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content:text}}]})+'\n\n');
    return res.end('data: [DONE]\n\n');
  }
  res.end(JSON.stringify({choices:[{index:0,message:{role:'assistant',content:text}}]}));
});
// Windows can hand out a fetch-blocked port (e.g. 3659) for listen(0).
// Keep the local fixture away from reserved services and the game's ports.
for (let attempt=0;;attempt++) {
  api.listen(23500+Math.floor(Math.random()*2500),'127.0.0.1');
  try {await once(api,'listening');break;}
  catch(error) {if(error.code!=='EADDRINUSE'||attempt>=5)throw error;}
}
async function until(fn,description,timeout=14000) {
  for(const end=Date.now()+timeout;Date.now()<end;){
    const result=await fn(); if(result)return result;
    await delay(80);
  }
  throw Error(description);
}
const btn=(page,name)=>page.getByRole('button',{name,exact:true});
const errors=[];
const watch=page=>{page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message.slice(0,155)));return page;};
const status=()=>app.channel.call('status');
const runs=()=>fs.existsSync(path.join(worker,'runs.jsonl'))?fs.readFileSync(path.join(worker,'runs.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s)):[];
const text=n=>'检查第'+n+'盏灯。';
const submit=async(page,n)=>{
  await page.locator('#send_textarea:enabled').fill(text(n));
  await page.locator('#send_but:enabled').click();
};
const menu=async(page,phone=false)=>{
  if(phone)await btn(page,'更多工具').click();
  await btn(page.locator('#send_form'),'API设置').click();
  const selector=page.locator('.reader-menu-api:popover-open');
  await selector.waitFor();
  return selector;
};
const shut=async(page,phone=false)=>{
  await page.keyboard.press('Escape');
  if(phone)await page.keyboard.press('Escape');
};
async function launchPlugin(){
  const active=new Client({name:'pod-integration',version:'1.0'});
  await active.connect(new StdioClientTransport({command:node,args:[path.join(apps,'dist','pod','codex-plugin.js')],
    env:{...process.env},stderr:'inherit'}));
  assert.deepEqual((await active.listTools()).tools.map(t=>t.name).sort(),['story_open_reader','story_reader_status']);
  return active;
}
async function open(client){
  const reply=await client.callTool({name:'story_open_reader',arguments:{open:false}});
  assert(!reply.isError,reply.content[0].text);
  assert.equal(reply.structuredContent.placement,'right');
  return reply.structuredContent.url;
}
let app,other,browser,desk,side,phone,plugin;
try {
  [app,other]=await Promise.all([runtime.ensureCore('desktop',node),runtime.ensureCore('desktop',node)]);
  assert.equal(app.state.pid,other.state.pid);
  other.channel.close();
  assert(!(await status()).codex);
  assert(app.state.url.endsWith(':'+port+'/'));
  console.log('PASS shared core election on isolated port',port);
  const store=new TavernStorage(library);
  const log=new StoryLogStore(library);
  const key=getActiveStoryKey(store.getConfig());
  const turns=()=>log.readTurns(key);
  const verify=async(n,views)=>{
    await until(()=>turns().length>=n,'Missing turn '+n);
    assert.equal(turns().length,n);
    const turn=turns().at(-1);
    assert.equal(turn.userMessage,text(n));
    assert(turn.narrative.includes('引航人点亮第'+n+'盏灯。'));
    assert(!/Hidden draft|Never save commentary|Hidden reasoning|Wrong item/.test(turn.narrative));
    assert.equal(store.getSession('default').statData?.writer_fixture,n);
    for(const view of views) {
      await view.locator('#chat').getByText('星港的第'+n+'盏灯亮了。',{exact:false}).last().waitFor();
      await view.locator('#send_but:enabled').waitFor();
    }
  };
  assert.equal(store.getConfig().activeCardId,'lighthouse');
  browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server']});
  desk=watch(await browser.newPage({viewport:{width:1240,height:820}}));
  await desk.goto(app.state.url);
  await resumeCurrentSave(desk);
  await submit(desk,1);
  await desk.locator('.main-scroll .api-settings').waitFor();
  const panel=desk.locator('.main-scroll .api-settings');
  await btn(panel,'正文写手').click();
  assert.equal(await panel.getByLabel('正文写手',{exact:true}).inputValue(),'openai');
  const provider=panel.getByLabel('正文写手',{exact:true});
  for(const name of ['codex','antigravity']){
    await provider.selectOption(name);
    await btn(panel,'安装插件').waitFor();
    await btn(panel,'连接').waitFor();
    assert.equal(await panel.locator('.pod-connect-steps li').count(),3);
  }
  await provider.selectOption('openai');
  await panel.getByLabel('API 地址').fill('http://127.0.0.1:'+api.address().port+'/v1');
  await panel.getByLabel('API 密钥').fill('only-a-test-key');
  console.log('testing local fixture port',api.address().port);
  await btn(panel,'读取模型').click();
  await panel.getByLabel('选择可用模型').selectOption('fixture-api');
  await btn(panel,'保存并启用 API').click();
  await panel.getByText(/已启用 · fixture-api/).waitFor();
  await desk.locator('.reader-nav > button').first().click();
  assert.equal(await desk.locator('#send_textarea').inputValue(),text(1));
  await submit(desk,1);
  await verify(1,[desk]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].auth,'Bearer only-a-test-key');
  console.log('PASS standalone first run, saved API, draft, summary and variable');
  plugin=await launchPlugin();
  assert.equal(await open(plugin),app.state.url);
  await until(async()=>(await status()).codex,'connector missing');
  assert.equal((await status()).externalWriters,true);
  side=watch(await browser.newPage({viewport:{width:500,height:820}}));
  await side.goto(app.state.url);
  await resumeCurrentSave(side);
  await verify(1,[side]);
  const picker=await menu(desk);
  await picker.getByLabel('当前写手').selectOption('codex');
  await until(async()=>await picker.getByLabel('当前写手').inputValue()==='codex','Codex not selected');
  await shut(desk);
  const config=await openWriterMenu(side);
  await config.getByLabel('写手模型',{exact:true}).selectOption('alternate');
  await config.getByLabel('思考强度',{exact:true}).selectOption('high');
  await until(()=>store.getConfig().codexWriterEffort==='high','model not saved');
  await shut(side);
  const codex=async(page,n)=>{
    const index=runs().length;
    await submit(page,n);
    const run=await until(()=>runs()[index],'No request '+n);
    assert.equal(run.model,'alternate');
    assert.equal(run.effort,'high');
    assert(run.mvu);
    fs.writeFileSync(path.join(worker,run.turnId+'.reply'),response(n));
    await verify(n,[desk,side,...phone?[phone]:[]]);
    return run;
  };
  const a=await codex(side,2);
  // A hidden panel is not needed once the platform plugin has attached.
  await desk.bringToFront();
  const b=await codex(desk,3);
  assert.equal(a.threadId,b.threadId);
  assert(b.delta && b.round===2);
  console.log('PASS Codex side panel and desktop share the same writer, selected model and effort');
  await desk.reload();
  await btn(desk,'手机快连').click();
  await btn(desk,'开启手机访问').click();
  const qr=desk.getByAltText('手机登录二维码');
  const pixels=await qr.evaluate(async img=>{
    await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=600;
    const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,600,600);ctx.drawImage(img,20,20,560,560);
    return [...ctx.getImageData(0,0,600,600).data];
  });
  const pair=jsQR(Uint8ClampedArray.from(pixels),600,600)?.data;
  assert(pair && new URL(pair).port===String(port+1));
  phone=watch(await browser.newPage({viewport:{width:390,height:760},isMobile:true,hasTouch:true}));
  await phone.goto(pair);
  await resumeCurrentSave(phone);
  await desk.reload();
  await resumeCurrentSave(desk);
  await verify(3,[phone,desk]);
  const remote=await menu(phone,true);
  assert.equal(await remote.getByLabel('当前写手').inputValue(),'codex');
  assert.equal(await remote.locator('input[type=password]').count(),0);
  await remote.getByLabel('写手模式').selectOption('fresh');
  await until(()=>store.getConfig().statelessPerTurn,'fresh not set');
  await phone.screenshot({path:path.join(out,'phone-switch.png')});
  await shut(phone,true);
  const c=await codex(phone,4);
  const d=await codex(desk,5);
  assert.equal(new Set([a.threadId,c.threadId,d.threadId]).size,3);
  assert(c.round===1 && d.round===1);
  console.log('PASS phone QR, fresh sessions and three simultaneous screens');
  const phoneMenu=await menu(phone,true);
  await phoneMenu.getByLabel('当前写手').selectOption('openai');
  await until(async()=>await phoneMenu.getByLabel('当前写手').inputValue()==='openai','API not selected');
  await shut(phone,true);
  await submit(phone,6);
  await verify(6,[desk,side,phone]);
  assert.equal(calls.length,2);
  assert.equal(calls[1].auth,'Bearer only-a-test-key');
  assert(JSON.stringify(calls[1].payload).includes('星港的第5盏灯亮了'));
  assert.equal(runs().length,4);
  const choose=await menu(side);
  await choose.getByLabel('当前写手').selectOption('codex');
  await until(async()=>await choose.getByLabel('当前写手').inputValue()==='codex','Codex not re-selected');
  await shut(side);
  await submit(side,7);
  const canceled=await until(()=>runs()[4],'missing request for cancellation');
  await side.locator('#chat').getByText('停止生成',{exact:true}).click();
  await until(()=>!store.getSession('default').readerWriterId,'cancel failed');
  fs.writeFileSync(path.join(worker,canceled.turnId+'.reply'),response(7));
  await delay(230);
  assert.equal(turns().length,6);
  assert.equal(await side.locator('#send_textarea').inputValue(),text(7));
  await submit(desk,7);
  await until(()=>runs()[5],'missing disconnect request');
  await plugin.close();plugin=null;
  await until(async()=>!(await status()).codex,'plugin still connected');
  await desk.locator('#chat').getByText('恢复输入',{exact:true}).click();
  await until(async()=>await desk.locator('#send_textarea:enabled').inputValue()===text(7),'draft recovery after disconnect');
  assert.equal(turns().length,6);
  assert.equal(calls.length,2);
  await desk.locator('#send_but').click();
  await desk.locator('.main-scroll .api-settings').waitFor();
  assert.equal(calls.length,2);
  plugin=await launchPlugin();
  await until(async()=>(await status()).codex,'passive reconnect failed');
  await desk.locator('.reader-nav > button').first().click();
  await codex(desk,7);
  assert.equal(turns().length,7);
  assert.equal(calls.length,2);
  assert.equal(new Set(turns().map(t=>t.turnId)).size,7);
  console.log('PASS cancellation, late result, disconnect, draft recovery and exactly-once retry');
  assert.deepEqual(errors,[]);
  await browser.close();browser=undefined;
  await plugin.close();plugin=null;
  await app.channel.call('shutdown');
  await until(()=>!app.channel.open,'core did not stop');
  plugin=await launchPlugin();
  assert.equal(await open(plugin),'http://127.0.0.1:'+port+'/');
  app=await runtime.ensureCore('desktop',node);
  assert((await status()).codex);
  assert.equal(turns().length,7);
  console.log('PASS cold start by plugin, restart with persisted library');
} catch(e) {
  for (const [name,page] of Object.entries({desk,side,phone})) if(page&&!page.isClosed()){
    await page.screenshot({path:path.join(out,name+'-diagnostic.png')}).catch(()=>{});
    console.error(name, (await page.locator('body').innerText({timeout:1000}).catch(()=>'')).slice(-290));
  }
  console.error('Synthetic fixture:',home,errors.slice(-2));
  throw e;
} finally {
  await browser?.close();
  await plugin?.close();
  other?.channel.close();
  if(app?.channel.open) await app.channel.call('shutdown').catch(()=>{});
  app?.channel.close(); api.closeAllConnections();api.close();
}
