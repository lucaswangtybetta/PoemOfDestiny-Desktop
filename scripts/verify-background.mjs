import { _electron, chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {resumeCurrentSave} from './verify-codex-entry.mjs';

const btn=(page,name)=>page.getByRole('button',{name,exact:true});
async function wait(test,note,timeout=14000){
  for(const end=Date.now()+timeout;Date.now()<end;){
    const value=await test();
    if(value)return value;
    await delay(125);
  }
  throw Error(note);
}
export async function background({root,env,call,home,worker,fixture}) {
  const web=await call('story_open_reader',{open:false});
  const address=web.structuredContent.url;
  const executablePath=path.resolve(root,'../..','PoemOfDestiny.exe');
  const electron=await _electron.launch({executablePath,args:['--start-minimized','--no-proxy-server'],env,timeout:28000});
  const browser=await chromium.launch({executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p)),args:['--no-proxy-server']});
  const side=await browser.newPage({viewport:{width:470,height:820}});
  const phone=await browser.newPage({viewport:{width:390,height:760},isMobile:true,hasTouch:true});
  const child=electron.process();
  const desktop=await electron.firstWindow();
  try {
    for (const p of [side,phone,desktop]) p.setDefaultTimeout(13000);
    await btn(desktop,'手机快连').waitFor();
    await side.goto(address);
    await resumeCurrentSave(side);
    await btn(side.locator('#send_form'),'API设置').click();
    const menu=side.locator('.reader-menu-api:popover-open');
    await menu.getByLabel('当前写手').selectOption('codex');
    await wait(async()=>await menu.getByLabel('当前写手').inputValue()==='codex','No writer');
    await btn(menu,'正文写手').click();
    const model = fixture?await wait(async()=>menu.getByLabel('写手模型',{exact:true}).evaluate(el=>{
      const options=Array.from(el.options).filter(x=>!x.disabled&&x.value).map(x=>x.value);
      return options.find(value=>value==='gpt-5.4')||options.find(value=>value.startsWith('gpt-5'))||options[0];
    }),'Codex model catalog unavailable'):'alternate';
    let effort;
    if(fixture) console.log('Native writer selection',model);
    await menu.getByLabel('写手模型',{exact:true}).selectOption(model);
    await wait(async()=>await menu.getByLabel('写手模型',{exact:true}).inputValue()===model,'Only the local provider is permitted');
    if(fixture) {
      effort=await wait(async()=>menu.getByLabel('思考强度',{exact:true}).evaluate(el=>{
        const options=Array.from(el.options).filter(x=>!x.disabled&&x.value).map(x=>x.value);
        return options.find(value=>value==='low')||options[0];
      }),'No effort option found');
      await menu.getByLabel('思考强度',{exact:true}).selectOption(effort);
      await wait(async()=>await menu.getByLabel('思考强度',{exact:true}).inputValue()===effort,'Effort not applied');
    }
    await side.keyboard.press('Escape');
    await side.reload();
    await btn(side,'手机快连').click();
    await btn(side,'开启手机访问').click();
    const photo=await side.getByAltText('手机登录二维码').evaluate(async img=>{
      await img.decode(); const c=document.createElement('canvas'); c.width=c.height=600;
      const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,600,600);g.drawImage(img,20,20,560,560);
      return [...g.getImageData(0,0,600,600).data];
    });
    const {default:decode}=await import('jsqr');
    const qr=decode(Uint8ClampedArray.from(photo),600,600)?.data;
    assert(qr && new URL(qr).port===String(Number(env.POD_PORT)+1));
    await phone.goto(qr);
    await resumeCurrentSave(phone);
    await side.reload();
    await resumeCurrentSave(side);
    const click=async(loc)=>loc.evaluate(button=>button.click());
    const resume=async()=>{
      await click(desktop.getByRole('navigation',{name:'游戏菜单'}).getByRole('button',{name:'继续游戏'}));
      await click(desktop.getByRole('group',{name:'存档列表'}).getByRole('button',{name:/当前$/}));
      await desktop.locator('#send_textarea').waitFor({state:'attached'});
    };
    await resume();
    const minimized=()=>electron.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];return win.isMinimized()||!win.isVisible();});
    if(!await minimized())await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize());
    await wait(minimized,'Could not minimize the desktop',5000);
    const runs=()=>fixture?fixture.calls:fs.existsSync(path.join(worker,'runs.jsonl'))?
      fs.readFileSync(path.join(worker,'runs.jsonl'),'utf8').trim().split('\n').map(row=>JSON.parse(row)):[];
    const send=async(page,index)=>{
      const value='第'+index+'次敲响潮汐钟。';
      await page.locator('#send_textarea:enabled').fill(value);
      await click(page.locator('#send_but:enabled'));
      const run=await wait(()=>runs()[index-1],'writer not reached');
      assert.equal(run.model,model);
      if(fixture){
        assert.equal(run.effort,effort);
        assert.equal(run.tools,0);
        assert(run.input.includes(value));
      }
      const reply='潮汐钟回荡了'+index+'次。';
      if(!fixture) fs.writeFileSync(path.join(worker,run.turnId+'.reply'),'<gametxt>'+reply+'</gametxt><summary>'+reply+'</summary>');
      for(const view of [phone,side,desktop]) {
        await wait(async()=>(await view.locator('#chat').innerText()).includes(reply),'missing floor at '+index);
      }
      assert.equal(runs().length,index);
      return run;
    };
    const first=await send(side,1);
    const start=Date.now();
    const minutes=process.argv.includes('--ten-minutes')?10:0;
    console.log('PASS background rehearsal started, real plugin host, minimized desktop, paired phone, local writer only.',new Date(start).toISOString());
    await delay(minutes*60000+1000);
    assert(await minimized());
    const state=(await call('story_reader_status',{})).structuredContent;
    assert(state.connected && state.desktop && state.phone && !state.writing);
    assert.equal(runs().length,1);
    for(const [i,view] of [desktop,phone,side].entries()){
      const next=await send(view,i+2);
      if(fixture)assert(next.input.includes('潮汐钟回荡了1次。'));
      else{
        assert.equal(next.threadId,first.threadId);
        assert.equal(next.round,i+2);
      }
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(home,'Library','sessions','default.json'),'utf8')).turnCount,4);
    console.log('PASS',Math.floor((Date.now()-start)/1000),'seconds, three new actions, same retained writer, four floors total');
    await phone.reload();
    await resumeCurrentSave(phone);
    await phone.getByText('潮汐钟回荡了4次。',{exact:false}).first().waitFor();
    console.log('PASS paired phone reconnection');
    await electron.evaluate(({BrowserWindow,dialog})=>{
      dialog.showMessageBox=async()=>({response:1});
      BrowserWindow.getAllWindows()[0].close();
    }).catch(()=>{});
    await wait(()=>child.exitCode!==null,'Title-bar close left the desktop in the tray',6000);
    await phone.reload();
    await resumeCurrentSave(phone);
    await phone.getByText('潮汐钟回荡了4次。',{exact:false}).first().waitFor();
    const afterClose=(await call('story_reader_status',{})).structuredContent;
    assert(afterClose.connected && afterClose.phone);
    console.log('PASS X exits desktop while the connected phone and plugin keep the shared game');
  } finally {
    await browser.close();
    if(child.exitCode===null)await electron.close();
  }
}
