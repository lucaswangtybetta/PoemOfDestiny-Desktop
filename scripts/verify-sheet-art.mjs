// Use only the distributed blank card, synthetic turns and a separate pair of ports.
import fs from 'node:fs';
import http from 'node:http';
import {once} from 'node:events';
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
const out=path.resolve('artifacts/verification/pod-preview-11');fs.mkdirSync(out,{recursive:true});
const home=fs.mkdtempSync(path.resolve('data/sheet-test-'));
process.env.POD_HOME=home;
process.env.POD_PORT=String(55500+Math.floor(Math.random()*3000));
const dir=path.join(home,'Library');
const assets=process.env.POD_TEST_PACKAGE?path.join(root,'builtin'):path.resolve('packaging/private');
const store=new TavernStorage(dir);
addBuiltin(store,assets);
store.saveConfig({readerIllustrationEnabled:true});
const key=getActiveStoryKey(store.getConfig());
const log=new StoryLogStore(dir);
const sheet=(name,hair,coat)=>['<char_info>','姓名: '+name,'等级: 4','种族: 兽族-兽耳种','身份: 金谷城自由民','职业: 斥候 / 冒险者','生命层级: 第一层级','属性:','  力量: 3','  敏捷: 7','  体质: 4','  智力: 2','  精神: 3','资源:','  HP: 419','  SP: 500','  MP: 250','性格: 沉稳细心，行事果断。','外貌特质: '+hair,'喜爱: 听海浪声。','衣物装饰: '+coat,'背景故事: 常驻港口。','</char_info>'].join('\n');
const first=sheet('茜安','栗色短发，绿色眼睛。','青色披肩。');
const other=sheet('柯琳','金色长发，蓝色眼睛。','白色斗篷。');
log.appendTurn(key,{userMessage:'拜访',narrative:'<gametxt>沿着海边前行。\n'+first+'\n\n'+other+'\n</gametxt>'});
const session=store.getSession('default');session.statData={世界:{地点:'港口'},主角:{姓名:'旅人',等级:10},关系列表:{'柯琳·西尔维娅·远行者':{等级:5,种族:'人类',外貌:'远行者'}}};session.turnCount=1;
const helper=store.getCard(store.getConfig().activeCardId).tavernHelperScripts.find(s=>s.name.includes('角色管理库'));
const picture='https://img.baibai.cv/f/pod-fixture/pod.png';
session.scopedVariables={chatByStoryKey:{[key]:{char_info:{profiles:{柯琳:{url:picture}}}}},scriptByStoryKey:{[key]:{[helper.id]:{char_info_runtime:{settings:{collapseModeEnabled:true}}}}}};
store.saveSession(session);
const exe=process.env.POD_TEST_PACKAGE?path.join(root,'runtime/node.exe'):process.execPath;
const viewer=process.env.POD_TEST_CHARINFO;
const calls=[];
const release=Promise.withResolvers();
const api=http.createServer(async (req,res)=>{
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const data=JSON.parse(Buffer.concat(chunks));
  calls.push({model:data.model,auth:req.headers.authorization,body:JSON.stringify(data.messages)});
  const count=calls.length;
  if(count===1)await release.promise;
  const name=count===4?'柯琳·西尔维娅·远行者':count===2?'错误对象':'茜安';
  const hair=count===3?'short wavy hair':'short brown hair';
  const content='<角色设计>\n<人物>\n中文名称：'+name+'\n角色特征：'+hair+'\n五官外貌：green eyes\n</人物>\n'+
    '<服装>\n中文名称：披肩\n归属人：'+name+'\n上半身：blue shawl\n</服装>\n</角色设计>';
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content}}]}));
});
api.listen(0,'127.0.0.1');
await once(api,'listening');
fs.mkdirSync(path.join(home,'data'),{recursive:true});
const plannerProvider={baseUrl:'http://127.0.0.1:'+api.address().port+'/v1',model:'fixture-plan',apiKey:'fixture-only'};
fs.writeFileSync(path.join(home,'data','app_meta.json'),JSON.stringify({settings:{imageGen:{channel:'comfyui',plannerProvider}}}));
const link=await ensureCore('desktop',exe);
const browser=await chromium.launch({headless:true,executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const pc=await browser.newPage({viewport:{width:1240,height:820}});
const phone=await browser.newPage({viewport:{width:390,height:780},isMobile:true,hasTouch:true});
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const errors=[];
const card=(page,i=0)=>page.locator('#chat .story-character-card').nth(i);
const action=(p,i=0)=>card(p,i).locator('.pod-sheet-action');
async function position(p,i=0) {
  if(viewer)await card(p,i).locator(i?'h1.illustrated-name:visible':'h1.char-name').first().waitFor();
  const area=await p.locator('#chat').boundingBox();
  await p.mouse.move(area.x+area.width/2,area.y+area.height/2);
  await p.mouse.wheel(0,i?80:-80);
  await p.waitForTimeout(120);
  await card(p,i).evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
  await action(p,i).waitFor();
  await p.waitForTimeout(330);
  // A late image load can finish the reader's initial scroll to the last
  // card after the first geometry pass. Bring the requested button into view.
  if(p.viewportSize().height<510 || !await action(p,i).evaluate(el=>{
    const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })) {
    await action(p,i).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await p.waitForTimeout(250);
  }
  const result=await card(p,i).evaluate(el=>{
    const title=[...el.querySelectorAll('h1.char-name, h1.illustrated-name, .compact-character-name')].find(n=>n.offsetWidth)??el.querySelector('header strong');
    const b=el.querySelector('.pod-sheet-action'), rect=b.getBoundingClientRect(),n=title.getBoundingClientRect();
    return {count:el.querySelectorAll('.pod-sheet-action').length,name:title.textContent,text:b.textContent,
      right:rect.x>=n.right-1,level:rect.top<n.bottom&&rect.bottom>n.top,
      fits:[...b.children].every(child=>{
        const r=child.getBoundingClientRect();
        return r.left>=rect.left&&r.right<=rect.right&&child.scrollWidth<=child.clientWidth+1;
      }),
      visible:rect.right<=innerWidth&&rect.height>=36&&b.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),
      bounds:[rect.x,rect.y,rect.height],inside:rect.right<=el.getBoundingClientRect().right+1};
  });
  console.log(p.viewportSize().width,JSON.stringify(result));
  assert.equal(result.count,1);
  assert.equal(result.name,i?'柯琳':'茜安');
  assert.ok(result.visible&&result.inside&&result.right&&result.level&&result.fits);
  assert.match(result.text,/^(?:重新)?生图建档/);
}
async function route(p) {
  p.setDefaultTimeout(13000);
  p.on('pageerror',e=>errors.push(e.message.slice(0,110)));
  await installSilentMedia(p.context());
  await p.route('**/*',r=>{
    const url=r.request().url();
    if(url===picture)return r.fulfill({path:'plugin/assets/pod/pod-192.png',contentType:'image/png',headers:{'Access-Control-Allow-Origin':'*'}});
    if(/^https?:\/\/(?:localhost|127\.0\.0\.1|192\.168\.|10\.|172\.)/.test(url))return r.fallback();
    // The optional original 0.3.7 viewer and its ESM dependencies are served
    // from a local fixture cache. The built-in fallback needs no downloads.
    const npm=/^https:\/\/testingcf\.jsdelivr\.net\/npm\/([@a-zA-Z0-9_/.+-]+)\/\+esm/.exec(url);
    const asset=url.includes('/char_info_viewer_runtime/index.js')?'viewer-0.3.7.js':
      npm?npm[1].replaceAll('/','_')+'.js':null;
    if(viewer&&asset&&fs.existsSync(path.join(viewer,asset)))
      return r.fulfill({path:path.join(viewer,asset),contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}});
    return r.abort();
  });
}
const state=(p,text,i=0)=>action(p,i).filter({hasText:text}).waitFor();
const shot=async(p,name)=>p.screenshot({path:path.join(out,'sheet-'+name+(viewer?'':'-local')+'.png')});
try{
  await route(pc);await route(phone);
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
  await position(pc);await state(pc,'生图 · 未建档');await shot(pc,'before');
  assert.equal(calls.length,0);
  await action(pc).evaluate(el=>{el.click();el.click();});
  await state(pc,'生图建档中');
  assert.ok(await action(pc).isDisabled());
  await phone.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await position(phone);await state(phone,'生图建档中');
  assert.equal(calls.length,1);
  assert.equal(calls[0].auth,'Bearer fixture-only');
  assert.equal(calls[0].model,'fixture-plan');
  assert.match(calls[0].body,/栗色短发/);assert.match(calls[0].body,/青色披肩/);
  assert.doesNotMatch(calls[0].body,/柯琳|金色长发|白色斗篷|沿着海边/);
  release.resolve();
  await state(phone,'生图 · 已建档');await state(pc,'重新生图建档');
  assert.equal(await action(pc).getAttribute('data-archive'),'local');
  await position(pc);await shot(pc,'after');
  await position(phone);await shot(phone,'phone');
  await position(phone,1);await state(phone,'生图 · 未建档',1);await shot(phone,'illustrated');
  await position(phone);await action(phone).tap();
  const note=card(phone).locator('.pod-sheet-note');
  await note.filter({hasText:'已保留原有生图档案'}).waitFor();
  assert.equal(await action(phone).getAttribute('data-archive'),'local');
  assert.equal(calls.length,2);
  await shot(phone,'failed');
  await action(phone).tap();
  await note.waitFor({state:'hidden'});
  await state(phone,'重新生图建档');
  assert.equal(calls.length,3);
  await pc.reload();await resumeCurrentSave(pc);
  await position(pc);await state(pc,'生图 · 已建档');await state(pc,'重新生图建档');
  await position(pc,1);await state(pc,'生图 · 未建档',1);
  if(viewer) {
    await position(pc);
    await card(pc).locator('button[title="收起"]').first().click();
    await card(pc).locator('.compact-character-name').waitFor();
    await shot(pc,'compact');
    assert.equal(await card(pc).locator('.compact-character-card .pod-sheet-action').count(),0);
    assert.equal(await card(pc).locator('.pod-sheet-action').count(),1);
    await card(pc).locator('.compact-character-card').click();
    await position(pc);await state(pc,'生图 · 已建档');
  }
  await phone.setViewportSize({width:844,height:390});
  await position(phone);
  await position(phone,1);
  if(viewer){
    await pc.setViewportSize({width:470,height:795});
    await position(pc,1);
    await pc.setViewportSize({width:1240,height:820});
    await position(pc,1);
  }
  for(const width of [320,360,430]){
    await phone.setViewportSize({width,height:782});
    await position(phone);await shot(phone,'phone-'+width);
  }
  if(viewer) {
    await pc.locator('#qr--bar').getByRole('button',{name:'打开当前角色列表'}).click();
    const detail=pc.locator('.char-info-library-viewer');
    const longName='柯琳·西尔维娅·远行者';
    const row=pc.locator('.char-info-library-list > button').filter({hasText:longName});
    await row.click();
    const button=detail.locator('.pod-sheet-action');
    await button.filter({hasText:'生图 · 未建档'}).waitFor();
    const listAction=pc.locator('.char-info-library-list .art-profile-cell button').first();
    await listAction.filter({hasText:'生图建档'}).waitFor();
    assert.equal(await listAction.textContent(),'生图建档');
    assert.equal(await button.count(),1);
    assert.equal(await detail.locator('h1.char-name').textContent(),longName);
    const nameRect=await detail.locator('h1.char-name').boundingBox();
    const rect=await button.boundingBox();
    assert.ok(rect.x>=nameRect.x+nameRect.width-1&&rect.y<nameRect.y+nameRect.height);
    await shot(pc,'library');
    await button.click();
    await button.filter({hasText:'重新生图建档'}).waitFor();
    await listAction.filter({hasText:'重新生图建档'}).waitFor();
    assert.equal(await listAction.textContent(),'重新生图建档');
    assert.ok(await listAction.evaluate(b=>b.scrollWidth<=b.clientWidth+1));
    assert.ok(!(await listAction.getAttribute('aria-label')).includes('生图生图'));
    await shot(pc,'library-after');
    assert.equal(calls.length,4);
    assert.match(calls[3].body,/柯琳·西尔维娅·远行者/);
    assert.doesNotMatch(calls[3].body,/茜安|栗色短发/);
    await pc.getByRole('button',{name:'关闭角色资料库',exact:true}).click();
    await detail.waitFor({state:'hidden'});
  }
  assert.equal(calls.length,viewer?4:3);
  assert.deepEqual(errors,[]);
  console.log('PASS  saved sheet, phone pairing, single build, duplicate prevention, wrong identity, retry, reload, second character');
} catch(e) {
  for(const [name,p] of [['pc',pc],['mobile',phone]]){
    await shot(p,'error-'+name).catch(()=>{});
    console.log(name,await p.locator('.pod-sheet-action,.pod-sheet-note').evaluateAll(l=>l.map(n=>[n.parentElement.className,n.textContent])).catch(()=>[]));
  }
  console.log('errors',errors,'requests',calls.length);
  throw e;
} finally {
  release.resolve();
  await browser.close();await link.channel.call('shutdown').catch(()=>{});link.channel.close();api.close();
}
