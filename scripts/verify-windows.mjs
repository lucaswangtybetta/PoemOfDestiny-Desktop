// Windows package smoke test. Keep the actual desktop hidden and replace
// only the native file chooser / confirmation in the throwaway profile.
import { _electron } from 'playwright-core';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { seedDemo } from './verify-codex-writer.mjs';
import { TavernStorage } from '../dist/core/storage.js';
import { StoryLogStore,getActiveStoryKey } from '../dist/core/story-log.js';
import {connectCore} from '../dist/pod/client.js';

const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const executablePath=path.resolve(process.env.POD_WINDOWS_APP || path.join(project,'release','PoemOfDestiny-win32-x64','PoemOfDestiny.exe'));
const hasMovie = fs.existsSync(path.join(path.dirname(executablePath),'resources/app/plugin/assets/welcome/astalia.mp4'));
fs.mkdirSync(path.join(project,'data'), {recursive:true});
const temp=fs.mkdtempSync(path.join(project,'data','pod-win-'));
const home=path.join(temp,'独立资料库');
const old=path.join(temp,'旧版测试档','.tavern-data');
seedDemo(old);
const legacy=new TavernStorage(old);
new StoryLogStore(old).appendTurn(getActiveStoryKey(legacy.getConfig()),{userMessage:'出海',narrative:'海边的灯亮了。'});
const source=fs.readFileSync(path.join(old,'config.json'));
const port=String(35500+Math.floor(Math.random()*4800));
const env={...process.env,POD_HOME:home,POD_PORT:port,APPDATA:path.join(temp,'profile'),LOCALAPPDATA:path.join(temp,'local')};
for(const name of Object.keys(env)) if(/^(PATH|ELECTRON_RUN_AS_NODE|NODE_.+|TAVERN_.+|CODEX_.+|POD_AGY_BIN|GEMINI_.+)$/i.test(name))delete env[name];
env.USERPROFILE=env.HOME=env.GEMINI_CLI_HOME=path.join(temp,'user');
fs.mkdirSync(env.USERPROFILE,{recursive:true});
env.Path=env.SystemRoot+';'+env.SystemRoot+'\\System32';
Object.assign(process.env,{POD_HOME:home,POD_PORT:port});
// The launcher test covers the real built-ins. Exercise the provider and
// draft/restart flow here with synthetic content in a separate library.
seedDemo(path.join(home,'Library'));
const store=new TavernStorage(path.join(home,'Library'));
const requests=[];
const api=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'local-fixture'}]}));
  if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks));
  assert.equal(req.headers.authorization,'Bearer fixture');
  assert.equal(body.model,'local-fixture');
  requests.push(JSON.stringify(body.messages));
  const text='海港回信第'+requests.length+'封。';
  if(body.stream){
    res.setHeader('Content-Type','text/event-stream');
    res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content:text}}]})+'\n\n');
    return res.end('data: [DONE]\n\n');
  }
  res.end(JSON.stringify({choices:[{index:0,message:{role:'assistant',content:text}}]}));
}).listen(41000+Math.floor(Math.random()*3500),'127.0.0.1');
await once(api,'listening');
let desktop,page;
const errors=[];
const btn=(where,name)=>where.getByRole('button',{name,exact:true});
async function waitFor(test,message,timeout=21000){
  for(let end=Date.now()+timeout;Date.now()<end;){
    const result=await test();
    if(result)return result;
    await delay(100);
  }
  throw Error(message);
}
const click=async el=>el.evaluate(b=>{if(b.disabled)throw Error('Disabled control '+b.innerText);b.click();});
async function enter(view){
  page=view;
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>errors.push(e.message.slice(0,100)));
  await btn(page,'手机快连').waitFor({state:'attached'});
  assert.equal(page.url(),'http://127.0.0.1:'+port+'/');
  assert.equal((await page.locator('body').innerText()).includes('半步之外的星图'),hasMovie);
}
async function start(){
  desktop=await _electron.launch({executablePath,args:['--start-minimized','--no-proxy-server'],env,timeout:25000});
  await enter(await desktop.firstWindow());
  const data=await desktop.evaluate(({Menu,app,BrowserWindow,dialog},selected)=>{
    const registrations=Menu.getApplicationMenu()?.items.map(i=>i.label) ?? [];
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[selected]});
    dialog.showMessageBox=async()=>({response:0});
    dialog.showErrorBox=(title,message)=>{globalThis.lastTestError=[title,message];};
    // A real switch would raise the replacement window. Keep this test in the background.
    BrowserWindow.prototype.show=function(){this.minimize();};
    return [app.isPackaged,app.getPath('userData'),registrations,BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()];
  },old);
  assert.equal(data[0],true);
  assert.equal(data[1],path.join(home,'Desktop'));
  assert.deepEqual(data[2],[]);
  assert(data[3].contextIsolation && !data[3].nodeIntegration && data[3].sandbox);
  assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
  assert.equal(await page.evaluate(()=>typeof window.podDesktop?.run),'function');
  assert.equal(await page.evaluate(async()=>window.podDesktop.run('arbitrary-file').then(()=>true,()=>false)),false);
}
async function resume(){
  await click(btn(page.getByRole('navigation',{name:'游戏菜单'}),'继续游戏'));
  await click(page.getByRole('group',{name:'存档列表'}).getByRole('button',{name:/当前$/}));
  await page.locator('#send_textarea:enabled').waitFor({state:'attached'});
}
async function issue(n){
  const input='询问第'+n+'封信。';
  await page.locator('#send_textarea:enabled').fill(input);
  await click(page.locator('#send_but:enabled'));
  await waitFor(async()=> (await page.locator('#chat').innerText()).includes('海港回信第'+n+'封。'),'No saved response');
  assert.equal(requests.length,n);
  assert(requests[n-1].includes(input));
  await page.locator('#send_but:enabled').waitFor({state:'attached'});
}
async function setting(label){
  await click(btn(page.getByRole('navigation',{name:'主导航'}),'设置'));
  await click(btn(page.getByRole('group',{name:'设置菜单'}),label));
}
async function change(action){
  await setting('桌面管理');
  const section=page.locator('section[aria-label="桌面管理"]');
  const library=section.getByLabel('当前资料库');
  await library.waitFor({state:'attached'});
  if(action==='import') {
    await click(btn(section,'放大'));
    await section.getByText('120%',{exact:true}).waitFor({state:'attached'});
    await click(btn(section,'恢复缩放'));
    await section.getByText('100%',{exact:true}).waitFor({state:'attached'});
  }
  const opened=desktop.waitForEvent('window',{timeout:23000});
  if(action==='import')await click(btn(section,'导入旧版副本'));
  else await library.selectOption('Library');
  await enter(await opened);
  assert.equal(await desktop.evaluate(()=>globalThis.lastTestError),undefined);
}
async function quit(titleBar=false){
  if(!desktop)return;
  const child=desktop.process();
  const closed=desktop.waitForEvent('close',{timeout:9000}).catch(()=>null);
  if(titleBar) await desktop.evaluate(({BrowserWindow,dialog})=>{
    dialog.showMessageBox=async()=>({response:1});
    BrowserWindow.getAllWindows()[0].close();
  }).catch(()=>{});
  else await page.evaluate(()=>{void window.podDesktop.run('exit');}).catch(()=>{});
  await closed;
  if(titleBar)await waitFor(()=>child.exitCode!==null,'X should quit Electron without a menu',4000);
  await desktop.close().catch(()=>{});
  desktop=undefined;
  await waitFor(async()=>{const c=await connectCore('inspect');c?.channel.close();return !c;},'Managed desktop did not exit',8000);
}
try{
  console.log('Isolated Windows package:',path.basename(temp),port);
  await start();
  console.log('PASS installed resources, hidden native menu, restricted desktop actions and sandbox with only Windows system folders on PATH');
  const media=await page.evaluate(async()=>{
    const res=await fetch('/api/welcome/astalia.mp4',{headers:{Range:'bytes=0-99'}});
    const captions=await fetch('/api/welcome/astalia.vtt');
    return [res.status,(await res.arrayBuffer()).byteLength,(await captions.text()).includes('WEBVTT')];
  });
  assert.deepEqual(media,hasMovie ? [206,100,true] : [404,0,false]);
  await click(btn(page,'开始新游戏'));
  await click(btn(page,'直接开始'));
  await page.locator('#send_textarea:enabled').waitFor({state:'attached'});
  await page.locator('#send_textarea').fill('第一次发信');
  await click(page.locator('#send_but:enabled'));
  const form=page.locator('.main-scroll .api-settings');
  await click(btn(form,'正文写手'));
  await form.getByLabel('API 地址').fill('http://127.0.0.1:'+api.address().port+'/v1');
  await form.getByLabel('API 密钥').fill('fixture');
  await click(btn(form,'读取模型'));
  await form.getByLabel('选择可用模型').selectOption('local-fixture');
  await click(btn(form,'保存并启用 API'));
  await form.getByText(/已启用 · local-fixture/).waitFor({state:'attached'});
  await click(page.locator('.reader-nav > button').first());
  assert.equal(await page.locator('#send_textarea').inputValue(),'第一次发信');
  await issue(1);
  await page.locator('#send_textarea').fill('重连后保留的草稿');
  await page.reload();
  await resume();
  assert.equal(await page.locator('#send_textarea').inputValue(),'重连后保留的草稿');
  console.log('PASS optional media availability, new game, first API send and draft on reload');
  await quit(true);
  console.log('PASS title bar X exits the desktop directly');
  await start();
  await resume();
  assert((await page.locator('#chat').innerText()).includes('海港回信第1封。'));
  await setting('关于');
  const about=page.locator('section[aria-label="关于命定之诗"]');
  assert((await about.innerText()).includes('POEM OF DESTINY'));
  assert((await about.innerText()).includes('使用说明'));
  assert((await about.innerText()).includes('开源与许可'));
  assert.equal(await about.locator('pre').count(),7);
  await click(about.locator('summary').filter({hasText:'开源字体'}));
  await click(about.locator('summary').filter({hasText:'Noto Serif SC'}));
  await about.locator('pre:visible').first().waitFor({state:'attached'});
  await setting('插件管理');
  const plugins=page.locator('.pod-management');
  await plugins.getByText('Codex',{exact:true}).first().waitFor({state:'attached'});
  await plugins.getByText('Antigravity',{exact:true}).first().waitFor({state:'attached'});
  const codex=plugins.locator('section[aria-label="Codex 插件"]');
  await desktop.evaluate(({dialog})=>{
    dialog.showMessageBox=async(_,opts)=>{globalThis.lastPluginConfirmation=opts.message;return {response:1};};
  });
  await click(btn(codex,'安装插件'));
  await plugins.getByText('操作已取消。').waitFor({state:'attached'});
  assert.match(await desktop.evaluate(()=>globalThis.lastPluginConfirmation),/Codex/);
  assert(!fs.existsSync(path.join(home,'Connections','Codex','pod-shortcut-backup.json')));
  await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0});});
  console.log('PASS desktop receives plugin confirmation, cancel leaves profile unchanged');
  await click(page.locator('.reader-nav > button').first());
  console.log('PASS settings: offline guide, seven licenses and both plugin controls');
  await issue(2);
  assert(requests[1].includes('海港回信第1封。'));
  const originalStory=getActiveStoryKey(store.getConfig());
  assert.equal(new StoryLogStore(store.rootDir).readTurns(originalStory).length,2);
  console.log('PASS restart from saved API and continuation with history');
  await change('import');
  await resume();
  assert((await page.locator('#chat').innerText()).includes('海边的灯亮了。'));
  assert(source.equals(fs.readFileSync(path.join(old,'config.json'))));
  assert(JSON.parse(fs.readFileSync(path.join(home,'active-library.json'),'utf8')).library.startsWith('Libraries/copy-'));
  await change('reset');
  await resume();
  assert((await page.locator('#chat').innerText()).includes('海港回信第2封。'));
  assert.equal(requests.length,2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'active-library.json'),'utf8')).library,'Library');
  assert.deepEqual(errors,[]);
  console.log('PASS desktop import copy, switch back, original intact');
} catch(error) {
  console.error('Diagnostic',await page?.locator('body').innerText({timeout:1200}).then(s=>s.slice(-320)).catch(()=>''),errors);
  console.error('Native message',await desktop?.evaluate(()=>globalThis.lastTestError).catch(()=>null));
  throw error;
} finally{
  await quit().catch(()=>desktop?.close());
  api.closeAllConnections();api.close();
}
