// Real installer and MCP transport in a fresh temporary home. Both writing
// platforms use local fixtures. No messages go to a live account.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {chromium} from 'playwright-core';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {seedDemo} from './verify-codex-writer.mjs';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=path.resolve(process.env.POD_TEST_PACKAGE||'.');
const runtime=process.env.POD_TEST_PACKAGE?path.join(root,'runtime','node.exe'):process.execPath;
const {default:actions}=await import(pathToFileURL(path.join(root,'desktop','antigravity.cjs')).href);
const temp=fs.mkdtempSync(path.resolve('data/pod4-agy-'));
const profile=path.join(temp,'profile');
const home=path.join(temp,'测试 桌面');
const port=40100+Math.floor(Math.random()*3200);
fs.mkdirSync(profile,{recursive:true});
const env={...process.env,USERPROFILE:profile,HOME:profile,GEMINI_CLI_HOME:profile,APPDATA:path.join(profile,'settings'),LOCALAPPDATA:path.join(profile,'local'),POD_HOME:home,POD_PORT:String(port)};
const ops=actions.integration({root,home,runtime,port,env});
assert.equal(await ops.current(),null);
const installed=await ops.install();
assert(installed.path.startsWith(profile));
console.log('PASS real strict validation and isolated install',installed.version,installed.skills,installed.mcpServers);
const effective=await ops.install();
assert(effective.path.startsWith(profile));
console.log('PASS update via the Windows connector in',path.basename(temp));
const settings=JSON.parse(fs.readFileSync(path.join(effective.path,'mcp_config.json'),'utf8')).mcpServers.pod;
assert.equal(settings.command,runtime);
assert.equal(settings.args[0],path.join(root,'dist','pod','antigravity-plugin.js'));
assert.equal(settings.env.POD_HOME,home);
assert.equal(settings.env.POD_PORT,String(port));
const stub=path.join(temp,'test-writer.exe');
execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),[
  '/nologo','/codepage:65001','/r:System.Web.Extensions.dll','/out:'+stub,path.resolve('tests/fixtures/pod-probe/Writer.cs')],{windowsHide:true});
const prime=process.argv.includes('--prime');
const defaults=process.argv.includes('--defaults');
const voice=defaults?'third':'first';
const instruction=defaults?'必须以第三人称有限视角创作正文':'必须以第一人称有限视角创作正文';
const sameOrigin=process.argv.includes('--same-origin');
const scriptErrors=[];
if (!prime) {
  const {AntigravityCli}=await import(pathToFileURL(path.join(root,'dist/pod/antigravity-cli.js')).href);
  const probe=new AntigravityCli();
  const previous=process.env.POD_AGY_BIN;
  try {
    process.env.POD_AGY_BIN=stub;
    for (const model of ['test-no-hook','test-truncated','test-context-missing']) {
      await assert.rejects(probe.write(model,undefined,'潮汐钟',()=>{},AbortSignal.timeout(8000)),/未确认完整收到/);
    }
    console.log('PASS refused missing receipt, truncated result and missing context without committing a reply');
  } finally {
    probe.close();
    if (previous===undefined) delete process.env.POD_AGY_BIN; else process.env.POD_AGY_BIN=previous;
  }
}
if (prime) {
  const {TavernStorage}=await import(pathToFileURL(path.join(root,'dist/core/storage.js')).href);
  const {addBuiltin}=await import(pathToFileURL(path.join(root,'dist/pod/builtin.js')).href);
  addBuiltin(new TavernStorage(path.join(home,'Library')),process.env.POD_TEST_PACKAGE?path.join(root,'builtin'):path.resolve('packaging/private'));
} else {
  const dir=path.join(home,'Library');
  seedDemo(dir);
  const {TavernStorage}=await import(pathToFileURL(path.join(root,'dist/core/storage.js')).href);
  const storage=new TavernStorage(dir);
  const card=storage.getCard('lighthouse');
  storage.saveCard({...card,firstMessage:card.firstMessage+'\n<char_info>\n姓名: 巡灯员\n外貌特质: 深色短发\n衣物装饰: 蓝色外套\n</char_info>'});
  storage.saveConfig({readerIllustrationEnabled:true});
}
process.env.POD_HOME=home;
process.env.POD_PORT=String(port);
const {connectCore}=await import(pathToFileURL(path.join(root,'dist/pod/client.js')).href);
const client=new Client({name:'pod-panel-fixture',version:'1.0.0'});
const browser=await chromium.launch({executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
const page=await browser.newPage({viewport:prime?{width:1472,height:1023}:{width:500,height:870}});
const side=await browser.newPage({viewport:{width:1170,height:840}});
for(const p of [page,side]){
  p.setDefaultTimeout(15000);
  if(prime)p.on('console',m=>{
    if(/TavernScriptError|内置资源未能打开|开局数据加载失败|初始化失败/.test(m.text()))scriptErrors.push(m.text().slice(0,160));
  });
  p.on('pageerror',e=>console.log('page error',e.message.slice(0,128)));
  await p.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname==='pod-test.invalid')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><body style="margin:0"></body>'});
    if(u.origin==='http://127.0.0.1:'+port || u.protocol==='data:' || u.protocol==='blob:')return route.continue();
    if(prime && /destined-journey-assistant/.test(u.pathname))scriptErrors.push('Unexpected remote helper request');
    if(prime && (u.hostname==='i.ibb.co' && /Map-.*\.(webp|avif)/.test(u.pathname) ||
        u.hostname==='openseadragon.github.io'))scriptErrors.push('Unexpected remote map resource '+u.pathname);
    return route.abort();
  });
}
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
async function verifyNotice(view) {
  const sign=view.locator('#chat .story-prose b').filter({hasText:'访客入口。'}).first();
  await sign.waitFor({timeout:10000});
  const layout=await sign.evaluate(el=>{
    const next=el.closest('p').nextElementSibling;
    return {
      text:el.innerText,
      lines:new Set([...el.getClientRects()].filter(r=>r.width>0).map(r=>Math.round(r.top))).size,
      bold:next && Number(getComputedStyle(el).fontWeight)>Number(getComputedStyle(next).fontWeight),
      next:next?.innerText,
    };
  });
  assert.deepEqual(layout,{text:'访客入口。\n请在此登记。',lines:2,bold:true,next:'山谷回应第1声。'});
}
async function wait(check,note,timeout=15000){
 for(const until=Date.now()+timeout;Date.now()<until;){
   const result=await check();if(result)return result;
   await delay(130);
 }
 throw Error(note);
}
let core,codex;
const log=path.join(temp,'runs.jsonl');
const runs=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(l=>JSON.parse(l)):[];
const codexRuns=[];
const call=(name,args={})=>client.callTool({name,arguments:args});
try {
  await client.connect(new StdioClientTransport({...settings,cwd:effective.path,
    env:{...env,...settings.env,POD_AGY_BIN:stub,OPENAI_API_KEY:'must-not-reach-the-writer'}}));
  assert.equal((await call('reader_status')).structuredContent.connected,false);
  assert.equal(await connectCore('inspect'),null);
  const {tools}=await client.listTools();
  const detail=tools.find(t=>t.name==='open_reader');
  assert.equal(detail._meta['com.google.antigravity/ui'].entrypoints[0].type,'aux_pane');
  for (const name of ['pod_panel_status','story_app_call','pod_panel_media'])assert.deepEqual(tools.find(t=>t.name===name)._meta.ui.visibility,['app']);
  assert((await call('story_app_call',{action:'story_app_bootstrap',panelKey:'invalid'})).isError);
  const opening=await call('open_reader');
  assert(!opening.isError,opening.content[0]?.text);
  core=await connectCore('desktop');
  assert(core.state.antigravity);
  codex=await connectCore('codex',async(method,input)=>{
    if(method==='writer/models')return {defaultModel:'alternate',models:[{id:'alternate',name:'本地写手',efforts:['low'],defaultEffort:'low'}]};
    if(method==='writer/start')return {id:input.handle,model:'alternate'};
    if(method==='writer/close')return true;
    assert.equal(method,'writer/write');
    assert(input.prompt.includes('潮汐钟'));
    codexRuns.push(input.handle);
    const reply=codexRuns.length===1?'潮水回落。':'港湾的灯亮了。';
    return {text:'<gametxt>'+reply+'</gametxt>',contextTokens:250,contextWindow:131072};
  });
  const {contents}=await client.readResource({uri:detail._meta.ui.resourceUri});
  assert.equal(contents[0].mimeType,'text/html;profile=mcp-app');
  assert(contents[0]._meta.ui.csp.connectDomains.includes('https://i.ibb.co'));
  assert(Buffer.byteLength(contents[0].text)<10*1024*1024);
  await page.goto('http://pod-test.invalid/');
  const events=new Set();let busy=0,maxBusy=0;
  const staleScopes=new Set();
  let stagedMacros;
  await page.exposeFunction('relay',async packet=>{
    assert.equal(packet.method,'tools/call');
    const key=packet.params.arguments.action||packet.params.name;
    if(prime && key==='story_app_stage_director_input'){
      stagedMacros=packet.params.arguments.params?.presetMacros;
    }
    events.add(key);
    busy++;maxBusy=Math.max(busy,maxBusy);
    try{
      const result=await client.callTool(packet.params);
      if(key==='story_app_set_stat_data' && result.isError && result.structuredContent?.stale) {
        const scope=JSON.stringify(packet.params.arguments.params.expected);
        if(staleScopes.has(scope)) scriptErrors.push('Repeated stale update after switching turns');
        staleScopes.add(scope);
      } else if(result.isError)console.log('panel error',key,result.content?.[0]?.text?.slice(0,220));
      if(Buffer.byteLength(JSON.stringify(result))>1024*1024)throw Error('Oversized host result');
      return result;
    }finally{busy--;}
  });
  await page.evaluate(({html,sameOrigin})=>{
    document.body.innerHTML='<iframe style="display:block;width:100vw;height:100vh;border:0" sandbox="allow-scripts"></iframe>';
    const frame=document.querySelector('iframe');
    if(sameOrigin)frame.setAttribute('sandbox','allow-scripts allow-same-origin');
    window.onmessage=async event=>{
      const packet=event.data;
      if(event.source!==frame.contentWindow || packet?.jsonrpc!=='2.0' || packet.id===undefined)return;
      const result=packet.method==='ui/initialize'?{
        protocolVersion:packet.params.protocolVersion,hostInfo:{name:'test-host',version:'1.0.0'},
        hostCapabilities:{serverTools:{}},hostContext:{theme:'dark'},
      }:await window.relay(packet);
      frame.contentWindow?.postMessage({jsonrpc:'2.0',id:packet.id,result},'*');
    };
    frame.srcdoc=html;
  },{html:contents[0].text,sameOrigin});
  const panel=page.frameLocator('iframe');
  await btn(panel,'手机快连').waitFor();
  await wait(()=>events.has('story_app_bootstrap') && events.has('pod_panel_status'),'No panel bootstrap');
  console.log('PASS actual embedded view, private game actions and shared library');
  if(prime) {
    await btn(panel,'开始新游戏').click();
    await btn(panel.getByRole('dialog',{name:'是否进行快速设置？'}),'快速设置').click();
    const guide=panel.getByRole('dialog',{name:'快速设置',exact:true});
    await guide.getByLabel('正文写手',{exact:true}).selectOption('antigravity');
    for(const label of ['写手模式','写手模型','思考强度','写手复用轮数','写手上下文上限'])
      await guide.getByLabel(label,{exact:true}).waitFor();
    assert(!(await guide.innerText()).includes('点击下一步启用'));
    assert.equal(await guide.getByLabel('写手上下文上限',{exact:true}).inputValue(),'200000');
    console.log('PASS Antigravity model and limits visible immediately on setup step 1');
    await btn(guide,'下一步').click();
    for(const id of ['illustration','breakline']){
      await guide.locator('[data-step="'+id+'"]').waitFor();
      await btn(guide,'不开启，跳过').click();
    }
    for(const id of ['daily','style','custom-settings']){
      await guide.locator('[data-step="'+id+'"]').waitFor();
      const helper=sameOrigin?guide:guide.frameLocator('iframe[data-quick-helper]');
      await helper.locator('.content-'+id).waitFor({timeout:12000});
      await guide.locator('[data-preset-state="ready"]').waitFor({timeout:12000});
      if(id==='daily'){
        await page.setViewportSize({width:390,height:770});
        await page.screenshot({path:path.join(temp,'narrow.png')});
        await page.setViewportSize({width:1472,height:1023});
        await page.screenshot({path:path.join(temp,'daily-top.png')});
        const third=helper.locator('.content-daily [data-action=person][data-value=third]');
        assert.equal(await third.getAttribute('aria-pressed'),'true');
        const choice=defaults?third:helper.getByText('第一人称',{exact:true}).first();
        if(!defaults)await choice.click({timeout:4000});
        await guide.locator('[data-preset-state="ready"]').waitFor();
        assert.equal(await choice.getAttribute('aria-pressed'),'true');
        await page.screenshot({path:path.join(temp,'choice.png')});
        await btn(guide,'上一步').click();
        await guide.locator('[data-step="breakline"]').waitFor();
        await btn(guide,'不开启，跳过').click();
        await guide.locator('[data-step="daily"][data-preset-state="ready"]').waitFor();
        assert.equal(await choice.getAttribute('aria-pressed'),'true');
        console.log('PASS return to saved assistant after leaving setup step');
      }
      await page.screenshot({path:path.join(temp,id+'.png')});
      if(id!=='custom-settings')await btn(guide,'下一步').click();
      console.log('PASS embedded preset',id);
    }
    await btn(guide,'完成并开始游戏').click({timeout:4500});
    await guide.waitFor({state:'hidden',timeout:7200});
    assert(events.has('story_app_save_setup_defaults') && events.has('story_app_new_chat_slot'));
    const homeView=panel.frameLocator('.st-opening-body iframe[data-tavern-opening="selection"]');
    await homeView.getByText('最终用户许可协议',{exact:true}).first().waitFor({timeout:10000});
    assert((await homeView.locator('body').innerText()).includes('环境检查'));
    await page.screenshot({path:path.join(temp,'after.png')});
    const launch=panel.locator('#qr--bar').getByRole('button',{name:/预设助手/});
    await launch.click();
    const pop=sameOrigin?panel:panel.frameLocator('iframe[data-pod-prime-open]');
    await pop.locator('.panel-slot .panel').waitFor({timeout:4500});
    await pop.locator('nav [data-tab=daily]').click();
    await pop.locator('.content-daily [data-action=person][data-value='+voice+'][aria-pressed=true]').waitFor({state:'attached',timeout:4300});
    await page.screenshot({path:path.join(temp,'after-pop.png')});
    await pop.locator('.panel [data-action=close]').first().click();
    await panel.locator('iframe[data-pod-prime-open]').waitFor({state:'hidden'});
    console.log('PASS in-game assistant and saved preference');
    await panel.getByTitle('下一个开场白',{exact:true}).click();
    const creator=panel.frameLocator('.st-opening-body iframe[data-tavern-opening="creator"]');
    await creator.getByText('玩家设置',{exact:true}).waitFor({timeout:7200});
    const checkMap=async(view,name)=>{
      for (const [size,width] of [['流畅',4864],['高清',7297],['超清',14594]]) {
        if(size!=='流畅') await view.getByText(name==='status'?size+'地图':size,{exact:true}).first().click();
        const canvas=view.locator('.openseadragon-canvas canvas').first();
        await canvas.waitFor({timeout:18000});
        await wait(async()=>canvas.evaluate(c=>{
          const copy=document.createElement('canvas');copy.width=copy.height=24;
          const ctx=copy.getContext('2d');ctx.drawImage(c,0,0,24,24);
          return new Set(ctx.getImageData(0,0,24,24).data).size>25;
        }),'No visible map tiles in '+size,20000);
        await view.getByText(name==='status'?'查看当前清晰度地图':'查看原图',{exact:true}).first().click();
        const full=panel.locator('.pod-map-view');
        await full.locator('img').waitFor({timeout:35000});
        assert.equal(await full.locator('img').evaluate(i=>i.naturalWidth),width);
        await btn(full,'原始尺寸').click();
        await btn(full,'适合窗口').click();
        await btn(full,'关闭地图').click();
        await full.waitFor({state:'detached'});
      }
      console.log('PASS offline map and full resolution',name);
    };
    await checkMap(creator,'opening');
    await page.screenshot({path:path.join(temp,'creator.png')});
    console.log('PASS embedded creator and player shortcut');
    await panel.getByTitle('上一个开场白',{exact:true}).click();
    await homeView.locator('#app').waitFor({timeout:7200});
    fs.writeFileSync(path.join(temp,'preview'),'1');
    await panel.locator('#send_textarea:enabled').fill('敲响潮汐钟。');
    await panel.locator('#send_but:enabled').click();
    await wait(async()=>runs().length>0,'Prime did not reach writer',16000);
    await panel.locator('.writer-draft .writer-live-preview').filter({hasText:'山谷回应第1声'}).waitFor({timeout:6000});
    assert.equal(await panel.getByText(/落笔构思中|取消等待并恢复输入/).count(),0);
    await panel.locator('.writer-draft .draft-stop').waitFor();
    fs.unlinkSync(path.join(temp,'preview'));
    console.log('PASS live panel preview joins response fragments and shows the stop action');
    assert.equal(new Map(stagedMacros?.values).get('<|人称要求|>'),instruction);
    await wait(async()=>(await panel.locator('#chat').innerText()).includes('山谷回应第1声'),'Missing Prime response');
    // The identical text is visible in the live draft before the first
    // turn exists. Do not open the read-only, previous-floor status widget.
    await panel.locator('.writer-draft').waitFor({state:'hidden'});
    await verifyNotice(panel);
    console.log('PASS Prime regex renders a two-line bold notice and restores normal prose');
    await panel.locator('#send_textarea:enabled').waitFor();
    assert.equal(runs()[0][voice],true);
    assert.equal(runs()[0].actions,true);
    const options=panel.frameLocator('iframe[data-tavern-options]').last();
    await options.locator('#opt-list .opt-btn').first().waitFor({timeout:8000});
    assert.equal(await options.locator('#opt-list .opt-btn').count(),4);
    console.log('PASS action protocol reaches writer and four action options are visible');
    await panel.locator('.status-launcher').click();
    const atlas=panel.frameLocator('.status-dialog .status-frame iframe').first();
    await atlas.locator('#app[data-pod-status=star-atlas] #status-window').waitFor({timeout:10000});
    await atlas.getByText('角色档案',{exact:true}).first().waitFor();
    const hero=atlas.locator('[class*="__heroAvatar--"]').first();
    await wait(()=>hero.locator('img').evaluate(i=>i.complete&&i.naturalWidth>0),'Default hero avatar missing');
    await hero.getByRole('button').click();
    const avatar=atlas.locator('[class*="AvatarActionModal-module__modal--"]').first();
    await avatar.getByText('预设头像',{exact:true}).waitFor();
    for (const [style,number] of [['插画',8],['扁平',10],['像素风',8],['赛璐璐',8]]) {
      await avatar.getByText(style,{exact:true}).click();
      await wait(()=>avatar.locator('img[aria-hidden=true]').evaluateAll((list,count)=>
        list.length === count && list.every(i=>i.complete && i.naturalWidth>0),number),'Preset group failed '+style,8000);
    }
    const sample=avatar.locator('img[aria-hidden=true]').first();
    const selected=await sample.getAttribute('src');
    assert(selected.startsWith('data:image/'));
    await sample.click();
    const restored=()=>hero.locator('img').evaluate((i,src)=>i.src===src && i.complete && i.naturalWidth>0,selected);
    await wait(restored,'Selected preset was not displayed');
    await btn(panel,'关闭状态栏').click();
    await panel.locator('.status-launcher').click();
    await wait(restored,'Selected preset was not restored on reopening');
    console.log('PASS default hero, 34 offline presets, portrait saved and restored');
    await atlas.getByText('地图',{exact:true}).first().click();
    await checkMap(atlas,'status');
    await btn(panel,'关闭状态栏').click();
    await btn(panel.locator('#send_form'),'API设置').click();
    await panel.locator('.reader-menu-api:popover-open .pod-trace-open').click();
    const trace=panel.getByRole('dialog',{name:'反重力本轮收发'});
    await trace.locator('pre').waitFor();
    const rawText=await trace.locator('pre').textContent();
    assert.equal(Buffer.byteLength(rawText),runs()[0].bytes);
    assert.equal(createHash('sha256').update(rawText).digest('base64'),runs()[0].sha256);
    assert((await trace.locator('.trace-detail').innerText()).includes('SessionStart'));
    await trace.locator('summary').click();
    assert((await trace.locator('details').innerText()).includes('POD_CONTEXT_MISSING'));
    await trace.locator('summary').click();
    await page.setViewportSize({width:410,height:775});
    await wait(()=>trace.evaluate(d=>d.scrollWidth<=d.clientWidth+1 &&
      d.querySelector('pre').clientHeight>230),'Trace is clipped in a narrow panel');
    await page.setViewportSize({width:1472,height:1023});
    await trace.getByLabel('查找收发原文').fill(instruction);
    await trace.locator('mark').waitFor();
    await btn(trace,'返回原文').click();
    assert((await trace.locator('pre').textContent()).includes('山谷回应第1声'));
    assert(!(await trace.locator('pre').textContent()).includes('INTERNAL_NOT_STORED'));
    await btn(trace,'关闭本轮收发').click();
    await page.keyboard.press('Escape');
    console.log('PASS actual outgoing hook bytes match the trace, public response only');
    assert.equal(runs()[0].min1500,true);
    assert.equal(runs()[0].leakedTemplate,false);
    assert(runs()[0].bytes>200000 && runs()[0].parts>=10,'Opening must reach the hook in full');
    console.log('PASS full opening',runs()[0].bytes,'bytes in',runs()[0].parts,'steps without raw templates');
    assert.deepEqual(scriptErrors,[]);
    console.log('PASS',voice,'person retained in new save, expanded at send time, present in writer input');
    await side.goto(core.state.url);
    await resumeCurrentSave(side);
    const desktopButton=side.locator('#qr--bar').getByRole('button',{name:/预设助手/});
    await desktopButton.click();
    await side.locator('.destined-root nav [data-tab=daily]').click();
    await side.locator('.content-daily [data-action=person][data-value='+voice+'][aria-pressed=true]').waitFor({state:'attached'});
    await side.locator('.destined-root .panel [data-action=close]').first().click();
    console.log('PASS shared desktop assistant after sidebar write');
    await launch.click();
    await pop.locator('nav [data-tab=daily]').click();
    await pop.locator('.content-daily [data-action=person][data-value=second]').click();
    await pop.locator('.panel .status-saved').filter({hasText:'叙事人称'}).waitFor({timeout:7500});
    const input=pop.locator('.content-daily [data-action="length-number"][data-boundary="minimum"]');
    assert.equal(await input.inputValue(),'1500');
    await input.fill('2111');
    await input.press('Tab');
    await wait(async()=>new Map(stagedMacros?.values).get('<|字数要求|>')==='不少于1500','First macro not captured');
    await delay(900);
    await pop.locator('.panel [data-action=close]').first().click();
    await panel.locator('#send_textarea:enabled').fill('再次敲响潮汐钟。');
    await panel.locator('#send_but:enabled').click();
    await wait(async()=>runs().length===2,'Updated preference did not reach the writer',16000);
    assert.equal(new Map(stagedMacros?.values).get('<|人称要求|>'),'必须以第二人称有限视角创作正文');
    assert.equal(runs()[1].second,true);
    assert.equal(runs()[1].first,false);
    assert.equal(runs()[1].third,false);
    assert.equal(runs()[1].min2111,true);
    assert.equal(runs()[1].min1500,false);
    await wait(async()=>(await side.locator('#chat').innerText()).includes('山谷回应第2声'),'Desktop failed to show the updated reply');
    assert.deepEqual(scriptErrors,[]);
    console.log('PASS next send uses updated preference with no stale narration instructions');
    await desktopButton.click();
    await side.locator('.destined-root nav [data-tab=daily]').click();
    const desktopDaily=side.locator('.content-daily');
    await wait(async()=>await desktopDaily.locator('[data-action=person][aria-pressed=true]').first().getAttribute('data-value')==='second' &&
      await desktopDaily.locator('[data-action=length-number][data-boundary=minimum]').inputValue()==='2111',
      'Already open desktop kept stale preferences',12000);
    await side.locator('.destined-root .panel [data-action=close]').first().click();
    await side.locator('#send_textarea:enabled').fill('从电脑敲响潮汐钟。');
    await side.locator('#send_but:enabled').click();
    await wait(async()=>(await panel.locator('#chat').innerText()).includes('山谷回应第3声'),'Desktop turn missing',16000);
    assert.equal(runs().length,3);
    assert(!runs()[2].first && !runs()[2].min1500);
    assert(runs()[2].fresh ? runs()[2].second && runs()[2].min2111 : runs()[2].id===runs()[1].id);
    assert.deepEqual(scriptErrors,[]);
    console.log('PASS existing desktop receives the sidebar update and does not reapply stale values');
  } else {
  await panel.locator('.welcome-mv').click();
  const video=panel.locator('.welcome-player video');
  await video.waitFor();
  await wait(async()=>video.evaluate(el=>el.readyState>=1 && el.textTracks[0]?.cues?.length>0),'Embedded MV or lyrics failed',90000);
  await btn(panel,'关闭 MV').click();
  console.log('PASS isolated panel streams local video and bilingual captions without a desktop cookie');
  await side.goto(core.state.url);
  await btn(side,'手机快连').click();
  await btn(side,'开启手机访问').click();
  const pixels=await side.getByAltText('手机登录二维码').evaluate(async img=>{
    await img.decode();
    const canvas=document.createElement('canvas');canvas.width=canvas.height=600;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,600,600);
    ctx.drawImage(img,20,20,560,560);
    return [...ctx.getImageData(0,0,600,600).data];
  });
  const {default:decode}=await import('jsqr');
  const pair=decode(Uint8ClampedArray.from(pixels),600,600)?.data;
  assert(pair && new URL(pair).port===String(port+1));
  const phone=await browser.newPage({viewport:{width:390,height:724},isMobile:true,hasTouch:true});
  phone.setDefaultTimeout(13000);
  await phone.route('**/*',route=>new URL(route.request().url()).origin===new URL(pair).origin?route.continue():route.abort());
  await phone.goto(pair);
  await resumeCurrentSave(phone);
  await side.reload();
  await resumeCurrentSave(side);
  await resumeCurrentSave(panel);
  // The Codex plugin opens the shared reader URL in its right pane. Keep a
  // separate browser context for each surface, without sharing cookies.
  const [codexPane,web]=await Promise.all([480,1350].map(async width=>{
    const view=await browser.newPage({viewport:{width,height:840}});
    await view.route('**/*',route=>new URL(route.request().url()).origin===new URL(core.state.url).origin?route.continue():route.abort());
    await view.goto(core.state.url);
    await resumeCurrentSave(view);
    return view;
  }));
  const surfaces={desktop:side,antigravity:panel,phone,codex:codexPane,web};
  for (const view of Object.values(surfaces)) {
    const action=view.locator('#chat .story-character-card .pod-sheet-action');
    await action.filter({hasText:'生图 · 未建档'}).waitFor();
    assert.match(await action.innerText(),/生图建档/);
    assert.equal(await action.count(),1);
    assert.ok(await action.isEnabled());
  }
  console.log('PASS per-character archive status in AGY, desktop and phone on a fresh opening');
  await btn(codexPane.locator('#send_form'),'API设置').click();
  const cm=codexPane.locator('.reader-menu-api:popover-open');
  await cm.getByLabel('当前写手').selectOption('antigravity');
  await wait(async()=>await cm.getByLabel('当前写手').inputValue()==='antigravity','AGY unavailable in the Codex pane');
  await codexPane.keyboard.press('Escape');
  await btn(side.locator('#send_form'),'API设置').click();
  const menu=side.locator('.reader-menu-api:popover-open');
  await wait(async()=>await menu.getByLabel('当前写手').inputValue()==='antigravity','Desktop missed the Codex pane selection');
  await btn(menu,'正文写手').click();
  const model=menu.getByLabel('写手模型',{exact:true});
  const effort=menu.getByLabel('思考强度',{exact:true});
  await model.selectOption('test-a');
  await wait(async()=>await model.inputValue()==='test-a','Model missing');
  assert.equal(await model.locator('option').count(),3);
  await effort.selectOption('high');
  await wait(async()=>await effort.inputValue()==='high','Effort missing');
  await side.keyboard.press('Escape');
  const send=async(p,i,reply='山谷回应第'+i+'声。')=>{
    await p.locator('#send_textarea:enabled').fill('第'+i+'次敲响潮汐钟。');
    await p.locator('#send_but:enabled').click();
    await Promise.all(Object.entries(surfaces).map(([name,view])=>wait(
      async()=>(await view.locator('#chat').innerText()).includes(reply),'Missing floor '+i+' on '+name)));
  };
  await btn(phone,'更多工具').click();
  await btn(phone.locator('.phone-tools'),'API设置').click();
  const mobile=phone.locator('.reader-menu-api:popover-open');
  await wait(async()=>await mobile.getByLabel('当前写手').inputValue()==='antigravity','Phone not synchronized');
  await wait(async()=>await mobile.getByLabel('思考强度').inputValue()==='high','Missing phone effort');
  await phone.keyboard.press('Escape');
  await phone.keyboard.press('Escape');
  await send(side,1);
  for(const view of [panel,side,phone])await verifyNotice(view);
  console.log('PASS inline notice in the AGY panel, desktop and paired phone');
  const typeDialog=panel.getByRole('dialog',{name:'字体与配色'});
  await btn(panel.getByRole('navigation',{name:'主导航'}),'字体').click();
  await typeDialog.getByLabel('正文字体',{exact:true}).selectOption('notosanssc');
  await typeDialog.getByLabel('正文字号',{exact:true}).fill('19');
  await wait(()=>typeDialog.evaluate(()=>[...document.fonts].some(f=>f.family==='POD-notosanssc' && f.status==='loaded')),
    'Reader font did not arrive over the embedded panel bridge',30000);
  assert.equal(await panel.locator('#chat .story-prose b').first().evaluate(el=>getComputedStyle(el).fontSize),'19px');
  await btn(typeDialog,'取消').click();
  console.log('PASS offline font transfer and preview over the isolated AGY panel');
  await send(panel,2);
  assert.equal(runs().length,2);
  assert.equal(runs()[0].id,runs()[1].id);
  assert(runs()[0].rules && !runs()[1].rules);
  assert.equal(runs()[1].model,'test-a-high');
  console.log('PASS desktop → AGY and panel → same writer, selected strength, delta only');
  await btn(panel.locator('#send_form'),'API设置').click();
  const pm=panel.locator('.reader-menu-api:popover-open');
  await btn(pm,'正文写手').click();
  const mode=pm.getByLabel('写手模式',{exact:true});
  await mode.selectOption('fresh');
  await wait(async()=>await mode.inputValue()==='fresh','Fresh mode unavailable');
  await page.keyboard.press('Escape');
  await send(codexPane,3);
  assert.equal(runs().length,3);
  assert.equal(codexRuns.length,0);
  await send(phone,4);
  assert(runs()[2].fresh && runs()[3].fresh && runs()[2].id!==runs()[3].id);
  await btn(panel.locator('#send_form'),'API设置').click();
  await pm.getByLabel('当前写手').selectOption('codex');
  await wait(async()=>await pm.getByLabel('当前写手').inputValue()==='codex','Codex unavailable');
  await page.keyboard.press('Escape');
  await send(panel,5,'潮水回落。');
  assert.equal(codexRuns.length,1);
  await send(web,6,'港湾的灯亮了。');
  assert.equal(codexRuns.length,2);
  console.log('PASS Codex pane → AGY, phone → AGY, AGY pane → Codex and web → Codex on all five surfaces');
  assert.equal(runs().length,4);
  assert(maxBusy<=4);
  assert(!JSON.stringify(await side.locator('#chat').innerText()).includes('INTERNAL_NOT_STORED'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'Library/sessions/default.json'),'utf8')).turnCount,6);
  console.log('PASS fresh writers, exactly six saved floors, no automatic game sends');
  }
} catch(error) {
  if(prime)for(const fr of page.frames())console.log('frame',fr.url().slice(0,60),await fr.evaluate(()=>({
    helper:!!window.__TAVERN_SCRIPT_REGISTRY__,hosts:document.querySelectorAll('[data-script-id]').length,
    local:!!window.__podLocalHelperRoot, prime:!!window.__destinedJourneyAssistant,
    launch:[...document.querySelectorAll('*')].filter(e=>e.shadowRoot).map(e=>[e.tagName,e.id,e.shadowRoot?.querySelector('button')?.getAttribute('aria-label')]).slice(0,4),
    name:window.name.slice(0,30),parent:(()=>{try{return !!parent.document;}catch{return false;}})()
  })).catch(()=>false));
  console.log('isolated directory',temp,'writer calls',runs().length);
  for(const [name,p] of [['panel',page],['browser',side]]){
    await p.screenshot({path:path.join(temp,name+'.png')}).catch(()=>{});
    const frame=p.frames()[1]||p.mainFrame();
    const value=await frame.locator('body').innerText({timeout:1200}).catch(()=>'');
    console.log(name,value.slice(-230));
  }
  throw error;
} finally {
  await browser.close();
  await client.close();
  codex?.channel.close();
  if(core?.channel.open)await core.channel.call('shutdown').catch(()=>{});
  core?.channel.close();
  await ops.remove();
  assert.equal(await ops.current(),null);
  console.log('PASS isolated Antigravity removal');
}
