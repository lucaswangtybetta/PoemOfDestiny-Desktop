// Real plugin installers, temporary profiles, no use of signed-in accounts.
// Exercise linking through the web controls with a controlled native confirmation.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';
import {seedDemo} from './verify-codex-writer.mjs';
const root=path.resolve(process.env.POD_TEST_PACKAGE||'.');
const runtime=process.env.POD_TEST_PACKAGE?path.join(root,'runtime','node.exe'):process.execPath;
const fromApp=file=>import(pathToFileURL(path.join(root,file)).href);
const {ensureCore}=await fromApp('dist/pod/client.js');
const {default:{authorize}}=await fromApp('desktop/plugin-request.cjs');
const {default:codex}=await fromApp('desktop/codex.cjs');
const {default:agy}=await fromApp('desktop/antigravity.cjs');
const cli={codex:codex.findCli(),antigravity:agy.findCli()};
const temp=fs.mkdtempSync(path.resolve('data/pod-connect-'));
const profile=path.join(temp,'profile'),cfg=path.join(temp,'codex'),home=path.join(temp,'游戏');
const port=36550+Math.floor(Math.random()*1500);
const worker=fs.mkdtempSync(path.join(temp,'codex-verify-'));
fs.mkdirSync(cfg);fs.mkdirSync(profile);
const browserEnv={...process.env};
const env={...process.env,USERPROFILE:profile,HOME:profile,CODEX_HOME:cfg,GEMINI_CLI_HOME:profile,
 APPDATA:path.join(profile,'settings'),LOCALAPPDATA:path.join(profile,'local'),POD_HOME:home,POD_PORT:String(port)};
const opts=platform=>({root,home,runtime,port,profile,env,cli:cli[platform]});
const stub=path.join(temp,'test-writer.exe');
execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),[
 '/nologo','/codepage:65001','/r:System.Web.Extensions.dll','/out:'+stub,path.resolve('tests/fixtures/pod-probe/Writer.cs')],{windowsHide:true});
const mock=path.join(temp,'mock-writer.mjs');
// The managed bridge sets TAVERN_DATA_DIR to the game library for its own process.
// Explicitly keep the fixture's synthetic writer output in its separate test directory.
fs.writeFileSync(mock,'process.env.TAVERN_DATA_DIR='+JSON.stringify(worker)+';await import('+
 JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/codex-writer.mjs')).href)+');');
Object.assign(process.env,env,{POD_AGY_BIN:stub,TAVERN_CODEX_BIN:mock});
seedDemo(path.join(home,'Library'));
const out=path.resolve('artifacts/verification/pod-preview-14');
fs.mkdirSync(out,{recursive:true});
const capture=async name=>page.screenshot({path:path.join(out,name+'.png')});
let approve=false;
const events=[];
const handle=async(method,input)=>{
 assert.equal(method,'desktop/plugin');
 assert(Object.hasOwn(cli,input.platform));
 const confirm=async(_title,_description,label)=>{events.push([input.platform,input.operation,approve,label]);return approve;};
 return authorize(input,{...opts(input.platform),confirm});
};
const link=await ensureCore('desktop',runtime,handle);
const status=()=>link.channel.call('status');
const browser=await chromium.launch({headless:true,env:browserEnv,executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const page=await browser.newPage({viewport:{width:1240,height:820}});
page.setDefaultTimeout(22000);
const errors=[];
page.on('pageerror',e=>errors.push(e.message.slice(0,125)));
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const header=page.getByRole('navigation',{name:'主导航'});
const wait=async(check,message)=>{
 for(const end=Date.now()+22000;Date.now()<end;){
  if(await check())return;
  await page.waitForTimeout(120);
 }
 throw Error(message);
};
async function setting(name){
 await btn(header,'设置').click();
 await btn(page.getByRole('group',{name:'设置菜单'}),name).click();
}
async function guide(where,name){
 const panel=where.getByRole('region',{name:name+' 连接指引'});
 await panel.waitFor();
 for(const label of ['安装插件','连接'])assert(await btn(panel,label).isEnabled());
 assert.equal(await panel.locator('li').count(),3);
 return panel;
}
async function controls(where,id) {
 for(const label of ['写手模式','写手模型','思考强度','写手复用轮数','写手上下文上限'])
  await where.getByLabel(label,{exact:true}).waitFor();
 await where.getByLabel('写手模型',{exact:true}).locator('option[value="'+id+'"]').waitFor({state:'attached'});
 assert.equal(await where.getByLabel('写手上下文上限',{exact:true}).inputValue(),'200000');
 assert(!(await where.innerText()).includes('点击下一步启用'));
}
try{
 assert.equal(await codex.integration(opts('codex')).current(),null);
 assert.equal(await agy.integration(opts('antigravity')).current(),null);
 await page.goto(link.state.url);
 const game=page.getByRole('navigation',{name:'游戏菜单'});
 await btn(game,'快速设置').click();
 const wizard=page.getByRole('dialog',{name:'快速设置',exact:true});
 const select=wizard.getByLabel('正文写手',{exact:true});
 await select.selectOption('antigravity');
 await guide(wizard,'Antigravity');
 await select.selectOption('codex');
 const first=await guide(wizard,'Codex');
 await first.getByText(/尚未安装命定之诗插件/).waitFor();
 await capture('quick-disconnected');
 await btn(first,'安装插件').click();
 await first.getByText(/已取消/).waitFor();
 assert.equal((await status()).codex,false);
 assert.equal(await codex.integration(opts('codex')).current(),null);
 approve=true;
 await btn(first,'安装插件').click();
 await controls(wizard,'alternate');
 assert.equal((await status()).codex,true);
 const current=await codex.integration(opts('codex')).current();
 assert(current?.enabled);
 await capture('quick-connected');
 assert.equal(events.length,2);
 console.log('PASS quick setup: cancel, install Codex, connected on step 1 and settings visible');
 await btn(wizard,'退出设置').click();
 await btn(game,'设置').click();
 await btn(page.getByRole('navigation',{name:'设置菜单'}),'API设置').click();
 const api=page.locator('.main-scroll .api-settings');
 const pick=api.getByLabel('当前写手',{exact:true});
 await pick.selectOption('antigravity');
 const offline=await guide(api,'Antigravity');
 await offline.getByText(/尚未安装命定之诗插件/).waitFor();
 await capture('api-disconnected');
 // Already installed but not connected. A direct connect must not reinstall.
 const installed=await agy.integration(opts('antigravity')).install();
 assert(installed.path.startsWith(profile+path.sep));
 await pick.selectOption('codex');
 await pick.selectOption('antigravity');
 await offline.getByText(/插件已安装，点连接即可使用/).waitFor();
 await btn(offline,'连接').click();
 await controls(api,'test-a');
 assert.equal((await status()).antigravity,true);
 assert.equal((await status()).externalWriters,false);
 assert.equal(events.at(-1)[3],'连接');
 console.log('PASS API settings: previously installed Antigravity connects from the current screen');
 await setting('插件管理');
 const mgmt=page.getByRole('region',{name:'插件管理'});
 const area=name=>mgmt.getByRole('region',{name:name+' 插件'});
 for(const name of ['Codex','Antigravity']){
  await area(name).getByText('已连接',{exact:true}).waitFor();
  await btn(area(name),'更新插件').waitFor();
 }
 await capture('plugins');
 // Both sessions were activated inside the desktop. No external /pod window
 // or account is open in this test. Each mock accepts only its own protocol.
 await btn(header,'正文').click();
 await page.locator('#send_textarea:enabled').fill('第一次敲响潮汐钟。');
 await page.locator('#send_but:enabled').click();
 await wait(async()=>(await page.locator('#chat').innerText()).includes('山谷回应第1声。'),'No AGY response');
 await setting('插件管理');
 await btn(area('Codex'),'启用并设置').click();
 await controls(api,'alternate');
 assert.equal(await pick.inputValue(),'codex');
 await btn(header,'正文').click();
 await page.locator('#send_textarea:enabled').fill('去看桥头的灯。');
 await page.locator('#send_but:enabled').click();
 const runs=path.join(worker,'runs.jsonl');
 await wait(()=>fs.existsSync(runs)&&fs.readFileSync(runs,'utf8').includes('turnId'),'No Codex request');
 const log=JSON.parse(fs.readFileSync(runs,'utf8').trim());
 assert(log.action);
 fs.writeFileSync(path.join(worker,log.turnId+'.reply'),'<gametxt>港口亮起一盏灯。</gametxt>');
 await wait(async()=>(await page.locator('#chat').innerText()).includes('港口亮起一盏灯。'),'No Codex reply');
 assert.equal(fs.readFileSync(path.join(temp,'runs.jsonl'),'utf8').trim().split('\n').length,1);
 console.log('PASS connected on demand, both writers complete a turn via local test peers, no open platform window');
 await setting('插件管理');
 await btn(area('Antigravity'),'卸载插件').click();
 await wait(async()=>!(await status()).antigravity,'AGY did not go offline');
 await btn(area('Antigravity'),'安装插件').waitFor();
 assert.equal(await agy.integration(opts('antigravity')).current(),null);
 assert.equal((await status()).codex,true);
 await btn(area('Codex'),'卸载插件').click();
 await wait(async()=>!(await status()).codex,'Codex did not go offline');
 await btn(area('Codex'),'安装插件').waitFor();
 assert.equal(await codex.integration(opts('codex')).current(),null);
 console.log('PASS real isolated uninstall of both plugins and independent connection state');
 await setting('关于');
 const about=page.getByRole('region',{name:'关于命定之诗'});
 await about.getByText('开源与许可',{exact:true}).waitFor();
 assert.equal(await about.locator('pre').count(),6);
 const credits=about.getByRole('region',{name:'致谢'});
 assert.equal(await credits.getByText('感谢 Tavern-In-AGY 的开发者与贡献者。',{exact:true}).count(),1);
 assert.doesNotMatch(await credits.innerText(),/分支|Tavern-In-Codex/i);
 assert.deepEqual(await credits.locator('h4').allTextContents(),['命定开发组','Tavern-In-AGY ↗','社区项目与开放标准','运行环境与界面']);
 assert.deepEqual(await credits.locator('.pod-credits-team li').allTextContents(),[
  'Rhys_z_瑞','Yoyo514','快乐柠萌茶','Hilo(404/403)','十七','三饺初华','镜梦幻','lili','北游',
  '仰望星空','K1nn','白鸟弥音','Aoo','青砚','Allomerus','jy','Richardooo']);
 assert.deepEqual(await credits.locator('a').evaluateAll(links=>links.map(a=>a.href)),[
  'https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY','https://github.com/AlbusKen/shujuku','https://github.com/xm212617-code/RUBY']);
 assert.equal(await credits.locator('.pod-credits-projects li').count(),7);
 assert((await credits.innerText()).includes('仅兼容公开的数据格式与接口约定'));
 await capture('about');
 const wide=page.viewportSize();
 for(const [width,height] of [[390,780],[844,390],[1440,1080]]){
  await page.setViewportSize({width,height});
  await credits.getByText('命定开发组',{exact:true}).scrollIntoViewIfNeeded();
  await credits.evaluate(el=>el.scrollIntoView({block:'start'}));
  await page.waitForTimeout(250);
  assert(await credits.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1));
  await capture('about-'+width);
  await credits.getByText('运行环境与界面',{exact:true}).scrollIntoViewIfNeeded();
  if(width===390)await capture('about-runtime');
 }
 await page.setViewportSize(wide);
 console.log('PASS ordered team, upstream, linked community credits and runtime at phone, landscape and desktop widths');
 await setting('API设置');
 await pick.selectOption('antigravity');
 await guide(api,'Antigravity');
 await pick.selectOption('codex');
 await guide(api,'Codex');
 assert.deepEqual(errors,[]);
 console.log('PASS both disconnected options, offline guide, licensing, no paid generation');
} catch(error) {
 console.error('Test page:',(await page.locator('body').innerText({timeout:1900}).catch(()=>'')).slice(-570),events,errors);
 await capture('connect-failure').catch(()=>{});
 throw error;
} finally {
 await browser.close();
 await link.channel.call('shutdown',{}).catch(()=>{});
 link.channel.close();
}
