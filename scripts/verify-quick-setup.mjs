import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';

// The synthetic game has no preset helper and no API keys. No completion,
// connection test, image request or real chat is needed for this check.
export async function checkQuickSetup(page, data) {
  const seen = [];
  const server = http.createServer((req,res) => {
    const name = req.url.split('/')[1];
    seen.push([req.method, req.url, req.headers.authorization === 'Bearer fixture-key-' + name]);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ data:[{id:'model-'+name},{id:'other'}, {id:'model-'+name}, {id:'fixture-key-'+name}] }));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try { await checkGuide(page, data, base); }
  finally { server.closeAllConnections(); server.close(); }
  assert.deepEqual(seen, ['main','planner','novelai','pink'].map(name=>['GET','/'+name+'/v1/models',true]));
  console.log('PASS  All four catalogs selected through local fixtures. No key mixup or generation.');
}

async function checkGuide(page, data, base) {
  const read = file => JSON.parse(fs.readFileSync(path.join(data,file), 'utf8'));
  const config = () => read('config.json');
  const slot = () => config().activeChatSlots?.[config().activeCardId] || 'default';
  const initial = slot();
  const button = (name, parent = page) => parent.getByRole('button', {name,exact:true});
  const guide = page.getByRole('dialog', {name:'快速设置',exact:true});
  const invitation = page.getByRole('dialog', {name:'是否进行快速设置？'});
  const at = id => guide.locator('[data-step="' + id + '"]').waitFor();
  const next = () => button('下一步',guide).click();
  const field = name => guide.getByLabel(name, {exact:true});
  const fillWriter = async name => {
    assert.equal(await field('API 服务商').inputValue(),'custom');
    await field('API 地址').fill(base + '/' + name + '/v1');
    await field('API 密钥').fill('fixture-key-' + name);
    await button('读取模型',guide).click();
    await field('选择可用模型').selectOption('model-' + name);
  };

  await button('开始新游戏').click();
  await invitation.waitFor();
  await page.keyboard.press('Escape');
  await invitation.waitFor({state:'hidden'});
  assert.equal(slot(), initial);
  assert(!config().readerQuickSetupSeen);
  await button('开始新游戏').click();
  await button('快速设置', invitation).click();
  await at('writer');
  for (const width of [320,390,768,1200]) {
    await page.setViewportSize({width,height:690});
    assert(await guide.evaluate(el => {
      const next = el.querySelector('.qs-actions .qs-primary');
      const r = next.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth + 1 && next.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
  }
  assert.equal(await field('正文写手').inputValue(),'openai');
  assert.equal(await field('API 服务商').inputValue(),'custom');
  assert.equal(await guide.getByRole('navigation',{name:'设置步骤'}).getByRole('button').count(),6);
  for (const [name,address] of [
    ['deepseek','https://api.deepseek.com'], ['gemini','https://generativelanguage.googleapis.com/v1beta/openai'],
    ['claude','https://api.anthropic.com/v1'], ['gpt','https://api.openai.com/v1'], ['custom',''],
  ]) {
    await field('API 密钥').fill('never-forward');
    await field('API 服务商').selectOption(name);
    assert.equal(await field('API 地址').inputValue(),address);
    assert.equal(await field('API 密钥').inputValue(),'');
  }
  await next();
  await guide.getByRole('alert').first().waitFor();
  assert.equal(slot(), initial);
  await fillWriter('main');
  await next();
  await at('illustration');
  assert.equal(await guide.locator('input[type=password]').count(),0);
  await guide.getByRole('switch',{name:'开启生图'}).click();
  assert.equal(await field('本机 ComfyUI 地址').inputValue(),'');
  assert(await button('检测地址',guide).isEnabled());
  await field('提示词服务商').selectOption('gemini');
  assert((await field('接口地址').inputValue()).includes('googleapis.com'));
  await field('提示词服务商').selectOption('custom');
  await field('接口地址').fill(base + '/planner/v1');
  await field('模型密钥').fill('fixture-key-planner');
  await button('获取模型',guide).click();
  await field('选择提示词模型').selectOption('model-planner');
  await next();
  await guide.getByText(/请选择.*工作流|请检测并选择正文插图工作流/).first().waitFor();
  await button('NovelAI',guide).click();
  await next();
  await guide.getByRole('alert').first().waitFor();
  await field('绘图模型').selectOption('nai-diffusion-5-full-medium');
  await guide.locator('.nai-advanced summary').click();
  assert.equal(await field('步数').inputValue(),'14');
  assert(await field('步数').isDisabled());
  assert(await field('负面提示词').isDisabled());
  await field('绘图模型').selectOption('nai-diffusion-5-full');
  assert(await field('步数').isEnabled());
  await field('NovelAI 地址').fill(base + '/novelai/v1');
  await field('NovelAI 密钥').fill('fixture-key-novelai');
  await button('读取绘图模型',guide).click();
  await field('绘图模型').selectOption('model-novelai');
  await next();
  await at('breakline');
  await guide.getByRole('switch',{name:'开启破线发送'}).click();
  await field('API 服务商').selectOption('claude');
  assert.equal(await field('API 地址').inputValue(),'https://api.anthropic.com/v1');
  await field('API 服务商').selectOption('custom');
  await fillWriter('pink');
  await next();
  await at('daily');
  assert.equal(slot(), initial);
  assert(!JSON.stringify(config()).includes('fixture-key'));
  assert(!(await page.content()).includes('fixture-key'));
  assert(config().readerIllustrationEnabled && config().readerBreaklineEnabled);
  assert.equal(read('floor-images/settings.json').settings.planner.model,'model-planner');
  console.log('PASS  Invitation cancellation, responsive navigation, validation, independent profiles and delayed slot creation');

  await button('跳过预设助手',guide).click();
  await page.locator('#send_textarea:enabled').waitFor();
  const first = slot();
  assert.notEqual(first, initial);
  assert(config().readerQuickSetupSeen);
  await page.locator('#breakline_send_but').waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await button('快速设置').click();
  await at('writer');
  assert.equal(await field('API 模型 ID').inputValue(),'model-main');
  assert.equal(await field('API 密钥').inputValue(),'');
  await next();
  await at('illustration');
  assert.equal(await field('模型名称').inputValue(),'model-planner');
  await guide.getByRole('switch').click();
  await button('不开启，跳过',guide).click();
  await at('breakline');
  assert.equal(await field('API 模型 ID').inputValue(),'model-pink');
  await guide.getByRole('switch').click();
  await button('不开启，跳过',guide).click();
  await at('daily');
  await button('跳过预设助手',guide).click();
  await guide.waitFor({state:'hidden'});
  assert.equal(slot(),first);
  assert.equal(config().readerIllustrationEnabled,false);
  assert.equal(config().readerBreaklineEnabled,false);
  await button('开始新游戏').click();
  await page.locator('#send_textarea:enabled').waitFor();
  assert.notEqual(slot(),first);
  assert.equal(await page.locator('#breakline_send_but').count(),0);
  assert.equal(await page.locator('.art-floor-actions').count(),0);
  assert.equal(read('floor-images/settings.json').settings.planner.model,'model-planner');
  assert(fs.readFileSync(path.join(data,'reader-breakline.local.json'),'utf8').includes('model-pink'));
  console.log('PASS  Missing helper fallback, settings on reload, optional features off without data loss and later direct start');

  const second = slot();
  for (const [menu, feature, flag] of [
    ['生图设置','生图','readerIllustrationEnabled'],
    ['破线发送','破线发送','readerBreaklineEnabled'],
  ]) {
    await page.reload({waitUntil:'domcontentloaded'});
    await button('设置').click();
    await button(menu,page.getByRole('navigation',{name:'设置菜单'})).click();
    const banner = page.locator('.reader-feature-notice:visible').first();
    await button('开启'+feature,banner).click();
    await banner.waitFor({state:'hidden'});
    assert(config()[flag]);
    assert.equal(slot(),second);
  }
  console.log('PASS  Existing settings can restore both features without creating a game');
}
