// Opt-in LAN smoke test. Only synthetic data and temporary ports. No personal profiles.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import {once} from 'node:events';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {chromium} from 'playwright-core';
import jsQR from 'jsqr';
import {StoryLogStore,getActiveStoryKey} from '../dist/core/story-log.js';
import {TavernStorage} from '../dist/core/storage.js';
import {defaultApiParameters} from '../dist/core/reader-writer.js';
import {saveReaderWriter} from '../dist/agy/reader-writer-settings.js';
import {seedDemo} from './verify-codex-writer.mjs';
import {resumeCurrentSave} from './verify-codex-entry.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.env.POD_TEST_PACKAGE && path.resolve(process.env.POD_TEST_PACKAGE);
const home = fs.mkdtempSync(path.join(os.tmpdir(),'pod-phone-'));
const data = packaged ? path.join(home,'Library') : home;
const simulateOffline = process.argv.includes('--art-offline');
let desktop;
const firstImage = Promise.withResolvers();
const releaseImage = Promise.withResolvers();
const sample = simulateOffline ? await (await import('sharp')).default({
  create:{width:1440,height:2048,channels:3,background:{r:48,g:83,b:118}}
}).png().toBuffer() : fs.readFileSync(path.join(root,'plugin/assets/pod/pod-512.png'));
const out = path.join(root, 'data', 'phone-preview');
fs.mkdirSync(out, {recursive:true});
seedDemo(data);
const store = new TavernStorage(data);
store.saveCard({...store.getCard('lighthouse'),
  firstMessage: '潮声回荡。\n'.repeat(65),
  regexScripts: [{id:'widget',scriptName:'状态栏',findRegex:'<StatusPlaceHolderImpl/>',
    placement:[2],disabled:false,markdownOnly:true,replaceString:'```html\n<html><body>海边灯塔</body></html>\n```'}],
  tavernHelperScripts:[{id:'test',name:'工具',enabled:true,content:'void 0;',
    button:{enabled:true,buttons:['角色列表','预设助手','创意工坊','重新读取初始变量','重新处理变量'].map(name=>({name,visible:true}))}}],
});
store.saveConfig({allowHostDomHelperMount:true,enableRegexBeautify:true,readerBreaklineEnabled:true});
const history = process.argv.includes('--long');
if (history) {
  const log = new StoryLogStore(data);
  const key = getActiveStoryKey(store.getConfig());
  for(let i=1;i<=120;i++) log.appendTurn(key,{userMessage:'航行 '+i,narrative:'灯塔日志 '+i+'。'+ '海上风向平稳。'.repeat(9)});
  store.saveSession({...store.getSession('default'),turnCount:120});
  store.saveConfig({visibleFloorLimit:150,scrollToReplyStart:false});
}
const calls = [];
const artCalls = [];
const api = http.createServer(async (req,res)=>{
  const chunks=[];
  for await(const chunk of req) chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks));
  if(req.url==='/art-image'){
    artCalls.push('image');
    assert.equal(req.headers.authorization,'Bearer fixture-image');
    res.setHeader('content-type','image/png');
    if (simulateOffline && artCalls.filter(c=>c==='image').length===1) {
      firstImage.resolve();
      await releaseImage.promise;
    }
    res.end(sample);
    return;
  }
  if(body.model==='fixture-plan') {
    const builder=artCalls.length===0;
    artCalls.push(builder?'build':'plan');
    const content = builder ? '<角色设计>\n<人物>\n中文名称：守塔人\n英文名称：Keeper\n角色特征：silver hair\n五官外貌：amber eyes\n</人物>\n</角色设计>'
      : '<images><image>paragraph: 1\nregex: 塔灯亮了。\n<font>灯塔</font>image###lighthouse, starry night###</image>' +
        '<image>paragraph: 2\nregex: 灯影落在海面。\n<font>灯影</font>image###ocean, golden light###</image>' +
        (artCalls.filter(c=>c==='plan').length===2 ? '<image>paragraph: 3\nregex: 远处传来钟声。\n<font>钟塔</font>image###bell tower, night###</image>' : '') + '</images>';
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content}}]}));
    return;
  }
  calls.push({model:body.model, input:body.messages.at(-1).content, auth:req.headers.authorization});
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:body.model==='breakline'?'海面泛起银光。'+(history?'\n海面涌起一排一排白色的浪花。'.repeat(96):''):'塔灯亮了。\n灯影落在海面。\n远处传来钟声。'}}]}));
});
api.listen(0,'127.0.0.1');
await once(api,'listening');
fs.mkdirSync(path.join(home,'data'),{recursive:true});
const mockOrigin='http://127.0.0.1:'+api.address().port;
fs.writeFileSync(path.join(home,'data','app_meta.json'),JSON.stringify({settings:{imageGen:{
  channel:'novelai',plannerProvider:{baseUrl:mockOrigin+'/v1',model:'fixture-plan',apiKey:'fixture-planner'},
  novelai:{apiKey:'fixture-image',baseUrl:mockOrigin+'/art-image',model:'nai-diffusion-5-full'},
}}}));
for (const target of ['primary','breakline']) {
  saveReaderWriter(data,{provider:'openai',revision:'',apiKey:'test-'+target,
    api:{...defaultApiParameters,stream:false,model:target,baseUrl:'http://127.0.0.1:'+api.address().port+'/v1'}},target);
}
const client = new Client({name:'phone-check',version:'1.0'});
const free = net.createServer().listen(29000+Math.floor(Math.random()*7000),'127.0.0.1');
await once(free,'listening');
const port = free.address().port;
await new Promise(resolve=>free.close(resolve));
assert(port > 20000 && port<65535);
let browser, phone;
const errors = [];
const executablePath = [process.env.TAVERN_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
const btn = (page,name)=>page.getByRole('button',{name,exact:true});
const snap = async name=>phone.screenshot({path:path.join(out,name+'.png')});
try {
  let address;
  if(packaged){
    Object.assign(process.env,{POD_HOME:home,POD_PORT:String(port)});
    const {ensureCore}=await import(pathToFileURL(path.join(packaged,'dist/pod/client.js')).href);
    desktop=await ensureCore('desktop',path.join(packaged,'runtime','node.exe'));
    address=desktop.state.url;
  }else{
    await client.connect(new StdioClientTransport({
    command:process.execPath,args:[path.join(root,'dist/agy/mcp-server.js'),'--codex'],
    env:{...process.env,TAVERN_DATA_DIR:data,TAVERN_ART_ROOT:data,TAVERN_READER_PORT:String(port),
      TAVERN_CODEX_BIN:path.join(root,'tests/fixtures/codex-writer.mjs')},stderr:'inherit',
  }));
    address = (await client.callTool({name:'story_open_reader',arguments:{open:false}})).structuredContent.url;
  }
  browser = await chromium.launch({executablePath, headless:true, args:['--no-proxy-server']});
  const pc = await browser.newPage({viewport:{width:480,height:850}});
  pc.setDefaultTimeout(10000);
  await pc.goto(address);
  await btn(pc,'手机快连').click();
  await btn(pc,'开启手机访问').click();
  const image=pc.getByAltText('手机登录二维码');
  await image.waitFor();
  const photo=await image.evaluate(async img=>{
    await img.decode();
    const canvas=document.createElement('canvas');canvas.width=canvas.height=600;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,600,600);
    ctx.drawImage(img,20,20,560,560);
    return {pixels:[...ctx.getImageData(0,0,600,600).data],file:canvas.toDataURL()};
  });
  const pair = jsQR(Uint8ClampedArray.from(photo.pixels),600,600)?.data;
  assert(pair,'QR decode');
  const origin=new URL(pair).origin;
  assert.equal(new URL(pair).port,String(port+1));
  console.log('PASS desktop QR and isolated LAN');
  const openPhone=async()=>{
    const p=await browser.newPage({viewport:{width:390,height:704},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    p.setDefaultTimeout(9000);
    p.on('pageerror',e=>errors.push(e.message.slice(0,125)));
    return p;
  };
  phone=await openPhone();
  await phone.goto(origin);
  await phone.getByLabel('8 位配对码').waitFor();
  await snap('app-login');
  assert.equal(await pc.locator('.lan-address').innerText(),origin);
  const digits = async ()=>(await pc.locator('.lan-code-row output').innerText()).replace(/\s/g,'');
  const oldCode=await digits();
  assert(/^\d{8}$/.test(oldCode));
  await btn(pc,'换一个码').click();
  await pc.waitForFunction(old=>document.querySelector('.lan-code-row output')?.innerText.replace(/\s/g,'')!==old,oldCode);
  const pin=await digits();
  await phone.getByLabel('8 位配对码').fill(oldCode);
  await btn(phone,'配对').click();
  await phone.getByText(/配对码不正确/).waitFor();
  await phone.getByLabel('8 位配对码').fill(pin);
  await btn(phone,'配对').click();
  await resumeCurrentSave(phone);
  await phone.locator('#send_textarea:enabled').waitFor();
  await phone.reload();
  await resumeCurrentSave(phone);
  await phone.locator('#send_textarea:enabled').waitFor();
  await btn(pc,'生成配对码').waitFor();
  const other=await openPhone();
  await other.goto(origin);
  await other.getByLabel('8 位配对码').fill(pin);
  await btn(other,'配对').click();
  await other.getByText(/配对码不正确/).waitFor();
  await other.close();
  await btn(pc,'生成配对码').click();
  await btn(pc,'换一个码').waitFor();
  await phone.reload();
  await resumeCurrentSave(phone);
  await phone.close();
  phone=await openPhone();
  await phone.goto(origin);
  console.log('PASS manual pairing, rotation, single use, reload and concurrent sessions');
  await phone.locator('.phone-pair input[type=file]').setInputFiles({
    name:'code.png',mimeType:'image/png',buffer:Buffer.from(photo.file.split(',')[1],'base64')});
  await resumeCurrentSave(phone);
  await phone.locator('#send_textarea:enabled').waitFor();
  console.log('PASS standalone re-pair by photo');
  await snap('initial');
  const more=btn(phone,'更多工具');
  const menu=phone.locator('.phone-tools');
  for(const [width,height] of [[320,480],[375,640],[390,704],[430,850],[844,390],[568,285],[390,354]]) {
    await phone.setViewportSize({width,height});
    await phone.waitForTimeout(140);
    const stats=await phone.evaluate(()=>{
      const rect=s=>document.querySelector(s)?.getBoundingClientRect();
      const dock=rect('#send_form'), header=rect('.reader-header');
      return {height:visualViewport.height,top:header.y,nav:header.height,bottom:dock.bottom,dock:dock.height,
        width:document.documentElement.scrollWidth,doc:document.documentElement.scrollHeight,
        field:rect('#send_textarea').width,last:rect('#send_but').right};
    });
    console.log(width,height,stats.nav,stats.dock,stats.field);
    await snap('phone-'+width+'x'+height);
    assert(stats.top>=-1&&stats.bottom<=height+1&&stats.bottom>=height-2&&stats.nav<=37&&stats.dock<=70&&
      stats.field>width-118&&stats.doc<=height+1&&stats.width<=width+1&&stats.last<=width,JSON.stringify(stats));
    const heart = await phone.locator('.phone-breakline-heart').boundingBox();
    assert.equal(await phone.locator('.phone-breakline-heart path').evaluate(el=>getComputedStyle(el).fill),'rgb(243, 75, 92)');
    const status = await phone.locator('.status-launcher').boundingBox();
    const send=await phone.locator('#send_but').boundingBox();
    const input=await phone.locator('#send_textarea').boundingBox();
    const mid=b=>b.y+b.height/2;
    const special=phone.locator('#breakline_send_but');
    const boxSend=await special.boundingBox();
    assert.equal((await special.innerText()).trim(),'破线发送');
    assert(await special.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert(heart.width<=16 && Math.abs(mid(heart)-mid(status))<=1 && Math.abs(send.x-boxSend.x)<=1 &&
      Math.abs(send.width-boxSend.width)<=1 && send.y>=boxSend.y+boxSend.height);
    assert(input.height>=36 && send.height>=34);
    assert(await phone.locator('.reader-header').evaluate(el =>
      el.scrollWidth<=el.clientWidth+1 && parseFloat(getComputedStyle(el.querySelector('.reader-nav > button')).fontSize)===11));
    assert(Math.abs(mid(input)-mid(send))<=1 && send.y>heart.y+heart.height);
    assert.equal(await phone.locator('.phone-tools-line > button').count(),3);
    assert.equal(await phone.locator('.composer-row > button').count(),1);
    assert(!await menu.isVisible());
    await more.click();
    await menu.waitFor();
    await snap('tools-'+width+'x'+height);
    const box=await menu.boundingBox();
    assert(box.y>=-1&&box.x>=-1&&box.y+box.height<=height&&box.x+box.width<=width+1,JSON.stringify(box));
    assert(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await btn(phone,'收起工具').click();
  }
  await phone.setViewportSize({width:390,height:704});
  await phone.evaluate(()=>{
    const vv = visualViewport;
    Object.defineProperty(vv,'height',{configurable:true,value:338});
    Object.defineProperty(vv,'offsetTop',{configurable:true,value:48});
    vv.dispatchEvent(new Event('resize'));
  });
  await phone.waitForTimeout(100);
  await snap('keyboard');
  const keyboardDock=await phone.locator('#send_form').boundingBox();
  assert(Math.abs(keyboardDock.y+keyboardDock.height-386)<2);
  assert(Math.abs((await phone.locator('.reader-header').boundingBox()).y-48)<2);
  await more.click();
  const keyboardTray=await menu.boundingBox();
  assert(keyboardTray.y>=48&&keyboardTray.y+keyboardTray.height<=386);
  await btn(phone,'收起工具').click();
  await phone.evaluate(()=>{
    delete visualViewport.height;delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await phone.waitForTimeout(120);
  await more.click();
  for(const text of ['角色列表','预设助手','创意工坊','重新读取初始变量','重新处理变量','API设置']) {
    assert(await menu.getByText(text,{exact:true}).first().isVisible(),text);
  }
  await btn(menu,'API设置').click();
  await phone.locator('.reader-menu-api:popover-open').waitFor();
  await snap('api');
  await phone.keyboard.press('Escape');
  await menu.locator('button[title^="存档"]').click();
  await phone.locator('.reader-menu-save:popover-open').waitFor();
  await snap('save');
  await phone.keyboard.press('Escape');
  await phone.keyboard.press('Escape');
  assert(!await menu.isVisible());
  await phone.locator('.status-launcher').click();
  await phone.locator('.status-dialog').waitFor();
  const statusDialog=phone.locator('.status-dialog');
  assert.equal(await statusDialog.locator('select,[role="group"][aria-label="选择状态楼层"]').count(),0);
  if(history){
    const choose=btn(statusDialog,'查看楼层');
    const floors=statusDialog.getByRole('group',{name:'选择状态楼层'});
    assert.equal(await choose.getAttribute('aria-expanded'),'false');
    await snap('status-folded');
    await choose.tap();
    await floors.waitFor();
    await snap('status-pick');
    assert((await floors.boundingBox()).height<=(await phone.viewportSize()).height*0.29+1);
    assert((await floors.evaluate(el=>el.getBoundingClientRect().bottom))<=(await statusDialog.locator('.status-frame').boundingBox()).y+1);
    await floors.getByRole('button',{name:'第 119 楼',exact:true}).tap();
    await statusDialog.getByText('历史记录 · 只读').waitFor();
    assert.equal(await floors.count(),0);
    await btn(statusDialog,'回到最新').tap();
    assert.equal(await statusDialog.locator('.status-hint').count(),0);
    await choose.tap();
    await btn(statusDialog,'关闭状态栏').tap();
    await phone.locator('.status-launcher').tap();
    await statusDialog.waitFor();
    assert.equal(await floors.count(),0);
    assert.equal(await choose.getAttribute('aria-expanded'),'false');
    console.log('PASS mobile status only opens floor picker on tap, collapses after choice and on reopen');
  }
  await phone.keyboard.press('Escape');
  console.log('PASS menus, status and all viewport sizes');
  for (const [id,model,input,response] of [['#breakline_send_but','breakline','望向海面','海面泛起银光。'],['#send_but','primary','点亮灯塔','塔灯亮了。']]){
    await phone.locator('#send_textarea').fill(input);
    await phone.locator(id).click();
    await phone.locator('#chat').getByText(response,{exact:false}).first().waitFor();
    await phone.locator('#send_but:enabled').waitFor();
    await phone.waitForTimeout(380);
    const checkHeading = async stage=>{
      const stats=await phone.evaluate(()=>{
        const stream=document.querySelector('.chat-stream');
        const paper=[...stream.querySelectorAll(':scope > .story-paper')].at(-1);
        return {top:Math.round(paper.getBoundingClientRect().top-stream.getBoundingClientRect().top),
          y:stream.scrollTop,doc:document.documentElement.scrollTop, floors:stream.querySelectorAll('.story-paper').length,
          number:paper.querySelector('.muted')?.textContent?.split(' · ')[0]};
      });
      console.log(stage,stats);
      assert(stats.top>=-1&&stats.top<=18&&stats.doc===0&&stats.y>0,stage);
      if(history) assert.equal(stats.number,model==='primary'?'#122':'#121');
    };
    await checkHeading('after '+model);
    await snap('scroll-'+model);
    const old=phone.locator('.chat-stream > .story-paper').first();
    await old.evaluate(el=>el.style.paddingBottom='490px');
    await phone.waitForTimeout(150);
    await checkHeading('after late widget');
    if (history&&model==='breakline') {
      await phone.mouse.move(182,200);
      await phone.mouse.wheel(0,521);
      await phone.waitForTimeout(260);
      const before=await phone.locator('.chat-stream').evaluate(el=>el.scrollTop);
      await phone.setViewportSize({width:390,height:667});
      await phone.waitForTimeout(220);
      const after=await phone.locator('.chat-stream').evaluate(el=>el.scrollTop);
      assert(Math.abs(before-after)<25,'manual reading position was lost');
      await phone.setViewportSize({width:390,height:704});
    }
    assert.equal(calls.at(-1)?.model,model);
    assert.equal(calls.at(-1)?.auth,'Bearer test-'+model);
    assert(calls.at(-1)?.input.includes(input));
  }
  assert.equal(calls.length,2);
  const lastDock=phone.locator('#chat .art-dock').last();
  await lastDock.scrollIntoViewIfNeeded();
  await snap('art-dock');
  await btn(lastDock,'生图建档').click();
  await btn(lastDock,'查看生图档案').waitFor();
  assert.equal(await btn(lastDock,'一键生图').count(),0);
  await btn(lastDock,'获取生图提示词').click();
  await btn(lastDock,'一键生图').waitFor();
  assert.equal(await phone.locator('#chat .art-draw').count(),2);
  for (const width of [320,375,390,430]) {
    await phone.setViewportSize({width,height:704});
    await lastDock.scrollIntoViewIfNeeded();
    const row=lastDock.locator('.art-floor-actions');
    assert(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && [...el.querySelectorAll('button')].every(b=>
      b.scrollWidth<=b.clientWidth+1 && b.getBoundingClientRect().right<=innerWidth)), 'art actions overflow on '+width);
    await snap('art-plan-'+width);
  }
  await phone.setViewportSize({width:390,height:704});
  await btn(lastDock,'一键生图').evaluate(el=>{el.click();el.click();});
  if(simulateOffline){
    await Promise.race([firstImage.promise,delay(15000,null,{ref:false}).then(()=>{throw Error('Missing image request');})]);
    await phone.context().setOffline(true);
    releaseImage.resolve();
    for(let i=0;i<110 && artCalls.filter(c=>c==='image').length<2;i++)await delay(90);
    assert.deepEqual(artCalls,['build','plan','image','image']);
    await delay(500);
    await phone.context().setOffline(false);
    await phone.reload();
    await resumeCurrentSave(phone);
    await lastDock.scrollIntoViewIfNeeded();
    console.log('PASS both renders dispatched during phone disconnect');
  }
  const checkOriginals=async(page,count)=>{
    const imgs=page.locator('#chat .art-preview img');
    await imgs.nth(count-1).waitFor({timeout:25000});
    assert.equal(await imgs.count(),count);
    for (const img of await imgs.all()) {
      if(simulateOffline)await img.scrollIntoViewIfNeeded();
      const dims=await img.evaluate(async el=>{await el.decode();return [el.naturalWidth,el.naturalHeight,el.src.startsWith('data:image/png;')];});
      assert.deepEqual(dims,simulateOffline?[1440,2048,true]:[512,512,true]);
    }
  };
  await checkOriginals(phone,2);
  await lastDock.scrollIntoViewIfNeeded();
  await snap('art-hd');
  assert.deepEqual(artCalls,['build','plan','image','image']);
  const desk=await browser.newPage({viewport:{width:1130,height:830}});
  desk.setDefaultTimeout(12000);
  await desk.goto(address);
  await resumeCurrentSave(desk);
  const deskDock=desk.locator('#chat .art-dock').last();
  await deskDock.scrollIntoViewIfNeeded();
  await checkOriginals(desk,2);
  assert.equal(await desk.locator('.art-draw-all').count(),1);
  let confirmed=false;
  desk.once('dialog',async d=>{confirmed=d.message().includes('2 张');await d.dismiss();});
  await btn(deskDock,'一键生图').click();
  await desk.waitForFunction(()=>document.hasFocus() || !!document.body);
  await desk.waitForTimeout(200);
  assert(confirmed);
  assert.deepEqual(artCalls,['build','plan','image','image']);
  await btn(deskDock,'获取生图提示词').click();
  await desk.locator('#chat .art-draw').nth(2).waitFor();
  await btn(deskDock,'一键生图').click();
  await deskDock.scrollIntoViewIfNeeded();
  await checkOriginals(desk,3);
  await deskDock.scrollIntoViewIfNeeded();
  await desk.screenshot({path:path.join(out,'art-hd-desktop.png')});
  assert.deepEqual(artCalls,['build','plan','image','image','plan','image']);
  await desk.close();
  console.log('PASS original pixels, two-slot batch, double tap, re-render guard and desktop fill only missing');
  await phone.locator('#chat .art-preview img').last().waitFor({timeout:20000});
  await phone.locator('#chat .art-preview').last().click();
  await phone.locator('dialog.art-dialog img').first().waitFor();
  await snap('art-view');
  await btn(phone,'关闭插图').click();
  await btn(lastDock,'查看生图档案').click();
  await phone.locator('.art-archive .art-card').first().waitFor();
  await snap('art-archive');
  await btn(phone.getByRole('navigation',{name:'主导航'}),'正文').click();
  assert.deepEqual(artCalls,['build','plan','image','image','plan','image']);
  console.log('PASS phone character archive, plan, image and original viewer');
  assert.deepEqual(errors,[]);
  await phone.close();
  phone=await openPhone();
  await phone.goto(origin);
  await phone.getByText('粘贴扫码链接',{exact:true}).click();
  await phone.getByLabel('扫码链接',{exact:true}).fill('https://example.org/#pair='+'F'.repeat(32));
  await btn(phone,'登录').click();
  await phone.getByRole('alert').waitFor();
  await phone.getByLabel('扫码链接',{exact:true}).fill(pair);
  await btn(phone,'登录').click();
  await resumeCurrentSave(phone);
  await phone.close();
  phone=await openPhone();
  await phone.goto(pair);
  await resumeCurrentSave(phone);
  await phone.locator('#chat').getByText('塔灯亮了。',{exact:false}).first().waitFor();
  assert(!phone.url().includes('pair'));
  console.log('PASS red and regular sends use the intended profiles, re-open same slot');
  await btn(pc,'关闭手机访问').click();
} catch(e) {
  if(phone&&!phone.isClosed()) {
    await snap('failure').catch(()=>{});
    console.error('art calls',artCalls); console.error('fixture',await phone.locator('body').innerText().then(s=>s.slice(-200)).catch(()=>''),errors.slice(0,3));
  }
  throw e;
} finally {
  await browser?.close();
  releaseImage.resolve();
  if(desktop) {
    await desktop.channel.call('shutdown').catch(()=>{});
    desktop.channel.close();
    for(let i=0;i<30;i++){
      try{process.kill(desktop.state.pid,0);}catch{break;}
      await delay(100);
    }
  } else await client.close();
  api.closeAllConnections();
  api.close();
  if (path.dirname(fs.realpathSync(home))===fs.realpathSync(os.tmpdir()) && path.basename(home).startsWith('pod-phone-'))
    fs.rmSync(home,{recursive:true,force:true});
}
