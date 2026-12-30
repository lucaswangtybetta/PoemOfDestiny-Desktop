import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { resumeCurrentSave } from './verify-codex-entry.mjs';
import { StoryLogStore } from '../dist/core/story-log.js';

// Keep the two HTTP listeners separate. Matching model IDs alone would not detect
// a credential or an entire story being sent to the wrong service.
async function endpoint(name) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    const input = body?.messages?.at(-1)?.content;
    calls.push({url:req.url, auth:req.headers.authorization, body, input, res});
    if (req.url === '/v1/models') res.end(JSON.stringify({data:[{id:name}]}));
    else if (input === '请只回复 OK。') res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return { name, calls, key:'test-key-' + name, url:'http://127.0.0.1:' + server.address().port + '/v1',
    close() { server.closeAllConnections(); server.close(); } };
}

export async function checkBreakline(page, data, state, output) {
  const normal = await endpoint('fixture/normal');
  const pink = await endpoint('fixture/rose');
  const byButton = (scope,name) => scope.getByRole('button',{name,exact:true});
  const field = (scope,name) => scope.getByLabel(name,{exact:true});
  const button = byButton(page,'破线发送').and(page.locator('.breakline-send'));
  const regular = page.locator('#send_but');
  const draft = page.locator('#send_textarea');
  const menu = page.locator('.destiny-page .api-settings');
  const panel = page.locator('.destiny-page .breakline-settings');
  const nav = page.getByRole('navigation',{name:'主导航'});
  const openSettings = async name => {
    await byButton(nav,'设置').click();
    await byButton(page.getByRole('group',{name:'设置菜单'}),name).click();
  };
  const openWriter = async () => {
    await openSettings('API设置');
    await byButton(menu,'正文写手').click();
  };
  const capture = async name => {
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1),name);
    if (output) await page.screenshot({path:path.join(output, name + '.png')});
  };
  const count = () => normal.calls.length + pink.calls.length;
  const storyRequests = async (target, text, trigger, replies = 1) => {
    await draft.fill(text);
    const n = count(), targetCount = target.calls.length;
    if (trigger === 'enter') await draft.press('Enter');
    else await trigger.click();
    await page.locator('#chat [data-writer-phase=writing]').waitFor();
    for (let i=0; count() === n && i<200; i++) await page.waitForTimeout(15);
    assert.equal(count(),n+1);
    assert.equal(target.calls.length,targetCount+1);
    const call = target.calls.at(-1);
    assert.equal(call.url,'/v1/chat/completions');
    assert.equal(call.auth,'Bearer '+target.key);
    assert.equal(call.body.model,target.name);
    assert.equal(call.body.n,replies);
    assert.equal(call.body.max_tokens,target===pink ? 65000 : 60000);
    assert(call.input.includes(text) && call.input.includes('守塔人'));
    assert(![pink.key,normal.key].some(k=>JSON.stringify(call.body).includes(k)));
    assert(await regular.isDisabled() && await button.isDisabled());
    return call;
  };
  const finish = async (call, text) => {
    call.res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:text}}]}));
    await page.locator('#send_but:enabled').waitFor();
  };

  try {
    const before = await state();
    const first = '在灯塔前停下，抬头望去。';
    await button.click();
    await panel.waitFor();
    assert.equal(count(),0);
    await byButton(nav,'正文').click();
    await openWriter();
    await field(menu,'正文写手').selectOption('openai');
    await field(menu,'API 地址').fill(normal.url);
    await field(menu,'API 密钥').fill(normal.key);
    await field(menu,'API 模型 ID').fill(normal.name);
    await byButton(menu,'保存并启用 API').click();
    await menu.getByText('已启用 · ' + normal.name).waitFor();
    await byButton(nav,'正文').click();
    const mainFile = path.join(data,'reader-writer.local.json');
    const original = fs.readFileSync(mainFile,'utf8');
    await draft.fill(first);
    for (const [width,height] of [[320,680],[390,820],[480,930],[860,420],[1280,840]]) {
      await page.setViewportSize({width,height});
      const [left,p,right]=await Promise.all([draft,button,regular].map(l=>l.boundingBox()));
      assert(left.width>90 && left.x+left.width<=p.x+1 && p.x+p.width<=right.x+1 && right.x+right.width<=width);
      assert(await button.evaluate(el=>getComputedStyle(el).backgroundImage.includes('255, 152, 193')));
      await capture('composer-'+width);
    }
    await page.setViewportSize({width:480,height:930});
    for (const theme of ['day','agy','classic']) {
      await openSettings('状态与设置');
      await byButton(page.locator('.destiny-page'),'外观与阅读').click();
      await page.locator('.destiny-page .theme-picker [data-swatch="'+theme+'"]').click();
      await page.locator('.app-shell[data-ui-theme="'+theme+'"]').waitFor();
      await byButton(nav,'正文').click();
      assert(await button.evaluate(el=>getComputedStyle(el).backgroundImage.includes('255, 152, 193')),theme);
      assert.equal(await draft.inputValue(),first);
      if (theme!=='classic') await capture('composer-'+theme);
    }
    await button.click();
    await panel.waitFor();
    for(const name of ['API 地址','API 密钥','API 模型 ID']) assert.equal(await field(panel,name).inputValue(),'');
    assert.equal(await panel.getByLabel('正文写手').count(),0);
    assert(!(await page.locator('body').innerText()).includes(normal.name));
    assert.equal(count(),0);
    assert.equal((await state()).pendingInput,null);
    assert.equal((await state()).turnCount,before.turnCount);
    await capture('setup-480');
    console.log('PASS  Empty and filled drafts enter independent setup without a request; pink button fits five layouts');

    await field(panel,'API 地址').fill(pink.url);
    await field(panel,'API 密钥').fill(pink.key);
    await byButton(panel,'读取模型').click();
    await field(panel,'选择可用模型').selectOption(pink.name);
    await panel.locator('summary').click();
    assert.equal(await field(panel,'每次生成的回复数').inputValue(),'1');
    assert.equal(await field(panel,'上下文长度').inputValue(),'2000000');
    await field(panel,'最大回复长度').fill('65000');
    await byButton(panel,'测试对话').click();
    await panel.getByText('测试成功，模型已回复。').waitFor();
    assert.equal(normal.calls.length,0);
    assert.equal(pink.calls.length,2);
    assert(pink.calls.every(c=>c.auth==='Bearer '+pink.key && !c.input?.includes(first)));
    await byButton(panel,'保存并返回正文').click();
    await button.waitFor();
    assert.equal(await draft.inputValue(),first);
    assert.equal(count(),2);
    assert.equal(fs.readFileSync(mainFile,'utf8'),original);
    assert(!fs.readFileSync(path.join(data,'reader-breakline.local.json'),'utf8').includes(normal.key));
    console.log('PASS  Model discovery and probe use only the pink API. Saving preserves the draft and the main profile');

    const one = await storyRequests(pink,first,button);
    await page.locator('#chat [data-writer-phase=writing]').filter({hasText:'破线发送'}).waitFor();
    await finish(one,'粉色的晨光漫上塔尖。<UpdateVariable><JSONPatch>[{"op":"add","path":"/light","value":"粉色"}]</JSONPatch></UpdateVariable>');
    assert.equal((await state()).statData.light,'粉色');
    assert.equal(normal.calls.length,0);
    const two = await storyRequests(normal,'仰望塔尖。','enter');
    assert(two.input.includes('粉色的晨光漫上塔尖'));
    await finish(two,'普通的飞鸟掠过。');
    await page.reload({waitUntil:'domcontentloaded'});
    await resumeCurrentSave(page);
    await openSettings('破线发送');
    await panel.waitFor();
    assert.equal(await field(panel,'API 模型 ID').inputValue(),pink.name);
    assert.equal(await field(panel,'API 密钥').inputValue(),'');
    assert.equal(await panel.getByText('已保存破线 API · ' + pink.name).count(),1);
    await capture('settings-480');
    await byButton(nav,'正文').click();
    const failed = await storyRequests(pink,'靠近灯塔。',button);
    failed.res.writeHead(401).end('Do not forward '+pink.key);
    await page.locator('#chat [data-writer-phase=failed]').filter({hasText:'401'}).waitFor();
    assert.equal(normal.calls.length,1);
    assert(!await page.locator('#chat').innerText().then(text=>text.includes(pink.key)));
    await byButton(page,'恢复输入').click();
    await page.waitForFunction(()=>document.querySelector('#send_textarea')?.value==='靠近灯塔。');
    const three = await storyRequests(normal,'推开窗户。',regular);
    await finish(three,'风从窗前吹过。');
    assert.equal(fs.readFileSync(mainFile,'utf8'),original);
    console.log('PASS  Normal send and Enter use the primary API. Reload retains both. Pink HTTP failure never falls back');

    await openWriter();
    await field(menu,'正文写手').selectOption('codex');
    await field(menu,'写手模式').waitFor();
    await byButton(nav,'正文').click();
    const four = await storyRequests(pink,'沿着阶梯上楼。',button);
    assert(four.input.includes('风从窗前吹过'));
    await finish(four,'木梯发出轻响。');
    const after=await state();
    assert.equal(after.writerProvider,'codex');
    assert.equal(after.turnCount,before.turnCount+4);
    assert.equal(normal.calls.length,2);
    assert.equal(pink.calls.length,5);
    assert(!fs.existsSync(path.join(data,'runs.jsonl')));
    const turns = new StoryLogStore(data).readTurns(before.storyKey);
    assert.deepEqual(turns.map(t=>t.userMessage),[first,'仰望塔尖。','推开窗户。','沿着阶梯上楼。']);
    console.log('PASS  Pink sends work with Codex selected, without invoking Codex or changing the default writer');

    await openSettings('破线发送');
    await panel.locator('summary').click();
    await field(panel,'每次生成的回复数').fill('2');
    await byButton(panel,'保存破线 API').click();
    await panel.locator('details:not([open])').waitFor();
    await byButton(nav,'正文').click();
    const pair = await storyRequests(pink,'望向海面。',button,2);
    pair.res.end(JSON.stringify({choices:['白帆绕过礁石。','远处传来一声船笛。'].map((content,index)=>
      ({index,finish_reason:'stop',message:{content}}))}));
    const choices = page.locator('.writer-choices');
    await choices.getByText('白帆绕过礁石。',{exact:true}).waitFor();
    assert.equal((await state()).turnCount,after.turnCount);
    await byButton(choices,'下一条').click();
    await choices.getByText('远处传来一声船笛。',{exact:true}).waitFor();
    await byButton(choices,'采用这条回复').click();
    await page.locator('#send_but:enabled').waitFor();
    const committed = new StoryLogStore(data).readTurns(before.storyKey);
    assert.equal(committed.length,turns.length+1);
    assert.equal(committed.at(-1).narrative,'远处传来一声船笛。');
    assert.equal(normal.calls.length,2);
    assert.equal(pink.calls.length,6);
    assert(!fs.existsSync(path.join(data,'runs.jsonl')));
    console.log('PASS  Pink-only settings change gives two replies from one request, and only the chosen story is saved');
  } finally {
    normal.close();
    pink.close();
  }
}
