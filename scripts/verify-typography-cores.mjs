// Compare computed styles on the actual speaker widgets, including native
// message controls, isolated HTML cards, and named text-only fallback lines.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {TavernStorage} from '../dist/core/storage.js';
import {addBuiltin} from '../dist/pod/builtin.js';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {installSilentMedia,seedCore} from './verify-codex-cores.mjs';
const root=path.resolve(process.env.POD_TEST_PACKAGE||'.');
const {ensureCore}=await import(pathToFileURL(path.join(root,'dist/pod/client.js')).href);
const out=path.resolve('artifacts/verification/pod-preview-9');
fs.mkdirSync(out,{recursive:true});
const assets=process.env.POD_TEST_PACKAGE?path.join(root,'builtin'):path.resolve('packaging/private');
const exe=process.env.POD_TEST_PACKAGE?path.join(root,'runtime/node.exe'):process.execPath;
const probes={
 lilith:'天亮了',giraffe:'幕布已经升起',quixote:'请与我一同启程',amiya:'这封信请您收好',
 abby:'月光照亮了窗台','abby-alt':'门后藏着什么',aria:'我们到达了月光港',dalian:'找到一本旧书',
 nailong:'桥下有好多鱼',nightingale:'树林里传来了歌声',leinao:'海边的石头圆圆的',otto:'石桥旁的钟响了',
 tsukumo:'纸上有一封来自远方的信',lily:'白百合开花了',unn:'今天是晴天',gawain:'河面升起了雾',
 ancestor:'长夜将尽',merlin:'河面很平静',chacha:'风车转起来啦',
};
const browser=await chromium.launch({headless:true,executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
async function style(page,needle,speaker=false){
 for(const f of page.frames()) {
  const css=await f.evaluate(({needle,scope})=>{
    if(!document.body)return;
    const t=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for(let n;(n=t.nextNode());){
      const p=n.parentElement;
      if(!p || p.closest('script,style,template,textarea,.field-quick-edit') || !p.offsetHeight || !n.nodeValue.includes(needle))continue;
      if(scope && !p.closest('.tavern-message-controls,[data-core-speaker]'))continue;
      const cs=getComputedStyle(p);
      return [cs.color,cs.fontSize,cs.fontFamily];
    }
  },{needle,scope:speaker && f===page.mainFrame()}).catch(()=>undefined);
  if(css)return css;
 }
}
async function run(id){
 assert(probes[id]);
 const home=fs.mkdtempSync(path.resolve('data/type-core-'));
 process.env.POD_HOME=home;
 process.env.POD_PORT=String(45550+Math.floor(Math.random()*2000));
 const dir=fs.mkdtempSync(path.join(home,'codex-verify-'));
 const store=new TavernStorage(dir);addBuiltin(store,assets);
 const ses=store.getSession('default');
 ses.statData={世界:{时间:'复兴纪元488年-3月-15日-星期一-08:00',地点:'港口'},主角:{姓名:'旅人',等级:10}};
 ses.turnCount=1;store.saveSession(ses);
 const {sample}=seedCore(dir,id);
 fs.cpSync(dir,path.join(home,'Library'),{recursive:true});
 const link=await ensureCore('desktop',exe);
 const page=await browser.newPage({viewport:{width:1240,height:820}});
 try{
  await installSilentMedia(page.context());
  await page.goto(link.state.url);
  await resumeCurrentSave(page);
  await page.locator('#send_textarea:enabled').waitFor({timeout:14000});
  const live=new TavernStorage(path.join(home,'Library'));
  const baseline=store.getCard(store.getConfig().activeCardId).regexScripts.length;
  for(const end=Date.now()+14500;Date.now()<end;){
    const available=live.getCard(store.getConfig().activeCardId).regexScripts.length;
    if(available>=baseline+sample.count)break;
    await page.waitForTimeout(200);
  }
  // The Aria card replaces its temporary <ellia> tag after mounting.
  // Measure its finished widget, never the placeholder or the raw message.
  if(id==='aria'){
    for(const end=Date.now()+15000;Date.now()<end;){
      if((await Promise.all(page.frames().map(f=>f.locator('.ellia-v2-settings-button').count().catch(()=>0)))).some(Boolean))break;
      await page.waitForTimeout(220);
    }
  }
  let before;
  for(const end=Date.now()+15500;Date.now()<end;){
   if(await style(page,probes[id],true)){
    await page.waitForTimeout(900);
    before=await style(page,probes[id],true);
    if(before)break;
   }
   await page.waitForTimeout(250);
  }
  assert(before,'missing '+id+' voice');
  await btn(page.getByRole('navigation',{name:'主导航'}),'字体').click();
  const panel=page.getByRole('dialog',{name:'字体与配色'});
  await btn(panel,'月白流金').click();
  await panel.getByLabel('正文字号').fill('18');
  await panel.getByLabel('正文色值').fill('#ecdfcb');
  await panel.getByLabel('角色对白字号').fill('22');
  await panel.getByLabel('角色对白颜色').fill('#95dcff');
  await panel.getByLabel('角色对白字体').selectOption('wenkai');
  await page.waitForFunction(()=>[...document.fonts].some(f=>f.family==='POD-wenkai'&&f.status==='loaded'));
  assert.deepEqual(await style(page,probes[id],true),before,id+' preview');
  await btn(panel,'保存').click();
  await panel.waitFor({state:'hidden'});
  await page.waitForTimeout(350);
  assert.deepEqual((await style(page,'天色渐明')).slice(0,2),['rgb(236, 223, 203)','18px']);
  assert.deepEqual(await style(page,probes[id],true),before,id+' after save');
  console.log('PASS',sample.core,'speaker unaffected by preview and save',before.slice(0,2));
  if(id==='lilith'||id==='quixote')await page.screenshot({path:path.join(out,'core-'+id+'.png')});
 } finally {
  await page.close();await link.channel.call('shutdown').catch(()=>{});link.channel.close();
 }
}
const ids=process.argv.length>2?process.argv.slice(2):Object.keys(probes);
try {for(const id of ids)await run(id).catch(e=>{console.error('FAIL',id,e);process.exitCode=1;});}
finally{await browser.close();}
