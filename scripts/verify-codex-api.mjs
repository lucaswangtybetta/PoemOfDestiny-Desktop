import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { resumeCurrentSave } from './verify-codex-entry.mjs';
import { openWriterMenu } from './verify-codex-writer.mjs';
import { checkWorkflowPicker } from './verify-comfy-workflows.mjs';
import { StoryLogStore } from '../dist/core/story-log.js';

// Exercise all three entry points using the temporary story and image profile.
async function checkApiNavigation(page, output) {
  const button = (where, name) => where.getByRole('button', {name, exact:true});
  const toolbar = page.locator('#send_form');
  const trigger = button(toolbar,'API设置');
  const menu = toolbar.locator('.reader-menu-api');
  const settings = page.locator('.destiny-page .api-settings');
  const header = page.getByRole('navigation',{name:'主导航'});
  const model = 'lantern-picture';
  const writerDraft = 'https://writer.test/v1';
  const initial = page.viewportSize();
  const checkChoices = async where => {
    await button(where,'正文写手').waitFor();
    await button(where,'生图 API').waitFor();
    assert.equal(await where.locator('input,select').count(),0);
  };
  const artModel = where => where.getByLabel('模型名称',{exact:true});
  const source = where => where.getByRole('combobox',{name:'提示词来源',exact:true});
  const checkDefault = async where => {
    assert.equal(await source(where).inputValue(),'default');
    assert.deepEqual(await source(where).locator('option').allTextContents(),['默认','自定义指令']);
    await button(where,'恢复默认设置').waitFor();
  };
  const isClickable = node => node.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 &&
      el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  });
  await page.setViewportSize({width:320,height:680});
  await trigger.click();
  await checkChoices(menu);
  if (output) await page.screenshot({path:path.join(output,'api-sections.png')});
  await button(menu,'正文写手').click();
  await menu.getByLabel('正文写手',{exact:true}).selectOption('openai');
  await menu.getByLabel('API 地址').fill(writerDraft);
  await menu.getByLabel('API 密钥').fill('never-saved');
  await button(menu,'返回API设置').click();
  await button(menu,'生图 API').click();
  await checkDefault(menu);
  await artModel(menu).fill(model);
  await button(menu,'NovelAI').click();
  await menu.getByLabel('NovelAI 地址').waitFor();
  assert(await isClickable(button(menu,'正文写手')), 'art fields scrolled the section switcher away');
  const saveArt = button(menu.locator('.art-settings'),'保存设置');
  assert(await isClickable(saveArt), 'art fields covered the footer');
  // Match the reader's largest scale without saving an appearance change.
  const shell = page.locator('.app-shell.is-codex');
  const previous = await shell.evaluate(({style}) => {
    const original = { zoom: style.zoom, height: style.height };
    style.zoom = '1.3';
    style.height = (10000 / 130).toFixed(2) + 'vh';
    return original;
  });
  try {
    const box = await menu.boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= 320, 'API menu was clipped at 130%');
    assert(await isClickable(button(menu,'生图 API')) && await isClickable(saveArt), 'zoom hid an API control');
  } finally {
    await shell.evaluate(({style}, original) => { Object.assign(style, original); }, previous);
  }
  await button(menu,'正文写手').click();
  assert.equal(await menu.getByLabel('API 地址').inputValue(),writerDraft);
  await button(menu,'生图 API').click();
  assert.equal(await artModel(menu).inputValue(),model);
  await button(menu,'ComfyUI').click();
  await saveArt.click();
  await menu.getByText('生图设置已保存。').waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  await menu.locator('input[type=password]').first().waitFor({state:'detached'});
  await trigger.click();
  await checkChoices(menu);
  await page.keyboard.press('Escape');

  await button(header,'设置').click();
  await button(page.getByRole('group',{name:'设置菜单'}),'API设置').click();
  await checkChoices(settings);
  await button(settings,'生图 API').click();
  assert.equal(await artModel(settings).inputValue(),model);
  await checkDefault(settings);
  await button(settings,'正文写手').click();
  assert.equal(await settings.getByLabel('正文写手',{exact:true}).inputValue(),'openai');
  await page.setViewportSize(initial);
  await button(page,'返回欢迎页').click();
  await button(page.getByRole('navigation',{name:'游戏菜单'}),'设置').click();
  await button(page.getByRole('navigation',{name:'设置菜单'}),'API设置').click();
  await checkChoices(settings);
  await button(settings,'生图 API').click();
  assert.equal(await artModel(settings).inputValue(),model);
  await checkDefault(settings);
  await button(header,'设置').click();
  await button(page.getByRole('group',{name:'设置菜单'}),'生图设置').click();
  const art = page.locator('.destiny-page .art-settings');
  await checkDefault(art);
  assert.deepEqual(await art.getByRole('group',{name:'默认出图渠道'}).getByRole('button').allTextContents(), ['ComfyUI', 'NovelAI']);
  await button(art,'检测工作流').waitFor();
  await art.getByText('尚未选择',{exact:true}).waitFor();
  await art.getByText('跟随正文插图',{exact:true}).waitFor();
  await source(art).selectOption('custom');
  await art.locator('summary').filter({hasText:'取景指令'}).click();
  await art.getByLabel('取景指令',{exact:true}).fill('以海港为背景');
  await button(art,'保存设置').click();
  await art.getByText('生图设置已保存。').waitFor();
  const reset = button(art,'恢复默认设置');
  let message;
  page.once('dialog',async dialog => { message = dialog.message(); await dialog.dismiss(); });
  await reset.click();
  assert(message.startsWith('恢复默认生图设置？'));
  assert.equal(await source(art).inputValue(),'custom');
  page.once('dialog',dialog => dialog.accept());
  await reset.click();
  await art.getByText('已恢复默认生图设置。').waitFor();
  await checkDefault(art);
  assert(await reset.isDisabled());
  assert.equal(await art.locator('.art-sequence').count(),2);
  await art.getByText('使用默认设置',{exact:true}).waitFor();
  if (output) await page.screenshot({path:path.join(output,'art-defaults.png')});
  await checkWorkflowPicker(page, art, output);
  await button(header,'正文').click();
  console.log('PASS  Default image settings, editable custom instructions, reset confirmation and all entry points');
  console.log('PASS  API chooser, mobile hit targets, isolated drafts and shared image settings across all three entries');
}

// A real loopback HTTP endpoint and a throwaway lighthouse story. No personal
// cards, credentials or paid model calls are needed to exercise the reader UI.
export async function checkApiWriter(page, data, state, output) {
  const key = 'fixture-key-for-ui';
  const model = 'fiction/lantern';
  const requests = [];
  let pending;
  const stub = http.createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : undefined;
    requests.push({url:req.url, method:req.method, auth:req.headers.authorization, body});
    if (req.url === '/test/v1/models') {
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify({data:[{id:'other'},{id:model},{id:model}]}));
    } else if (req.url === '/test/v1/chat/completions' && body?.messages?.[1]?.content === '请只回复 OK。') {
      res.end(JSON.stringify({choices:[{finish_reason:'stop', message:{content:'OK'}}]}));
    } else if (req.url === '/test/v1/chat/completions') {
      pending = res;
    } else {
      res.writeHead(404).end();
    }
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const base = 'http://127.0.0.1:' + stub.address().port + '/test/v1';
  const nav = page.getByRole('navigation',{name:'主导航'});
  const menu = page.locator('.reader-menu-api');
  const provider = where => where.getByLabel('正文写手',{exact:true});
  const button = (where,name) => where.getByRole('button',{name,exact:true});
  const field = (where,label) => where.getByLabel(label,{exact:true});
  const defaults = {stream:true,n:1,max_tokens:60000,temperature:1,frequency_penalty:0,presence_penalty:0,top_p:0.95};
  const checkDefaults = async where => {
    assert(await where.getByLabel('流式传输',{exact:false}).isChecked());
    assert(await field(where,'解锁上下文上限').isChecked());
    for (const [label,value] of Object.entries({'上下文长度':2000000,'最大回复长度':60000,
      '每次生成的回复数':1,'温度':1,'频率惩罚':0,'存在惩罚':0,'Top P':0.95})) {
      assert.equal(Number(await field(where,label).inputValue()),value,label);
    }
  };
  const capture = async (name, locator) => {
    await locator.waitFor();
    assert(await locator.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      el.getBoundingClientRect().left >= -1 && el.getBoundingClientRect().right <= innerWidth + 1),
      'Overflow in ' + name);
    if (output) await page.screenshot({path:path.join(output,name+'.png')});
  };
  const submit = async (text, enter = false) => {
    pending = undefined;
    await page.locator('#send_textarea').fill(text);
    if (enter) await page.locator('#send_textarea').press('Enter');
    else await page.locator('#send_but:enabled').click();
    await page.locator('#chat [data-writer-phase=writing]').waitFor();
    for (let i=0; !pending && i<200; i++) await page.waitForTimeout(20);
    assert(pending, 'No request to the configured API');
    assert.equal((await state()).pendingInput, text);
    assert(requests.at(-1).body.messages[1].content.includes(text));
    assert.equal(requests.at(-1).auth, 'Bearer ' + key);
    return pending;
  };
  try {
    await checkApiNavigation(page, output);
    const before = await state();
    assert.equal(before.writerProvider,'codex');
    await openWriterMenu(page);
    await provider(menu).selectOption('openai');
    await menu.getByLabel('API 地址').fill(base+'/chat/completions/');
    await menu.getByLabel('API 密钥').fill(key);
    await button(menu,'读取模型').click();
    await menu.getByLabel('选择可用模型').selectOption(model);
    await menu.locator('summary').click();
    await checkDefaults(menu);
    await field(menu,'解锁上下文上限').uncheck();
    assert.equal(await field(menu,'上下文长度').inputValue(),'200000');
    await field(menu,'每次生成的回复数').fill('0');
    await button(menu,'保存并启用 API').click();
    await menu.getByRole('alert').filter({hasText:'整数'}).waitFor();
    await button(menu,'恢复默认').click();
    await checkDefaults(menu);
    await menu.locator('summary').click();
    await button(menu,'测试对话').click();
    await menu.getByText('测试成功，模型已回复。').waitFor();
    assert.equal((await state()).turnCount, before.turnCount);
    assert.equal((await state()).writerProvider, 'codex');
    assert.deepEqual(requests.map(r=>r.url),['/test/v1/models','/test/v1/chat/completions']);
    assert(requests.every(r=>r.auth === 'Bearer ' + key));
    assert(!JSON.stringify(requests[1].body).includes('守塔人'));
    await button(menu,'保存并启用 API').click();
    await button(page.locator('#send_form'),'API设置').waitFor();
    await menu.getByText('已启用 · '+model).waitFor();
    assert.equal(await menu.getByLabel('API 密钥').inputValue(),'');
    assert.equal((await state()).writerProvider,'openai');
    assert(!fs.readFileSync(path.join(data,'config.json'),'utf8').includes(key));
    assert(!JSON.stringify(await state()).includes(key));
    assert(!await page.evaluate(secret => JSON.stringify([localStorage,sessionStorage]).includes(secret), key));
    for (const [width,height] of [[320,680],[480,930],[860,420]]) {
      await page.setViewportSize({width,height});
      await capture('api-menu-'+width,menu);
    }
    await page.keyboard.press('Escape');
    console.log('PASS  API settings, model list, isolated test and secret-free UI');

    await page.setViewportSize({width:480,height:930});
    const first = await submit('点燃航灯。');
    const sent = requests.at(-1).body;
    for (const [name,value] of Object.entries(defaults)) assert.equal(sent[name],value,name);
    assert(!('context_length' in sent || 'max_context' in sent));
    assert.equal(sent.model,model);
    assert(sent.messages[1].content.includes('海边的守塔人'));
    assert(!JSON.stringify(sent).includes(key));
    await openWriterMenu(page);
    assert(await provider(menu).isDisabled());
    await page.keyboard.press('Escape');
    first.end(JSON.stringify({choices:[{finish_reason:'stop', message:{reasoning_content:'private-draft',
      content:'<think>private-draft</think><gametxt>塔灯亮起。</gametxt>\n<UpdateVariable><JSONPatch>[{"op":"add","path":"/lantern","value":"青光"}]</JSONPatch></UpdateVariable>'}}]}));
    await page.locator('#chat').getByText('塔灯亮起。',{exact:false}).first().waitFor();
    await page.locator('#send_but:enabled').waitFor();
    assert.equal((await state()).statData.lantern,'青光');
    await page.reload({waitUntil:'domcontentloaded'});
    await resumeCurrentSave(page);
    await button(page.locator('#send_form'),'API设置').waitFor();
    await button(nav,'设置').click();
    await button(page.getByRole('group',{name:'设置菜单'}),'状态与设置').click();
    await button(page,'运行与存档').click();
    const settings = page.locator('.destiny-page .reader-writer-picker');
    assert.equal(await provider(settings).inputValue(),'openai');
    assert.equal(await settings.getByLabel('API 模型 ID').inputValue(),model);
    assert.equal(await settings.getByLabel('API 密钥').inputValue(),'');
    await settings.locator('summary').click();
    await checkDefaults(settings);
    for (const [width,height] of [[360,760],[1100,900]]) {
      await page.setViewportSize({width,height});
      await settings.locator('details').evaluate(el=>el.scrollIntoView({block:'center'}));
      await capture('api-settings-'+width,settings);
    }
    await field(settings,'温度').fill('');
    await field(settings,'温度').pressSequentially('0.7');
    await field(settings,'最大回复长度').fill('65536');
    await field(settings,'上下文长度').fill('2500000');
    await field(settings,'频率惩罚').fill('');
    await field(settings,'频率惩罚').pressSequentially('-0.3');
    await field(settings,'存在惩罚').fill('0.2');
    await field(settings,'Top P').fill('0.89');
    await settings.getByLabel('回复上限参数名').selectOption('max_completion_tokens');
    await button(settings,'保存设置').click();
    await settings.locator('details:not([open])').waitFor();
    await button(nav,'正文').click();
    const second = await submit('观察海面。',true);
    const follow = requests.at(-1).body;
    assert.equal(follow.max_completion_tokens,65536);
    assert.equal(follow.max_tokens,undefined);
    assert.equal(follow.temperature,0.7);
    assert.equal(follow.frequency_penalty,-0.3);
    assert.equal(follow.presence_penalty,0.2);
    assert.equal(follow.top_p,0.89);
    assert.equal(follow.stream,true);
    for (const word of ['海边的守塔人','点燃航灯','塔灯亮起','青光']) assert(follow.messages[1].content.includes(word));
    assert(!JSON.stringify(follow).includes('private-draft'));
    second.writeHead(200,{'Content-Type':'text/event-stream'});
    second.write('data: {"choices":[{"delta":{"reasoning_content":"private-draft","content":"<recorder_think"}}]}\n\n');
    second.write('data: {"choices":[{"delta":{"content":"ing>灯塔当班记录。"}}]}\n\n');
    await page.locator('#chat [data-writer-stage=thinking]').waitFor();
    assert(!(await page.locator('#chat').innerText()).includes('灯塔当班记录'));
    second.write('data: {"choices":[{"delta":{"content":"</recorder_thinking><think>private-draft</think>海面"}}]}\n\n');
    await page.locator('#chat').getByText(/2 字符/).waitFor();
    assert.equal(await page.locator('#chat .writer-live-preview').innerText(),'海面');
    assert(!/private-draft|灯塔当班记录/.test(await page.locator('#chat').innerText()));
    assert.equal((await state()).turnCount,before.turnCount + 1);
    second.end('data: {"choices":[{"delta":{"content":"无风。"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    await page.locator('#chat').getByText('海面无风。',{exact:false}).first().waitFor();
    await page.locator('#send_but:enabled').waitFor();
    const savedFloor = page.locator('#chat .astrolabe-floor').filter({hasText:'海面无风。'}).last();
    const record = savedFloor.getByRole('button',{name:'思维链',exact:true});
    await record.waitFor();
    assert.equal(await record.getAttribute('aria-expanded'),'false');
    assert(!/private-draft|灯塔当班记录/.test(await savedFloor.innerText()));
    await record.click();
    assert.equal(await savedFloor.locator('.ff-sample .ff-reading').innerText(),'灯塔当班记录。');
    await record.click();
    console.log('PASS  Click + Enter, reload, settings, fresh history and MVU, streaming with folded records and final save');

    await openWriterMenu(page);
    await menu.locator('summary').click();
    assert.equal(await field(menu,'上下文长度').inputValue(),'2500000');
    await field(menu,'每次生成的回复数').fill('2');
    await menu.getByLabel('流式传输',{exact:false}).uncheck();
    await button(menu,'保存设置').click();
    await menu.locator('details:not([open])').waitFor();
    await page.keyboard.press('Escape');
    const multiple = await submit('仔细听。');
    assert.equal(requests.at(-1).body.n,2);
    assert.equal(requests.at(-1).body.stream,false);
    multiple.end(JSON.stringify({choices:['响起钟声。','听见浪声。'].map((text,i)=>({
      index:i,finish_reason:'stop', message:{content:'<analysis>private-draft</analysis><gametxt>'+text+
        '</gametxt><UpdateVariable><JSONPatch>[{"op":"add","path":"/sound","value":'+i+'}]</JSONPatch></UpdateVariable>'},
    }))}));
    const choices = page.locator('.writer-choices');
    await choices.getByText('响起钟声。',{exact:true}).waitFor();
    assert.equal((await state()).turnCount,before.turnCount + 2);
    assert.equal((await state()).statData.sound,undefined);
    await page.reload({waitUntil:'domcontentloaded'});
    await resumeCurrentSave(page);
    await choices.getByText('响起钟声。',{exact:true}).waitFor();
    await button(choices,'下一条').click();
    await choices.getByText('听见浪声。',{exact:true}).waitFor();
    assert(!/private-draft|JSONPatch|UpdateVariable/.test(await choices.innerText()));
    for (const width of [320,480]) {
      await page.setViewportSize({width,height:820});
      await choices.scrollIntoViewIfNeeded();
      await capture('api-choices-'+width,choices);
    }
    await button(choices,'采用这条回复').click();
    await page.locator('#send_but:enabled').waitFor();
    assert.equal((await state()).statData.sound,1);
    assert.equal((await state()).turnCount,before.turnCount + 3);
    console.log('PASS  Two choices in one request, reload, compare and commit only the selected reply and its state');

    const failure = await submit('打开窗户。');
    assert(requests.at(-1).body.messages[1].content.includes('听见浪声'));
    assert(!requests.at(-1).body.messages[1].content.includes('响起钟声'));
    failure.writeHead(401).end(key + ' private-draft');
    await page.locator('#chat [data-writer-phase=failed]').getByText(/401/).or(
      page.locator('#chat [data-writer-phase=failed]').filter({hasText:'401'})).first().waitFor();
    assert(!(await page.locator('#chat').innerText()).includes(key));
    await button(page,'恢复输入').click();
    await page.waitForFunction(()=>document.querySelector('#send_textarea')?.value==='打开窗户。');
    const waiting = await submit('停下。');
    const closed = once(waiting,'close');
    await button(page,'停止生成并恢复输入').click();
    await page.waitForFunction(()=>document.querySelector('#send_textarea')?.value==='停下。');
    await Promise.race([closed, page.waitForTimeout(3000)]);
    assert(waiting.destroyed, 'Cancel did not abort HTTP');
    assert.equal((await state()).turnCount,before.turnCount + 3);
    assert.equal((await state()).pendingInput,null);
    const turns = new StoryLogStore(data).readTurns(before.storyKey);
    assert.deepEqual(turns.map(t=>t.userMessage), ['点燃航灯。','观察海面。','仔细听。']);
    assert(!JSON.stringify(turns).includes('响起钟声'));
    assert(!JSON.stringify(turns).includes('private-draft'));
    assert(!fs.existsSync(path.join(data,'runs.jsonl')), 'An API turn invoked Codex');
    assert.equal(requests.length,7,'Unexpected automatic retries or duplicate turns');
    await openWriterMenu(page);
    await menu.locator('summary').click();
    await button(menu,'恢复默认').click();
    await checkDefaults(menu);
    await button(menu,'保存设置').click();
    await menu.locator('details:not([open])').waitFor();
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:480,height:930});
    const longReply = await submit('记下潮汐。');
    for (const [name,value] of Object.entries(defaults)) assert.equal(requests.at(-1).body[name],value,name);
    const line = '雨后的码头渐渐安静，船舷边的浪花映出一盏盏灯。\n';
    const tail = '钟声传来。他收起了水手留下的旧地图。最后一盏航灯熄灭。';
    const chunk = (content,stop=false) => 'data: '+JSON.stringify({
      choices:[{index:0,delta:{content},finish_reason:stop?'stop':null}],
    })+'\n\n';
    longReply.writeHead(200,{'Content-Type':'text/event-stream'});
    longReply.write(chunk(line.repeat(12)));
    await page.locator('.writer-live-preview').filter({hasText:'雨后的码头'}).waitFor();
    for (let i = 12; i < 2399; i++) longReply.write(chunk(line));
    longReply.end(chunk(tail,true)+'data: [DONE]\n\n');
    await page.locator('#send_but:enabled').waitFor();
    await page.locator('#chat').getByText('最后一盏航灯熄灭。',{exact:false}).first().waitFor();
    assert(new StoryLogStore(data).readTurns(before.storyKey).at(-1).narrative === line.repeat(2399) + tail);
    assert.equal(requests.length,8);
    console.log('PASS  Restored defaults, visible final line and exact 60,000-token streamed text on disk');
    await openWriterMenu(page);
    await provider(menu).selectOption('codex');
    await field(menu,'写手模式').waitFor();
    assert.equal(await provider(menu).inputValue(),'codex');
    assert.equal((await state()).writerProvider,'codex');
    console.log('PASS  Recoverable HTTP failure, abort, no duplicate or Codex call, return to Codex');
  } finally {
    stub.closeAllConnections();
    stub.close();
  }
}
