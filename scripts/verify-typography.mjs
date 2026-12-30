// Use only the distributed blank card, synthetic turns and a separate pair of ports.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {TavernStorage} from '../dist/core/storage.js';
import {StoryLogStore,getActiveStoryKey} from '../dist/core/story-log.js';
import {addBuiltin} from '../dist/pod/builtin.js';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {installSilentMedia} from './verify-codex-cores.mjs';
const root=path.resolve(process.env.POD_TEST_PACKAGE||'.');
const {ensureCore}=await import(pathToFileURL(path.join(root,'dist/pod/client.js')).href);
const out=path.resolve('artifacts/verification/pod-preview-14');fs.mkdirSync(out,{recursive:true});
const home=fs.mkdtempSync(path.resolve('data/font-test-'));
process.env.POD_HOME=home;
process.env.POD_PORT=String(55500+Math.floor(Math.random()*3000));
const dir=path.join(home,'Library');
const assets=process.env.POD_TEST_PACKAGE?path.join(root,'builtin'):path.resolve('packaging/private');
const store=new TavernStorage(dir);
addBuiltin(store,assets);
const key=getActiveStoryKey(store.getConfig());
const log=new StoryLogStore(dir);
for(let i=0;i<3;i++)log.appendTurn(key,{userMessage:'灯塔'+i,narrative:'<gametxt>海风拂过。她抬头说：“那是远方的灯塔。”\n\n「你也看到了吗？」</gametxt>\n\n> 梅林: 「河面很平静。」\n\n<StatusPlaceHolderImpl/>'});
const session=store.getSession('default');session.turnCount=3;store.saveSession(session);
const exe=process.env.POD_TEST_PACKAGE?path.join(root,'runtime/node.exe'):process.execPath;
const pluginRequests=[];
const link=await ensureCore('desktop',exe,async(method,input)=>{
 assert.equal(method,'desktop/plugin');
 if(input.operation==='status')return {installed:false,enabled:false};
 pluginRequests.push([input.platform,input.operation]);
 return {approved:false};
});
const browser=await chromium.launch({headless:true,executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const pc=await browser.newPage({viewport:{width:1240,height:820}});
const phone=await browser.newPage({viewport:{width:390,height:780},isMobile:true,hasTouch:true});
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const errors=[];
const header=page=>page.getByRole('navigation',{name:'主导航'});
const dialog=p=>p.getByRole('dialog',{name:'字体与配色'});
const sign=p=>p.locator('#chat .story-prose p').filter({hasText:'她抬头说'}).last();
const coreSpeaker=p=>p.locator('#chat [data-core-speaker]').filter({hasText:'河面很平静'}).last().evaluate(el=>
 [el,el.querySelector('q')].map(e=>{const c=getComputedStyle(e);return [c.color,c.fontSize,c.fontFamily];}));
const wait=async(check,note,ms=24000)=>{
  for(const until=Date.now()+ms;Date.now()<until;){
    if(await check())return;
    await pc.waitForTimeout(140);
  }
  throw Error(note);
};
const open=async p=>{
  await btn(header(p),'字体').click();
  await dialog(p).waitFor();
};
const shot=(p,id)=>p.screenshot({path:path.join(out,id+'.png')});
const styles=p=>sign(p).evaluate(el=>[el,el.querySelector('q')].map(x=>{
  const cs=getComputedStyle(x);
  return [cs.color,cs.fontSize,cs.fontFamily.split(',')[0]];
}));
const change=async (scope,label,value)=>{
 const field=scope.getByLabel(label,{exact:true});
 await field.fill(value);
};
async function checkNavigation(p) {
 const result=await p.locator('.reader-header').evaluate(el=>{
   const buttons=[...el.querySelectorAll('.reader-nav > button')];
   const brand=el.querySelector('.destiny-brand').getBoundingClientRect();
   const actions=el.querySelector('.reader-actions').getBoundingClientRect();
   const rail=el.querySelector('.reader-nav').getBoundingClientRect();
   const clipped=buttons.filter(b=>{
     const box=b.getBoundingClientRect();
     const atCenter=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
     if(!b.contains(atCenter) || b.scrollWidth>b.clientWidth+1) return true;
     const word=document.createRange();
     word.selectNodeContents([...b.childNodes].find(n=>n.nodeType===3 && n.textContent.trim()));
     const label=word.getBoundingClientRect();
     return [...b.querySelectorAll('svg')].some(svg=>{
       const icon=svg.getBoundingClientRect();
       return icon.width && (icon.left<box.left-1 || icon.right>box.right+1 ||
         Math.max(icon.left-label.right,label.left-icon.right)<3);
     });
   });
   return {width:innerWidth, gaps:[rail.left-brand.right,actions.left-rail.right],
     count:buttons.length,clipped:clipped.map(b=>b.textContent),font:parseFloat(getComputedStyle(buttons[0]).fontSize),
     height:el.clientHeight, overflow:el.scrollWidth-el.clientWidth};
 });
 assert.equal(result.count,4);
 assert.deepEqual(result.clipped,[],JSON.stringify(result));
 assert(result.overflow<=1 && Math.min(...result.gaps)>=4,JSON.stringify(result));
 if(p===phone || result.width<=455)assert.equal(result.font,11);
 if(p===phone)assert.equal(result.height,36);
}
async function checkFit(p){
 const d=dialog(p);
 const bad=await d.evaluate(el=>[el,...el.querySelectorAll('header,footer,fieldset,.pod-type-scroll,.pod-inks button,.pod-face-select')]
   .filter(x=>x.scrollWidth>x.clientWidth+2).map(x=>[x.className,x.clientWidth,x.scrollWidth]));
 assert.deepEqual(bad,[]);
 for(const name of ['恢复默认','取消','保存']){
  const hit=await btn(d,name).evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));});
  assert(hit,'clipped button '+name);
 }
}
async function choose(p,role,font){
 await dialog(p).getByLabel(role+'字体',{exact:true}).selectOption(font);
 await wait(async()=>p.evaluate(f=>[...document.fonts].some(face=>face.family==='POD-'+f && face.status==='loaded'),font),'Font not loaded '+font);
}
try{
 for(const p of [pc,phone]){
  p.setDefaultTimeout(14000);
  p.on('pageerror',e=>errors.push(e.message.slice(0,120)));
  await installSilentMedia(p.context());
  await p.route('**/*',r=>/^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|192\.168\.|10\.|172\.)/.test(r.request().url())?r.fallback():r.abort());
 }
 await pc.goto(link.state.url);
 await btn(pc,'手机快连').click();
 await btn(pc,'开启手机访问').click();
 const address=await pc.locator('.lan-address').innerText();
 const pin=(await pc.locator('.lan-code-row output').innerText()).replace(/\s/g,'');
 await phone.goto(address);
 await phone.getByLabel('8 位配对码').fill(pin);
 await btn(phone,'配对').click();
 await resumeCurrentSave(phone);
 await pc.reload();await resumeCurrentSave(pc);
 await sign(pc).waitFor();
 for(const view of [phone,pc]){
   const originalSize=view.viewportSize();
   for(const width of [300,320,360,375,379,380,390,414,430,540,541,568,620,821,844]){
     const height=width>=540?390:760;
     await view.setViewportSize({width,height});
     await view.waitForTimeout(90);
     await checkNavigation(view);
     if([320,390,568].includes(width))await view.locator('.reader-header').screenshot({
       path:path.join(out,(view===phone?'phone':'sidebar')+'-header-'+width+'.png')});
   }
   await view.setViewportSize(originalSize);
 }
 console.log('PASS header labels, icon spacing and click targets on paired phone and narrow sidebars');
 const original=await styles(pc);
 const coreBefore=await coreSpeaker(pc);
 const phoneBefore=await coreSpeaker(phone);
 const controlSize=await btn(header(pc),'设置').evaluate(b=>getComputedStyle(b).fontSize);
 await open(pc);
 const panel=dialog(pc);
 assert.equal(await panel.locator('.pod-inks button').count(),10);
 await checkFit(pc);
 await btn(panel,'月白流金').click();
 await shot(pc,'fonts-desktop');
 for(const font of ['notosanssc','zcoolxiaowei','mashanzheng','notoserifsc'])await choose(pc,'正文',font);
 await choose(pc,'角色对白','wenkai');
 console.log('PASS all five offline font files decoded by Chromium');
 await change(panel,'正文字号','18');await change(panel,'角色对白字号','22');
 await change(panel,'正文色值','#ecdfcb');await change(panel,'角色对白颜色','#95dcff');
 const expected=[['rgb(236, 223, 203)','18px','POD-notoserifsc'],['rgb(149, 220, 255)','22px','POD-wenkai']];
 assert.deepEqual(await styles(pc),expected);
 await btn(panel,'保存').click();await panel.waitFor({state:'hidden'});
 await wait(async()=>JSON.stringify(await styles(phone))===JSON.stringify(expected),'No settings sync to phone');
 await wait(async()=>phone.evaluate(()=>[...document.fonts].filter(f=>f.family.startsWith('POD-')&&f.status==='loaded').length>=2),'Phone font decode');
 assert.equal(controlSize,await btn(header(pc),'设置').evaluate(b=>getComputedStyle(b).fontSize));
 assert.deepEqual(await coreSpeaker(pc),coreBefore);
 assert.deepEqual(await coreSpeaker(phone),phoneBefore);
 console.log('PASS signed core dialogue and its inner quote retain original color, size and face on PC and phone');
 await shot(pc,'reading');
 await open(phone);
 for(const [width,height] of [[390,780],[320,640],[844,390]]){
   await phone.setViewportSize({width,height});await phone.waitForTimeout(340);
   await checkFit(phone);
   await shot(phone,'fonts-'+width);
 }
 await phone.setViewportSize({width:390,height:780});await phone.waitForTimeout(280);
 await btn(dialog(phone),'桃花笺').click();
 await btn(dialog(phone),'取消').click();
 assert.deepEqual(await styles(phone),expected);
 await pc.reload();await resumeCurrentSave(pc);await sign(pc).waitFor();
 assert.deepEqual(await styles(pc),expected);
 const light=[['rgb(53, 46, 48)','18px','POD-notoserifsc'],['rgb(137, 81, 0)','22px','POD-wenkai']];
 for(const [name,theme] of Object.entries({'晨光':'day','青瓷':'parchment','松岚':'pine','墨色':'agy','星夜':'classic'})){
  await btn(header(pc),'皮肤').click();
  await btn(pc.locator('.reader-skin-menu'),name).click();
  const match=['day','parchment'].includes(theme)?light:expected;
  for(const view of [pc,phone]){
    await view.locator('.app-shell[data-ui-theme="'+theme+'"]').waitFor();
    await checkNavigation(view);
    await wait(async()=>JSON.stringify(await styles(view))===JSON.stringify(match),'Incorrect style for '+name);
    assert.deepEqual(await styles(view),match);
  }
 }
 await open(phone);await btn(dialog(phone),'恢复默认').click();await btn(dialog(phone),'保存').click();
 await dialog(phone).waitFor({state:'hidden'});
 await wait(async()=>JSON.stringify(await styles(pc))===JSON.stringify(original),'Reset did not restore original styling');
 async function go(p,name){
  await btn(header(p),'设置').click();
  const nav=p.getByRole('group',{name:'设置菜单'});
  assert.equal(await btn(nav,'桌面管理').count(),0);
  await btn(nav,name).click();
 }
 async function fit(p,scope){
   const bad=await scope.evaluate(el=>[el,...el.querySelectorAll('button,p,select,.pod-mgmt-panel,summary,.pod-connect')]
     .filter(x=>x.offsetWidth&&(x.scrollWidth>x.clientWidth+3 || x.getBoundingClientRect().left < -1 || x.getBoundingClientRect().right > innerWidth+1))
     .map(x=>[x.className,x.tagName,x.clientWidth,x.scrollWidth]));
   assert.deepEqual(bad,[]);
 }
 for(const [p,width,height] of [[phone,390,780],[phone,320,640],[phone,844,390],[pc,410,740]]){
  await p.setViewportSize({width,height});await p.waitForTimeout(200);
  await go(p,'插件管理');
  const pane=p.getByRole('region',{name:'插件管理'});
  await pane.getByText('未检测到已安装的插件').first().waitFor();
  await fit(p,pane);
  for(const name of ['Codex','Antigravity']){
    const area=pane.getByRole('region',{name:name+' 插件'});
    for(const label of ['安装插件','连接'])await btn(area,label).click({trial:true});
  }
  if(width===390)await shot(p,'phone-plugins');
  await go(p,'关于');
  const about=p.getByRole('region',{name:'关于命定之诗'});
  await about.locator('summary').filter({hasText:'开源字体'}).click();
  await about.locator('summary').filter({hasText:'霞鹜文楷'}).click();
  await fit(p,about);
  await go(p,'API设置');
  const picker=p.locator('.main-scroll .reader-writer-picker').first();
  await picker.getByLabel('当前写手').selectOption('antigravity');
  await btn(picker,'连接').waitFor();
  await fit(p,picker);
  if(width===390){
   await shot(p,'phone-connection');
   assert.equal(await picker.locator('.writer-api-hint').count(),0);
   await btn(picker,'连接').click();
   await picker.getByText(/已取消/).waitFor();
   assert.deepEqual(pluginRequests,[['antigravity','connect']]);
   assert.equal((await link.channel.call('status')).antigravity,false);
  }
  await btn(header(p),'正文').click();
 }
 console.log('PASS plugin and help buttons at 320/390/410/844px, phone connection needs desktop confirmation');
 assert.deepEqual(errors,[]);
 console.log('PASS desktop, paired phone, independent settings, preview, cancel, reset, reload, 5 skins, portrait and landscape');
} catch(e){
 for(const [id,p] of [['pc',pc],['phone',phone]]){
   await shot(p,'failure-'+id).catch(()=>{});
   console.log(id, await p.locator('.pod-type-hint').first().textContent({timeout:350}).catch(()=>''),await styles(p).catch(()=>null));
 }
 console.log('errors',errors.slice(0,4));throw e;
}finally{await browser.close();await link.channel.call('shutdown').catch(()=>{});link.channel.close();}
