// Use only the distributed blank card, synthetic turns and a separate pair of ports.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {TavernStorage} from '../dist/core/storage.js';
import {StoryLogStore,getActiveStoryKey} from '../dist/core/story-log.js';
import {readBuiltin,addBuiltin} from '../dist/pod/builtin.js';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {installSilentMedia} from './verify-codex-cores.mjs';
const root=path.resolve(process.env.POD_TEST_PACKAGE||'.');
const {ensureCore}=await import(pathToFileURL(path.join(root,'dist/pod/client.js')).href);
const out=path.resolve('data/status-screens');fs.mkdirSync(out,{recursive:true});
const home=fs.mkdtempSync(path.resolve('data/atlas-test-'));
process.env.POD_HOME=home;
process.env.POD_PORT=String(46500+Math.floor(Math.random()*3000));
const dir=path.join(home,'Library');
const assets=process.env.POD_TEST_PACKAGE?path.join(root,'builtin'):path.resolve('packaging/private');
const store=new TavernStorage(dir);
addBuiltin(store,assets);
const key=getActiveStoryKey(store.getConfig());
const log=new StoryLogStore(dir);
for(let i=0;i<3;i++)log.appendTurn(key,{userMessage:'灯塔'+i,narrative:'<gametxt>海风拂过。</gametxt>\n<StatusPlaceHolderImpl/>'});
const session=store.getSession('default');
session.turnCount=3;
session.statData={世界:{时间:'复兴纪元488年-3月-15日-星期一-08:00',地点:'港口'},主角:{姓名:'旅人',等级:10,职业:['旅人'],种族:'人类',生命值:{当前:2600,最大:3200},法力值:{当前:4200,最大:4200},体力值:{当前:5000,最大:7500}}};
store.saveSession(session);
const exe=process.env.POD_TEST_PACKAGE?path.join(root,'runtime/node.exe'):process.execPath;
const link=await ensureCore('desktop',exe);
const browser=await chromium.launch({headless:true,executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const pc=await browser.newPage({viewport:{width:1240,height:820}});
const phone=await browser.newPage({viewport:{width:390,height:780},isMobile:true,hasTouch:true});
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const errors=[];
const inspect=async(p,mobile)=>{
 await resumeCurrentSave(p);
 await p.locator('#send_textarea:enabled').waitFor();
 const trigger=p.locator('.status-launcher');
 const dialog=p.locator('.status-dialog');
 for(let round=1;round<=2;round++){
  if(mobile)await trigger.tap(); else await trigger.click();
  await dialog.waitFor();
  if(mobile)assert.equal(await dialog.locator('select,.status-floor-list').count(),0);
  const frame=dialog.frameLocator('.status-frame iframe').first();
  const atlas=frame.locator('#app[data-pod-status=star-atlas]');
  await atlas.waitFor({state:'attached'});
  await frame.locator('#status-window').waitFor();
  await frame.getByText('信息',{exact:true}).first().waitFor();
  const color=await atlas.evaluate(el=>getComputedStyle(el.querySelector('#status-window')).getPropertyValue('--theme-window-bg'));
  assert.equal(color.trim().toLowerCase(),'#0c1425');
  const body=await atlas.innerText();
  assert(!body.includes('数据格式错误') && !body.includes('Error:'),body.slice(0,170));
  await frame.getByText('角色档案',{exact:true}).first().waitFor();
  await p.waitForTimeout(650);
  console.log('atlas',mobile?'phone':'desktop',round,'background',color, 'frame',await atlas.locator('#status-window').boundingBox());
  await p.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-status-'+round+'.png')});
  if(mobile){
   const tools=dialog.getByRole('group',{name:'状态栏工具'});
   await tools.waitFor();
   assert.equal(await frame.locator('[class*="TitleBar-module__actions"]:visible').count(),0);
   if(round===1) {
    for (const [width,height] of [[320,667],[844,390],[390,780]]) {
     await p.setViewportSize({width,height});
     await p.waitForTimeout(180);
     const hit=await dialog.locator('.status-actions button').evaluateAll(bs=>bs.map(b=>{
       const {x,y,width,height}=b.getBoundingClientRect();
       return [b.getAttribute('aria-label'),b.contains(document.elementFromPoint(x+width/2,y+height/2)),Math.round(y+height/2),x>=0&&x+width<=innerWidth];
     }));
     assert.equal(hit.length,5);
     assert(hit.every(x=>x[1]&&x[3]&&Math.abs(x[2]-hit[0][2])<3),JSON.stringify(hit));
     await p.screenshot({path:path.join(out,'toolbar-'+width+'.png')});
    }
    await frame.locator('button[title="刷新数据"]').first().evaluate(el=>el.addEventListener('click',()=>el.setAttribute('data-checked','1'),{once:true}));
    await btn(tools,'刷新数据').tap();
    assert.equal(await frame.locator('button[title="刷新数据"]').first().getAttribute('data-checked'),'1');
    await btn(tools,'进入全屏').tap();
    await btn(tools,'退出全屏').waitFor();
    await p.waitForTimeout(280);
    await btn(tools,'退出全屏').tap();
    await btn(tools,'进入全屏').waitFor();
    await p.waitForTimeout(250);
    await btn(tools,'设置').tap();
    await p.waitForTimeout(650);
    assert((await atlas.innerText()).includes('保存版本'),'settings button must open its actual panel');
    await p.screenshot({path:path.join(out,'phone-settings.png')});
    await frame.getByText('信息',{exact:true}).first().click({timeout:1800}).catch(()=>{});
    console.log('PASS one row, unobstructed phone controls at 320, 390 and landscape 844');
   }
   const toggle=btn(dialog,'查看楼层');
   assert.equal(await toggle.getAttribute('aria-expanded'),'false');
   await toggle.tap();
   await dialog.locator('.status-floor-list').waitFor();
   if(round===2){
    await btn(dialog,'第 2 楼').tap();
    assert.equal(await dialog.locator('.status-floor-list').count(),0);
    await btn(dialog,'回到最新').tap();
   }
  }
  await btn(dialog,'关闭状态栏').click();
  await dialog.waitFor({state:'detached'});
 }
};
try{
 for(const p of [pc,phone]){
  p.setDefaultTimeout(14000);
  p.on('pageerror',e=>errors.push(e.message.slice(0,100)));
  await installSilentMedia(p.context());
 }
 await pc.goto(link.state.url);
 await btn(pc,'手机快连').click();
 await btn(pc,'开启手机访问').click();
 const address=await pc.locator('.lan-address').innerText();
 const pin=(await pc.locator('.lan-code-row output').innerText()).replace(/\s/g,'');
 await phone.goto(address);
 await phone.getByLabel('8 位配对码').fill(pin);
 await btn(phone,'配对').click();
 await inspect(phone,true);
 await pc.reload();
 await inspect(pc,false);
 const source=readBuiltin(assets).card.regexScripts.find(r=>r.scriptName==='状态栏');
 const current=store.getCard(store.getConfig().activeCardId).regexScripts.find(r=>r.scriptName==='状态栏');
 assert.equal(source.replaceString,current.replaceString);
 assert.deepEqual(errors,[]);
 console.log('PASS default atlas on phone and desktop, original rule preserved, no mobile floor popup on either open');
} catch(e){
 for(const [i,p] of [phone,pc].entries()){
  await p.screenshot({path:path.join(out,'debug-'+i+'.png')}).catch(()=>{});
  console.log(i,'frames',p.frames().length,await p.locator('.status-dialog').innerText({timeout:350}).catch(()=>'no status'));
  for(const f of p.frames().slice(-4)) console.log((await f.locator('body').innerText({timeout:600}).catch(()=>'-')).trim().slice(0,82));
 }
 console.log('errors',errors.slice(0,4));throw e;
}finally{
 await browser.close();
 await link.channel.call('shutdown').catch(()=>{}); link.channel.close();
}
