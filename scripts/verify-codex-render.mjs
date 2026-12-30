// Browser checks for the user-supplied rich card. All edits use verify-codex's temporary reader.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {TavernStorage} from '../dist/core/storage.js';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {StoryLogStore,getActiveStoryKey} from '../dist/core/story-log.js';

async function findFrame(page, test) {
  for (let i = 0; i < 160; i++) {
    for (const frame of page.frames().slice(1)) if (await frame.evaluate(test).catch(() => false)) return frame;
    await page.waitForTimeout(150);
  }
  throw Error('Expected card component missing: ' + String(test).slice(0,110));
}

async function checkCardIcons(frame) {
  await frame.waitForFunction(() => {
    const icons=[...document.querySelectorAll('i.fa-solid,i.fa-regular,i.fas,i.far')].filter(i => i.getClientRects().length);
    return icons.length > 0 && icons.every(i => {
      const css=getComputedStyle(i);
      return i.offsetWidth>0 && i.offsetHeight>0 && !['none','normal','""'].includes(getComputedStyle(i,'::before').content) &&
        [...document.fonts].some(font => font.family.includes('Font Awesome') && font.weight===css.fontWeight && font.status==='loaded');
    });
  });
}

async function checkGallery(page,status) {
  const frame=await status.frameElement();
  await frame.evaluate(n=>n.scrollIntoView({block:'start'}));
  await checkCardIcons(status);
  for (const title of ['进入全屏','刷新数据','设置']) {
    const control=status.getByTitle(title,{exact:true});
    await control.click({trial:true});
    assert(await control.locator('i').evaluate(i=>i.offsetWidth>0));
  }
  for (const width of [320,360,404,480]) {
    await page.setViewportSize({width,height:920});
    await status.waitForFunction(() => {
      const tabs=[...document.querySelectorAll('button')].filter(n=>['任务','信息','持有物','命定','新闻','地图'].includes(n.innerText));
      return tabs.length===6 && tabs.every(n=>{
        const b=n.getBoundingClientRect();
        return b.left>=0 && b.right<=innerWidth && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
      });
    });
  }
  await status.getByTitle('主角头像',{exact:true}).first().click();
  for (const [name,count] of [['扁平',10],['像素风',8],['赛璐璐',8],['插画',8]]) {
    const tab=status.getByRole('tab',{name,exact:true});
    if (await tab.getAttribute('aria-selected')!=='true') await tab.click();
    await status.waitForFunction(({name,count}) => {
      const imgs=[...document.querySelectorAll('button[title] img')].filter(img => img.parentElement.title.startsWith('使用'+name+'_'));
      return imgs.length===count && imgs.every(img=>img.naturalWidth>0&&img.naturalHeight>0);
    },{name,count},{timeout:30000});
  }
  for (const width of [360,404,480]) {
    await page.setViewportSize({width,height:920});
    await status.waitForFunction(() => {
      const tabs=document.querySelector('[aria-label="预设头像分类"]');
      const pane=window.frameElement.closest('.chat-stream, .status-frame').getBoundingClientRect();
      const box=tabs.getBoundingClientRect();
      const offset=window.frameElement.getBoundingClientRect().top;
      return tabs.scrollWidth<=tabs.clientWidth+1 && offset+box.top>=pane.top && offset+box.bottom<=pane.bottom;
    });
  }
  const first=status.getByTitle('使用插画_01头像',{exact:true});
  const expected=await first.locator('img').getAttribute('src');
  await first.click();
  await status.waitForFunction(src => [...document.images].some(i=>i.alt==='主角头像'&&i.src===src&&i.naturalWidth>0),expected);
  console.log('PASS  Status icons, avatar categories, 34 decoded presets, narrow tabs and selected main portrait');
}

// Some users start a new save while the rich-card check is running. Select the demo only on its copy.
export function pickRichFixture(data){
  assert(path.basename(data).startsWith('codex-verify-') && !fs.lstatSync(data).isSymbolicLink());
  const store=new TavernStorage(data);
  const config=store.getConfig();
  const log=new StoryLogStore(data);
  const base=config.activeCardId;
  const active=getActiveStoryKey(config);
  const key=log.countTurns(active) ? active : base;
  const turns=log.readTurns(key,true);
  const first=turns[0];
  assert(first?.statData,'Need an imported story with a first-floor snapshot in the active or default slot');
  if(key !== active) store.saveConfig({...config,activeChatSlots:{...config.activeChatSlots,[base]:'default'}});
  // The creator rule has a maximum depth of one. Exercise it at its intended
  // depth in this throwaway copy even when the source story has advanced.
  if(turns.length > 1) log.replaceTurns(key,[first]);
  store.saveSession({...store.getSession('default'),statData:first.statData,turnCount:1});
}

// The card mounts its own application asynchronously inside the opening.
async function checkOpeningLayout(page, frame, kind) {
  const viewport = page.viewportSize();
  const element = await frame.frameElement();
  const ink = await element.evaluate(node =>
    getComputedStyle(node.closest('.app-shell')).getPropertyValue('--ink-text').trim());
  assert(ink, 'reader text color is defined');
  await frame.waitForFunction(({kind,ink}) =>
    document.documentElement.dataset.tavernOpening === kind &&
    getComputedStyle(document.body).getPropertyValue('--op-text').trim() === ink, {kind,ink});
  for (const width of [320, 1180]) {
    await page.setViewportSize({width, height: viewport.height});
    await frame.waitForFunction(narrow => (innerWidth < 500) === narrow, width === 320);
    const issues = await frame.evaluate(kind => {
      const title = document.querySelector(kind === 'selection' ? '.page-title-section' : '.layout > .main-title');
      const issues = [];
      if (!title || getComputedStyle(title).backgroundImage === 'none') issues.push('missing masthead');
      if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('page overflow');
      const controls = document.querySelectorAll(kind === 'selection'
        ? '.agreement-link,.recheck-button,.env-check-item'
        : '.control-button,.steps .title,.navigation button,.attribute-row,.attr-row,.persona-notice,.tavern-persona-shortcut');
      if (controls.length < 2) issues.push('missing controls');
      for (const node of controls) {
        const r = node.getBoundingClientRect();
        if (r.width && (r.left < -1 || r.right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 2))
          issues.push(node.className);
      }
      return issues;
    }, kind);
    assert.deepEqual(issues, [], kind + ' layout at ' + width + 'px');
  }
  await page.setViewportSize(viewport);
}

export async function checkRichCard(page) {
  const helper = await findFrame(page, () => window.__TAVERN_SCRIPT_REGISTRY__?.size > 0);
  assert(await helper.evaluate(() => {
    const p = structuredClone(getPreset('in_use'));
    return p.prompts.some(entry => entry.id) && Array.isArray(p.prompts_unused) && !!p.extensions &&
      getPreset(getLoadedPresetName()).prompts.length === p.prompts.length &&
      SillyTavern.getPresetManager('openai').getSelectedPresetName() === getLoadedPresetName();
  }), 'preset preloading');
  const card = page.locator('#chat .mes[mesid] .astrolabe-floor').filter({has:page.locator('.ff-veil')}).first();
  const arrow = card.locator('.ff-veil');
  await arrow.waitFor();
  assert(await arrow.locator('svg use').evaluate(p => p.getBBox().width>0 && p.getBoundingClientRect().width>8));
  assert(await card.locator('.ff-cover .ff-name span').innerText());
  assert.equal(await card.locator('.ff-scene :is(.ff-when,.ff-where,.ff-weather)').count(),3);
  await arrow.click();
  await card.locator('.ff-sample .ff-reading').first().waitFor();
  assert.equal(await card.locator('.ff-sample .ff-source').count(),2);
  assert.equal(await card.locator('.ff-changebutton, .ff-memorybutton').count(),2);
  assert.equal(await card.locator('.mes_reasoning_details').count(),0);
  await arrow.click();
  await card.locator('.ff-sample').waitFor({state:'hidden'});
  await page.locator('#chat .mes[is_user="false"] .story-prose').first().waitFor();
  const statusButton = page.locator('.status-launcher');
  const inDialog = await statusButton.isVisible();
  if (inDialog) await statusButton.click();
  const status = await findFrame(page, () => document.body.innerText.includes('地图') && innerHeight > 100);
  await checkGallery(page,status);
  if (inDialog) await page.getByRole('button', {name:'关闭状态栏'}).click();
  await page.locator('#qr--bar').getByRole('button',{name:'打开当前角色列表'}).click();
  await page.getByText('角色资料库',{exact:true}).first().waitFor();
  await page.locator('.char-info-library-host button').filter({hasText:'返回游戏'}).first().click();
  const dialogs = await Promise.all(page.frames().slice(1).map(f =>
    f.evaluate(() => innerHeight > 100 && document.querySelector('.succubus-seal-wrapper') !== null).catch(() => false)));
  assert(dialogs.filter(Boolean).length >= 2, 'dialogue widgets');
  console.log('PASS  Prose, two dialogues, status, collapsible card and synchronous preset API');
  const open = page.getByText('展开开场白', {exact:true});
  if (await open.isVisible()) await open.click();
  const previous = page.getByTitle('上一个开场白', {exact:true});
  const next = page.getByTitle('下一个开场白', {exact:true});
  const index = () => page.getByTitle('点击输入序号直接跳转到指定开场白').innerText();
  for (let i = 0; i < 4 && !(await index()).startsWith('1/'); i++) {
    const before=await index();
    await previous.click();
    await page.waitForFunction(old => document.querySelector('.greeting-counter-btn')?.textContent!==old,before);
  }
  await previous.evaluate(n=>n.scrollIntoView({block:'start'}));
  const home = await findFrame(page, () => document.body.innerText.includes('环境检查') &&
    document.body.innerText.includes('已启用') && (document.body.innerText.match(/状态[：:]\s*正常/g) || []).length >= 2);
  assert(await home.evaluate(() => Vue.version.startsWith('3.') && typeof VueRouter === 'object' && jQuery.fn.jquery === '3.7.1'));
  await checkOpeningLayout(page, home, 'selection');
  await next.click();
  const custom = await findFrame(page, () => document.body.innerText.includes('可用转生点') && innerHeight > 100);
  assert(await custom.evaluate(() => !!VueRouter.createRouter && !!Vue.createApp && typeof _ === 'function'));
  await (await custom.frameElement()).evaluate(n=>n.scrollIntoView({block:'start'}));
  await checkCardIcons(custom);
  const close=custom.locator('.modal-overlay .footer-button').filter({hasText:'关闭'}).first();
  async function checkPresetDialog() {
    await close.waitFor();
    await page.waitForFunction(() => {
      const pane=document.querySelector('.chat-stream').getBoundingClientRect();
      return [...document.querySelectorAll('.inline-widget-frame')].some(f=>{
        const panel=f.contentDocument?.querySelector('.modal-overlay .modal-container')?.getBoundingClientRect();
        const y=f.getBoundingClientRect().top;
        return panel && panel.height>0 && panel.top+y>=pane.top && panel.bottom+y<=pane.bottom;
      });
    });
    await close.click();
    await close.waitFor({state:'hidden'});
  }
  // The saved-preset prompt is inserted asynchronously after the initial form.
  if (await close.waitFor({state:'visible',timeout:3500}).then(()=>true,()=>false)) await checkPresetDialog();
  await custom.getByTitle('管理角色预设',{exact:true}).click();
  await checkPresetDialog();
  await checkOpeningLayout(page, custom, 'creator');
  const shortcut = custom.getByRole('button', {name:'玩家设置', exact:true});
  await shortcut.click();
  await page.locator('.destiny-settings[data-page=personas] .persona-list').waitFor();
  await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'正文',exact:true}).click();
  await shortcut.waitFor();
  console.log('PASS  Opening themes at 320 and 1180px, icons, player settings and visible preset dialog controls');
  // Do not accept terms on behalf of the user.
  await page.locator('#send_form').getByRole('button',{name:/预设助手$/}).click();
  await page.getByText('配置管理',{exact:true}).first().waitFor();
  await page.setViewportSize({width:360,height:820});
  const tabs=page.locator('[id^="destined-settings-"] nav.tabs');
  await tabs.getByText('总结设置',{exact:true}).click();
  const categories=page.locator('[id^="destined-settings-"] .sa-tabs').first();
  await categories.evaluate(n=>n.scrollIntoView({block:'center'}));
  for (const group of [tabs,categories]) {
    assert(await group.evaluate(node=>node.scrollWidth<=node.clientWidth+1 &&
      [...node.querySelectorAll('button')].every(button=>{
        const r=button.getBoundingClientRect();
        return r.width>0 && button.contains(node.getRootNode().elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })));
  }
  await page.reload({waitUntil:'domcontentloaded'});
  await resumeCurrentSave(page);
  // The card registers this listener after its external module loads. Its button can appear earlier.
  const workshop=page.locator('#send_form').getByRole('button',{name:/创意工坊$/});
  const agreement=page.locator('#creative-workshop-agreement-overlay').getByText('免责声明',{exact:true});
  for(let n=0;n<8 && !await agreement.isVisible();n++){
    await workshop.click();
    await agreement.waitFor({timeout:1800}).catch(()=>{});
  }
  assert(await agreement.isVisible(),'workshop consent controls');
  await page.setViewportSize({width:330,height:650});
  await page.waitForFunction(()=>{
    const decisions=[...document.querySelectorAll('#creative-workshop-agreement-overlay button')];
    return decisions.length===2 && decisions.every(b=>{
      const r=b.getBoundingClientRect();
      return [3,r.height-3].every(y=>b.contains(document.elementFromPoint(r.x+r.width/2,r.y+y)));
    });
  });
  await page.getByRole('button',{name:'取消',exact:true}).last().click();
  for (const width of [360,404,480]) {
    await page.setViewportSize({width,height:920});
    await page.waitForFunction(() => {
      const button = document.getElementById('send_but');
      if (!button || button.textContent.trim() !== '发送' || document.documentElement.scrollWidth > innerWidth) return false;
      const b = button.getBoundingClientRect();
      return [3,b.height/2,b.height-3].every(y =>
        [5,b.width/2,b.width-5].every(x => document.elementFromPoint(b.x+x,b.y+y) === button));
    });
  }
  console.log('PASS  Send button hit area at 360, 404 and 480 px');
  console.log('PASS  Helper panel and visible workshop consent dialog');
}

async function checkActionOptions(page, options, history) {
  const mode = options.locator('#mode-toggle-btn');
  const tags = options.locator('#tag-toggle-btn');
  const draft = page.locator('#send_textarea');
  const pick = options.locator('.opt-btn');
  assert.equal(await history.locator('#tag-toggle-btn').count(), 1);
  assert(!await history.locator('#tag-toggle-btn').isVisible());
  assert.equal(await mode.innerText(), '替换填入');
  await draft.fill('临时草稿');
  await pick.first().click();
  assert.equal(await draft.inputValue(), '前往海边。');
  await tags.click();
  await mode.click();
  assert.equal(await tags.innerText(), '留标签');
  assert.equal(await mode.innerText(), '追加填入');

  const shell = page.locator('.app-shell.is-codex');
  const initial = await shell.getAttribute('data-ui-theme');
  const viewport = page.viewportSize();
  const colors = new Set();
  for (const theme of ['classic','day','agy','parchment','pine',initial]) {
    if (await shell.getAttribute('data-ui-theme') !== theme) {
      await page.locator('.reader-skin-trigger').click();
      await page.locator('.reader-skin-menu [data-swatch="' + theme + '"]').click();
    }
    for (const frame of [options,history]) {
      await frame.waitForFunction(name => document.documentElement.dataset.tavernPalette === name, theme);
      assert.equal(await frame.locator('.tavern-options-heading').count(), 1);
      assert(!await frame.locator('#theme-toggle-btn').isVisible());
      assert.equal(await frame.evaluate(() => getComputedStyle(document.body).colorScheme),
        await shell.evaluate(n => getComputedStyle(n).colorScheme));
    }
    colors.add(await options.locator('.opt-text').first().evaluate(n => getComputedStyle(n).color));
  }
  assert.equal(colors.size, 5);
  for (const width of [1180, 320, 410]) {
    await page.setViewportSize({width, height:820});
    await options.waitForFunction(wide => {
      const buttons = [...document.querySelectorAll('.opt-btn')];
      const sameRow = buttons[0].offsetTop === buttons[1].offsetTop;
      return sameRow === wide && document.documentElement.scrollWidth <= innerWidth &&
        [...buttons, ...document.querySelectorAll('.pill-btn')].every(el => {
          const r = el.getBoundingClientRect();
          return !r.width || (r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)));
        });
    }, width > 900);
  }
  await page.setViewportSize(viewport);
  assert.equal(await draft.inputValue(), '前往海边。');
  await pick.nth(1).click();
  assert.equal(await draft.inputValue(), '前往海边。\n【交谈】 问候旅人。');
  await mode.click();
  assert.equal(await mode.innerText(), '直接发送');
  await mode.click();
  assert.equal(await mode.innerText(), '只读模式');
  await pick.first().click();
  assert.equal(await draft.inputValue(), '前往海边。\n【交谈】 问候旅人。');
  await tags.click();
  await mode.click();
  await draft.fill('');
  console.log('PASS  Action choices retain mode, tags and drafts across five palettes, two layouts and historical floors');
}

// Exercise late story widgets without sending a real action or touching the imported save.
export async function checkDisplayRules(page,data) {
  assert(path.basename(data).startsWith('codex-verify-') && !fs.lstatSync(data).isSymbolicLink());
  const store=new TavernStorage(data);
  const log=new StoryLogStore(data);
  const key=getActiveStoryKey(store.getConfig());
  const fixture=[
    '<tp>清晨 @ 石桥 | 晴</tp>',
    '<gametxt>验收样例。旅人经过石桥。</gametxt>',
    '<state_bar><物品><名称>铜质罗盘</名称><品质>普通</品质><类型>工具</类型><物品简介>辨认方向。</物品简介><吐槽>朝北。</吐槽></物品></state_bar>',
    '<action_info>',
    ...['战况总览','行动顺序','攻击行动','伤害基准计算','结算清单','战术动作','战意判定','战斗结算','经验结算','生产准备','制作检定','生产结算']
      .flatMap(name=>['{'+name+'}', '| 回合：1 |', '| 旅人 HP 18/20 MP 9/10 SP 3/4 |']),
    '</action_info>',
    '<action_options>1. 【探索】前往海边。\n2. 【交谈】问候旅人。\n3. 【观察】沿着石桥走向港口，看看清晨的渔船都驶向了哪座小岛。\n4. 去看桥头的灯。</action_options>',
    '<summary>旅人到达石桥。</summary>',
    '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
    '<StatusPlaceHolderImpl/>',
  ].join('\n');
  for (const narrative of [
    '<gametxt>天亮了。</gametxt>\n<lilith mood="微笑">早安。</lilith>\n\n远处有座旧桥。\n\n<action_options>1. 旧选项。</action_options>',
    '<gametxt>经过古桥。</gametxt>\n<action_options>1. 问候。\n2. 等待。</action_options>',
    fixture,
  ]) log.appendTurn(key,{userName:'旅人',userMessage:'过桥',narrative});
  await page.setViewportSize({width:376,height:820});
  await page.reload({waitUntil:'domcontentloaded'});
  await resumeCurrentSave(page);
  const battle=await findFrame(page,()=>document.querySelectorAll('.action-panel').length===12);
  await checkCardIcons(battle);
  const headings=battle.locator('.panel-header');
  for (const index of [0,11]) {
    const header=headings.nth(index);
    await header.locator('.panel-toggle').click();
    assert(await header.evaluate(n=>n.classList.contains('collapsed')));
    await header.locator('.panel-toggle').click();
    assert(!await header.evaluate(n=>n.classList.contains('collapsed')));
  }
  const draw=await findFrame(page,()=>!!document.querySelector('#draw-button'));
  await (await draw.frameElement()).evaluate(n=>n.scrollIntoView({block:'start'}));
  // The pulsing button never has two identical bounding boxes. Hit-test it
  // in both documents before sending a real pointer click.
  const button=draw.locator('#draw-button');
  await button.waitFor();
  await page.waitForTimeout(300);
  const b=await button.boundingBox();
  const x=b.x+b.width/2, y=b.y+b.height/2;
  assert(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.tagName==='IFRAME',[x,y]));
  assert(await button.evaluate(n=>{
    const r=n.getBoundingClientRect();
    return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  await page.mouse.click(x,y);
  await draw.locator('#item-list button').first().click();
  await draw.locator('#modal-title').waitFor();
  assert.equal(await draw.locator('#modal-title').innerText(),'铜质罗盘');
  await draw.locator('#modal-close').click();
  const options=await findFrame(page,()=>document.querySelector('.opt-btn')&&document.body.innerText.includes('探索'));
  const noTags=await findFrame(page,()=>document.querySelector('.opt-btn')&&document.body.innerText.includes('问候。'));
  await checkActionOptions(page,options,noTags);
  const last=page.locator('#chat .mes[is_user="false"]').last();
  // Both original fields now have independent fold buttons. Other card-owned HTML details still work.
  for (const [trigger,content] of [['.ff-changebutton','.ff-log'],['.ff-memorybutton','.ff-memory']]) {
    const button=last.locator(trigger);
    const panel=last.locator(content);
    assert.equal(await button.getAttribute('aria-expanded'),'false');
    assert(!await panel.isVisible());
    await button.click();
    await panel.waitFor();
    assert.equal(await panel.locator('.ff-source').count(),1);
    await button.click();
    assert(!await panel.isVisible());
  }
  for (const fold of await last.locator('.story-html-block details').all()) {
    const open=await fold.evaluate(el=>el.open);
    await fold.locator('summary').first().click();
    assert.notEqual(await fold.evaluate(el=>el.open),open);
    await fold.locator('summary').first().click();
  }
  // A historical dialogue can be inline or isolated, depending on whether
  // scoped CSS is followed by prose. Visit the old floor to mount lazy frames.
  const history=page.locator('#chat .mes[is_user="false"]').nth(-3);
  await history.evaluate(n=>n.scrollIntoView({block:'start'}));
  const mount=history.getByText('展开本楼组件',{exact:true}).first();
  if (await mount.isVisible()) await mount.click();
  await page.waitForFunction(()=> {
    const floor=[...document.querySelectorAll('#chat .mes[is_user="false"]')].at(-3);
    const dialog=floor?.querySelector('.lls') || [...(floor?.querySelectorAll('iframe')||[])].map(f=>f.contentDocument?.querySelector('.lls')).find(Boolean);
    return dialog && dialog.offsetWidth>0 && dialog.textContent.includes('早安。');
  });
  console.log('PASS  Historical dialogue, draw and details, 12 battle/crafting sections, options and story folds');
}
