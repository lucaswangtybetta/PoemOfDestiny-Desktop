// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {TavernStorage} from '../dist/core/storage.js';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {StoryLogStore,getActiveStoryKey} from '../dist/core/story-log.js';

export function seedDemo(data) {
  const store = new TavernStorage(data);
  store.saveCard({
    id:'lighthouse',name:'守塔人',description:'海边的守塔人和旅人。有问必答，每楼只写一句十字以内的中文短句。',
    personality:'沉静',scenario:'傍晚，海边。', firstMessage:'夜幕将至。',messageExample:'',systemPrompt:'',
    postHistoryInstructions:'每楼只写一行极短正文。',creatorNotes:'',tags:[],importedAt:new Date().toISOString(),
  });
  store.saveConfig({enabled:true,activeCardId:'lighthouse',userName:'旅人',autoCheckUpdates:false,
    directorMode:false, statelessPerTurn:false, writerLeaseMaxTurns:8});
}

export async function openWriterMenu(page) {
  const trigger = page.locator('#send_form').getByRole('button',{name:'API设置',exact:true});
  assert.equal(await trigger.innerText(),'API设置');
  await trigger.click();
  const picker = page.locator('.reader-menu-api');
  await picker.getByRole('button',{name:'生图 API',exact:true}).waitFor();
  await picker.getByRole('button',{name:'正文写手',exact:true}).click();
  return picker;
}

export async function chooseMode(page, fresh) {
  const picker = await openWriterMenu(page);
  await picker.getByLabel('正文写手',{exact:true}).selectOption('codex');
  const select = picker.getByLabel('写手模式',{exact:true});
  await select.selectOption(fresh ? 'fresh' : 'reuse');
  await page.waitForFunction(mode => {
    const select = document.querySelector('.reader-menu-api select[aria-label="写手模式"]');
    return select && !select.disabled && select.value === mode;
  },fresh ? 'fresh' : 'reuse');
  await page.keyboard.press('Escape');
}

async function chooseWriter(page, {model, effort, expectedEffort}) {
  const picker=await openWriterMenu(page);
  await picker.getByLabel('正文写手',{exact:true}).selectOption('codex');
  const modelBox=picker.getByLabel('写手模型',{exact:true});
  const effortBox=picker.getByLabel('思考强度',{exact:true});
  const waitFor = async (label, value) => page.waitForFunction(([label,value]) => {
    const select = document.querySelector('.reader-menu-api select[aria-label="'+label+'"]');
    return select && !select.disabled && (value === undefined || select.value===value);
  }, [label,value]);
  await waitFor('写手模型');
  if (model!==undefined) {
    await modelBox.selectOption(model);
    await waitFor('写手模型',model);
  }
  if (expectedEffort) await waitFor('思考强度',expectedEffort);
  if (effort) {
    await effortBox.selectOption(effort);
    await waitFor('思考强度',effort);
  }
  const chosen = {model:await modelBox.inputValue(),effort:await effortBox.inputValue(),
    options:await modelBox.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),
    levels:await effortBox.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value))};
  await page.keyboard.press('Escape');
  return chosen;
}

export async function liveTest(page,data,state) {
  const store = new TavernStorage(data);
  const log = new StoryLogStore(data);
  const key = getActiveStoryKey(store.getConfig());
  const send = async (msg, index) => {
    await page.locator('#send_textarea').fill(msg);
    if (index%2) await page.locator('#send_but:enabled').click();
    else await page.locator('#send_textarea').press('Enter');
    const status = page.locator('#send_form .composer-status');
    await page.waitForFunction(() => ['writing','starting','saving','failed'].includes(
      document.querySelector('#send_form .composer-status')?.dataset.writerState));
    await page.waitForFunction(() => ['complete','failed'].includes(
      document.querySelector('#send_form .composer-status')?.dataset.writerState),null,{timeout:180000});
    if (await status.getAttribute('data-writer-state') === 'failed') {
      throw Error((await page.locator('#chat [data-writer-phase=failed]').textContent())?.slice(0,210));
    }
    const id = await status.getAttribute('data-writer-id');
    const reused = await status.getAttribute('data-writer-reused') === 'true';
    const round = Number(await status.getAttribute('data-writer-round'));
    const saved = log.readTurns(key);
    assert.equal(saved.length,index);
    assert.equal(saved.at(-1).userMessage,msg);
    assert(saved.at(-1).narrative.trim());
    assert(id && id.length === 8);
    assert.equal((await state()).pendingInput,null);
    await page.locator('#send_but:enabled').waitFor();
    await page.locator('#chat .mes[is_user=false] .story-prose').last().waitFor();
    console.log('PASS  Live writer',id,'round',round,'reused',reused,'floor',index,'length',saved.at(-1).narrative.length);
    return {id,round,reused};
  };
  const a = await send('远方那座白色的灯塔名叫青柏。请只写一句话。',1);
  await page.reload({waitUntil:'domcontentloaded'});
  await resumeCurrentSave(page);
  // Exercise a real per-turn override on the retained thread using the small synthetic story.
  const available = await chooseWriter(page,{});
  const alternate = available.options.find(id => id && id !== available.model && /luna|mini/i.test(id));
  if (alternate) {
    const picker = await chooseWriter(page,{model:alternate});
    const effort = picker.levels.includes('medium') ? 'medium' : picker.levels[0];
    if (effort) await chooseWriter(page,{effort});
    console.log('PASS  Live model picker', alternate, effort);
  }
  const b = await send('那座灯塔叫什么名字？只回它的名字。',2);
  assert.equal(a.id,b.id);
  assert.equal(b.round,2);
  assert(b.reused);
  assert(log.readTurns(key)[1].narrative.includes('青柏'));
  await chooseMode(page,true);
  const c = await send('海风来了。请用不超过十个字写此刻的景象。',3);
  const d = await send('灯亮了。请再写十个字以内的夜景。',4);
  assert.equal(new Set([a.id,c.id,d.id]).size,3);
  assert(!c.reused && !d.reused && c.round===1 && d.round===1);
  console.log('PASS  Click, Enter, reload, same-thread recall and consecutive fresh writers');
}

export async function runInfo(page, data, n) {
  const file = path.join(data,'runs.jsonl');
  for(let i=0;i<200;i++) {
    if (fs.existsSync(file)) {
      const line = fs.readFileSync(file,'utf8').trim().split('\n')[n-1];
      if (line) {
        const run = JSON.parse(line);
        assert(run.action, 'Writer did not receive the current player input');
        return run;
      }
    }
    await page.waitForTimeout(75);
  }
  const status = await page.locator('#chat [data-writer-phase]').first().textContent({timeout:2000}).catch(()=>null);
  throw Error('No writer request #'+n+' '+status);
}

export async function testDispatch(page, data, submit, state) {
  // Exercise a real field for a card with its own MVU schema, including
  // the value that must reach the next prompt after changing models.
  const hasWorld = typeof (await state()).statData?.['世界']?.['地点']==='string';
  const value = n=>hasWorld ? '验收石桥第'+n+'段' : n;
  const read = data=>hasWorld ? data.statData?.['世界']?.['地点'] : data.statData.writer_fixture;
  const checkRecord = async n => {
    const floor = page.locator('#chat .astrolabe-floor').filter({hasText:'旅人举起第'+n+'盏灯。'}).last();
    const toggle = floor.getByRole('button',{name:'思维链',exact:true});
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert(!await floor.innerText().then(t => t.includes('桥头值守日志')));
    await toggle.click();
    const record = floor.locator('.ff-sample .ff-reading');
    await record.waitFor();
    assert.equal(await record.innerText(),'桥头值守日志第'+n+'页。');
    assert.equal(await floor.locator('.ff-sample .ff-source-block').count(),2);
    await toggle.click();
    assert.equal(await record.count(),0);
  };
  const send = async (n, fail=false) => {
    await submit(n===2, n===3);
    const run = await runInfo(page,data,n);
    const preview = page.locator('#chat [data-writer-stage=body] .writer-live-preview');
    await preview.filter({hasText:'桥头亮起一盏灯。'}).waitFor();
    assert.equal(await preview.textContent(),'桥头亮起一盏灯。');
    assert(!/Hidden reasoning|Never save commentary|Hidden draft|Wrong item|Wrong turn/.test(await page.locator('#chat').innerText()));
    const marker = '旅人举起第'+n+'盏灯。';
    const patch = [{op:'add',path:hasWorld ? '/世界/地点' : '/writer_fixture',value:value(n)}];
    const narrative = '<recorder_output><recorder_thinking>桥头值守日志第'+n+'页。</recorder_thinking>'+
      '<recorder_body><tp>清晨@石桥@晴</tp><gametxt>'+marker+'</gametxt></recorder_body>\n'+
      '<UpdateVariable><JSONPatch>'+JSON.stringify(patch)+'</JSONPatch></UpdateVariable></recorder_output>';
    fs.writeFileSync(path.join(data,run.turnId+'.reply'),fail?'FAIL':narrative);
    if(fail) return run;
    // A streaming preview may disappear between assertions. Wait for the saved floor.
    const visible = page.locator('#chat .story-paper:not(.writer-draft)').getByText(marker,{exact:false}).first();
    await visible.or(page.locator('#chat [data-writer-phase=failed]')).first().waitFor({timeout:12000}).catch(()=>{});
    if (!await visible.isVisible()) {
      const inspected = await state();
      const ui = await page.locator('#chat [data-writer-phase]').first().textContent({timeout:1000}).catch(()=>null);
      throw new Error(JSON.stringify({n,phase:ui?.slice(0,150),turns:inspected.turnCount,
        busy:inspected.writerPending,live:read(inspected)}));
    }
    assert.equal(read(await state()),value(n));
    await page.locator('#send_but:enabled').waitFor();
    await checkRecord(n);
    assert.equal(await page.locator('#chat').getByText('Never save commentary.').count(),0);
    return run;
  };
  if ((await state()).writerEveryTurn) await chooseMode(page,false);
  const first=await chooseWriter(page,{model:'test-writer',effort:'xhigh'});
  assert.deepEqual(first.options,['','test-writer','alternate']);
  const a = await send(2);
  assert.equal(a.model,'test-writer');
  assert.equal(a.effort,'xhigh');
  const changed=await chooseWriter(page,{model:'alternate',expectedEffort:'medium',effort:'high'});
  assert.deepEqual(changed.levels,['medium','high']);
  await page.reload({waitUntil:'domcontentloaded'});
  await resumeCurrentSave(page);
  await checkRecord(2);
  const saved=await chooseWriter(page,{});
  assert.equal(saved.model,'alternate');
  assert.equal(saved.effort,'high');
  assert.equal(read(await state()),value(2),'MVU change lost on reload');
  const b = await send(3);
  assert.equal(b.model,'alternate');
  assert.equal(b.effort,'high');
  if (process.env.TAVERN_WRITER_DEBUG) console.log('Writer attempts',a,b);
  assert.equal(a.threadId,b.threadId);
  assert.equal(b.round,2);
  assert(b.delta && b.mvu);
  if (hasWorld) assert(b.currentLocation, 'Expected the changed location in the retained writer input');
  await chooseMode(page,true);
  const c = await send(4);
  const d = await send(5);
  assert.equal(new Set([a.threadId,c.threadId,d.threadId]).size,3);
  for (const run of [c,d]) {
    assert.equal(run.model,'alternate');
    assert.equal(run.effort,'high');
  }
  console.log('PASS  Model list pagination, supported efforts, same-thread switch and fresh writer settings');
  assert(!c.delta && !d.delta);
  await chooseMode(page,false);
  const before = await state();
  await send(6,true);
  const partial = page.locator('#chat [data-writer-phase=failed]');
  await partial.getByRole('button',{name:'复制草稿'}).waitFor();
  assert.equal(await partial.locator('.writer-live-preview').textContent(),'桥头亮起一盏灯。');
  await page.getByText('恢复输入',{exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#send_textarea')?.value==='去看桥头的灯。');
  assert.equal((await state()).turnCount,before.turnCount);
  console.log('PASS  Direct writer, same ID after reload, changed MVU, fresh IDs and failure recovery, prompt lengths',a.length,b.length);
}
