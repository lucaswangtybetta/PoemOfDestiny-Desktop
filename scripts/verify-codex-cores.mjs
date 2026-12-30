// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
// Exercise the actual external adaptive regex installer on one temporary save per core.
// Fixtures contain just the markup needed for detection, never copies of the remote UI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {TavernStorage} from '../dist/core/storage.js';
import {StoryLogStore, getActiveStoryKey} from '../dist/core/story-log.js';

// Never send a media request to a third party during verification. Give the
// real HTML player 30 seconds of silent PCM at the requested URL. The browser
// still applies the reader's security policy before issuing a request.
export async function installSilentMedia(context) {
  const rate = 8000;
  const bytes = rate * 30;
  const wave = Buffer.alloc(44 + bytes, 128);
  wave.write('RIFF');
  wave.writeUInt32LE(36 + bytes, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate, 28);
  wave.writeUInt16LE(1, 32);
  wave.writeUInt16LE(8, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(bytes, 40);
  await context.route('**/*', route => {
    const request = route.request();
    const {pathname} = new URL(request.url());
    if (request.resourceType() !== 'media' && !/\.(mp3|m4a|ogg|wav|flac|opus|webm|aac|mp4)$|\/site\/audio\//i.test(pathname)) {
      return route.continue();
    }
    return route.fulfill({status:200, contentType:'audio/wav', body:wave});
  });
}

const cases = [
  {
    id: 'giraffe', core: '长颈鹿核心', count: 5,
    text: `<revue>第一幕|启程</revue>

<geju>长夜|夜|云端|云|星光|星|红方</geju>
<geju>晴空|天|海边|海|灯光|灯|蓝方</geju>

<repo>晨曦|晨|灯火|光|星河|河|启程</repo>

<giraffe name="长颈鹿">「幕布已经升起。」</giraffe>

[终焉审判]
Target: 石桥
Desc: 风吹过河面。
Starring: 旅人
Chant: 此刻启程
Finale: 再会`,
  },
  {
    id: 'quixote', core: '堂吉诃德核心', count: 4,
    text: `<quixote mood="激昂">请与我一同启程！</quixote>

<delusion>旧风车|石巨人|快看那边！</delusion>

<charge>成真|越过了高墙</charge>

<deed>义举|守望者|小镇迎来了黎明。</deed>`,
  },
  {
    id: 'otto', core: '奥托·阿波卡利斯核心', entry: '奥托·阿波卡利斯', count: 1,
    text: `> 奥托:「石桥旁的钟响了。」`,
  },
  {
    id: 'leinao', core: '类脑娘', count: 1,
    text: `> 类脑娘:「海边的石头圆圆的。」`,
  },
  {
    id: 'abby', core: '阿比盖尔核心-表', count: 2,
    text: `<Foreigner name="阿比盖尔" mood="高兴">「月光照亮了窗台。」</Foreigner>

<gate_reward><skill><name>夜灯</name><type>辅助</type><quality>普通</quality><cost>2</cost><tags>[光]</tags><effect>照亮前路</effect><desc>一盏小灯</desc><comment>别忘了带上它。</comment></skill></gate_reward>`,
  },
  {
    id: 'abby-alt', core: '阿比盖尔核心-里', count: 2,
    text: `<Foreigner_alter name="阿比盖尔" mood="疑惑">「门后藏着什么？」</Foreigner_alter>

<gate_reward><skill><name>夜灯</name><type>辅助</type><quality>普通</quality><cost>2</cost><tags>[光]</tags><effect>照亮前路</effect><desc>一盏小灯</desc><comment>别忘了带上它。</comment></skill></gate_reward>`,
  },
  {
    id: 'dalian', core: '妲丽安', entry: '妲丽安核心', count: 2,
    text: `<dalian name="妲丽安" mood="高兴">找到一本旧书。</dalian>

<dalian_chant name="灯火" color="#a77053">「翻开下一页。」</dalian_chant>`,
  },
  {
    id: 'nailong', core: '奶龙核心', count: 1,
    text: `<nailong name="奶龙" tag="唐" num="1">桥下有好多鱼！</nailong>`,
  },
  {
    id: 'nightingale', core: '小夜莺核心', count: 1,
    text: `> 小夜莺:「树林里传来了歌声。」`,
  },
  {
    id: 'amiya', core: '阿米娅核心', count: 4,
    text: `<amiya mood="平静">这封信请您收好。</amiya>

<recruit>
★5 | 星灯 | 辅助 | 灯光 | 照亮石桥
★3 | 石桥 | 守卫 | 山谷
</recruit>`,
  },
  {
    id: 'aria', core: '艾莉亚', entry: '艾莉亚核心', count: 5,
    text: `<ellia name="艾莉亚" mood="微笑">「我们到达了月光港。」</ellia>

<tp>清晨 @ 桥边 | 晴</tp>[journal:So-Called]
Boneless:: 2
Drawing:: 月光港
ImpastoI:: 初来乍到。
ImpastoII:: 河水清澈。
ImpastoIII:: 约定相见。
Glazing:: 抵达。
Ébauche:: 等待
Vignette:: 日出时分
[/journal]

<ellia_suggestion>[viva la vida]在旧桥等到日出。</ellia_suggestion>

[album:Voyager]
Title:: 守桥人
Identity:: 旅人
Ability:: 引路
Motivation:: 寻找家乡
Ellia's Note:: 归来
[/album]

[Ticket:Tu, was du willst]
Title:: 晨光
Color:: #36859b
Date:: 5月21日
Place:: 旧桥
Macro:: 天空
Micro:: 水滴
Story:: 看到了黎明。
[/Ticket]`,
  },
  {
    id: 'lilith', core: '莉莉丝', entry: '莉莉丝核心', count: 5,
    text: `<hunt_end>成功|归来</hunt_end>

<lilith mood="微笑">天亮了。</lilith>

<hunt>
代号：拾光
目标：灯塔
</hunt>

<eros_shop>
货源：远方
</eros_shop>`,
  },
  {
    id: 'tsukumo', core: '九十九夜梦', entry: '读者核心', count: 2,
    text: `<dream>纸上有一封来自远方的信。</dream>

<booksea-game>测试书页</booksea-game>`,
  },
  {
    id: 'lily', core: 'lily核心', count: 0,
    text: `> 莉莉:「白百合开花了。」`,
  },
  {
    id: 'unn', core: 'UNN演播室核心', count: 0,
    text: `> 多尼·沃米里安: 「今天是晴天。」`,
  },
  {
    id: 'gawain', core: '高文·塞西尔核心', count: 0,
    text: `> 高文:「河面升起了雾。」

> 琥珀:「走吧。」`,
  },
  {
    id: 'null', core: 'null核心', count: 0,
    text: `石桥上，旅行者迎着晨光走来。`,
  },
  {
    id: 'ancestor', core: '先祖', count: 0,
    text: `> 先祖:「长夜将尽。」`,
  },
  {
    id: 'merlin', core: '梅林核心', count: 0,
    text: `> 梅林: 「河面很平静。」`,
  },
  {
    id: 'chacha', core: '茶茶核心', count: 0,
    text: `> 茶茶:「风车转起来啦。」`,
  },
];
export const coreIds = cases.map(item => item.id);
const entryName = item => '[本体][命定系统]' + (item.entry ?? item.core) + '(';

export function seedCore(data, id, readerTheme) {
  assert(path.basename(data).startsWith('codex-verify-') && !fs.lstatSync(data).isSymbolicLink());
  const sample = cases.find(item => item.id === id);
  assert(sample, 'Unknown core: ' + id);
  const store = new TavernStorage(data);
  const config = store.getConfig();
  const key = getActiveStoryKey(config);
  const card = store.getCard(config.activeCardId);
  assert.match(card.name, /命定之诗与黄昏之歌\s*v4\.3/);
  const session = store.getSession('default');
  const scopes = session.scopedVariables ??= {};
  const chats = scopes.chatByStoryKey ??= {};
  const chat = chats[key] ??= {};
  for (const item of cases) {
    const entry = card.embeddedLorebook.entries.find(e => e.comment?.startsWith(entryName(item)));
    assert(entry, 'Missing core ' + item.core);
    entry.enabled = item === sample;
  }
  if (id === 'lilith') {
    // Both an open shop and at least 3000 FP are required by this UI.
    // Do not depend on a particular source save having sufficient currency.
    session.statData.命运点数 = 3600;
    session.statData.关系列表 = Object.fromEntries(Array.from({length:15}, (_,i) =>
      ['守桥人' + i, {命定契约:true, 好感度:100}]));
    session.statData.事件 = {...session.statData.事件, 莉莉丝核心:{开店:true}};
  }
  chat.系统核心 = sample.core;
  if (id === 'tsukumo') chat.dream_visual_theme = readerTheme ?? 'cafe';
  delete chat.system_skin;
  // Remove any previously installed groups, including those without the common prefix.
  const installed = new Set(chat.adaptive_regex_names ?? []);
  card.regexScripts = card.regexScripts.filter(({scriptName}) =>
    !installed.has(scriptName) && !/^(命定核心-|长颈鹿|读者对话渲染|普罗泰利西翁-书海迷宫)/.test(scriptName));
  const baseline = new Set(card.regexScripts.map(rule => rule.scriptName));
  chat.adaptive_regex_names = [];
  store.saveCard(card);
  store.saveSession(session);
  new StoryLogStore(data).appendTurn(key, {
    userName: '旅人', userMessage: '清晨出发',
    narrative: '<gametxt>天色渐明。</gametxt>\n\n' + sample.text + '\n\n<StatusPlaceHolderImpl/>',
  });
  return {
    sample, readerTheme,
    readRules() {
      const saved = new TavernStorage(data);
      const chat = saved.getSession('default').scopedVariables.chatByStoryKey[key];
      const rules = saved.getCard(config.activeCardId).regexScripts
        .filter(r => !r.disabled && !baseline.has(r.scriptName)).map(r => r.scriptName);
      return {core:chat.系统核心, names:chat.adaptive_regex_names, rules};
    },
  };
}

async function until(page, probe, message) {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value;
    await page.waitForTimeout(180);
  }
  throw Error(message);
}

// Restrict checks to the test reply. The original story and greeting often
// include similar controls with different handlers.
async function framesOf(floor) {
  const frames = [];
  for (const el of await floor.locator('iframe').all()) {
    const frame = await (await el.elementHandle()).contentFrame();
    if (frame) frames.push(frame);
  }
  return frames;
}

async function checkImage(frame, selector) {
  const image = frame.locator(selector).first();
  // Animated portraits never meet Playwright's stable-position criterion.
  await image.evaluate(n => n.scrollIntoView({block:'nearest'}));
  const width = await image.evaluate(async n => {
    if (n instanceof HTMLImageElement) { await n.decode(); return n.naturalWidth; }
    const src = getComputedStyle(n).backgroundImage.match(/^url\("(.+)"\)$/)?.[1];
    if (!src || src.includes('getvar::')) return 0;
    const img = new Image();
    img.src = src;
    await img.decode();
    return img.naturalWidth;
  });
  assert(width > 0, selector + ' failed to decode');
}

// Test the centre and all four edges, including a sticky action immediately
// above bottom navigation. A successful click alone can miss partial overlap.
async function checkEdges(control) {
  const result = await control.evaluate(n => {
    const b = n.getBoundingClientRect();
    const inside = b.width >= 16 && b.height >= 16 && b.left >= -1 && b.right <= innerWidth + 1 &&
      b.top >= -1 && b.bottom <= innerHeight + 1;
    const hits = [b.left+8, b.x+b.width/2, b.right-8].every(x =>
      [b.top+5, b.y+b.height/2, b.bottom-5].every(y => n.contains(document.elementFromPoint(x,y))));
    return inside && hits && getComputedStyle(n).visibility === 'visible' ? '' :
      JSON.stringify([n.className, n.innerText.slice(0,22), b.left, b.top, b.right, b.bottom]);
  });
  assert(!result, 'Clipped or covered control ' + result);
}

async function checkBook(page, floor, book, shot) {
  const name = book ? 'book' : 'terminal';
  const frameId = book ? 'quixote-core-book' : 'amiya-core-terminal';
  const open = book ? '.custom-qx-open' : '.custom-amy-open';
  const reply = floor.locator('.tavern-message-controls');
  for (const cls of book ? ['qx','qxd','qxc','qxe'] : ['amy','amr']) {
    await reply.locator('.custom-' + cls).first().waitFor();
  }
  if (!book) {
    const text = await floor.innerText();
    assert(text.includes('星灯') && text.includes('灯光') && text.includes('石桥') && text.includes('未持有'));
  }
  await checkImage(floor, '.tavern-message-controls img');
  await floor.locator(open).first().click();
  const overlay = page.locator('iframe#' + frameId);
  await overlay.waitFor();
  const frame = await (await overlay.elementHandle()).contentFrame();
  const selector = book ? '.bk-tabs button' : '.tm-nav button';
  const close = book ? '.bk-close' : '.tm-close';
  await frame.locator(selector).first().waitFor();
  await frame.waitForFunction(() => document.head.querySelector('style[data-tavern-core-panel]'));
  await page.waitForTimeout(800);
  await shot(name);
  const expected = book ? ['legend','vow','library','satchel','promote','lady'] : ['recruit','forge','contract','cradle'];
  assert.deepEqual(await frame.locator(selector).evaluateAll(tabs => tabs.map(t => t.dataset.tab)), expected);
  for (const width of [860,626,425,360,320]) {
    await page.setViewportSize({width,height:790});
    await page.waitForTimeout(250);
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const b of await frame.locator(selector + ', ' + close).all()) await checkEdges(b);
  }
  for (const tab of expected) {
    const button = frame.locator(selector + '[data-tab="' + tab + '"]');
    await button.click();
    await page.waitForTimeout(380);
    assert(await button.evaluate(n => n.classList.contains('on')), tab);
    for (const b of await frame.locator('button:visible').all()) {
      const rect = await b.evaluate(n => {
        const r = n.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight, n.innerText.slice(0,20)];
      });
      assert(rect[0] >= -1 && rect[2] <= rect[4]+1, tab + ' ' + JSON.stringify(rect));
    }
    for (const b of await frame.locator('.tm-dock button:visible').all()) await checkEdges(b);
    if (tab === 'contract') {
      const dock = frame.locator('.ct-dock button');
      assert(await dock.isDisabled());
      assert(await dock.evaluate(n => n.getBoundingClientRect().bottom <= document.querySelector('.tm-nav').getBoundingClientRect().top));
    }
    await shot(name + '-' + tab);
    if (tab === 'legend') {
      const row = frame.locator('.lg-vision-main .bk-row-end').first();
      await row.evaluate(n => n.scrollIntoView({block:'center'}));
      await page.waitForTimeout(450);
      const actions = await row.locator('button:visible').all();
      assert.equal(actions.length, 2);
      for (const control of actions) await checkEdges(control);
      await shot('book-actions');
    }
  }
  await frame.locator(close).click();
  await overlay.waitFor({state:'hidden'});
  if (book) {
    const messages = await page.locator('#chat .mes').count();
    await floor.locator('.custom-qxd-go').first().click();
    await page.waitForFunction(() => document.querySelector('#send_textarea').value.includes('旧风车→石巨人'));
    assert.equal(await page.locator('#chat .mes').count(), messages);
  } else {
    await floor.locator('.custom-amr-open').first().click();
    await overlay.waitFor();
    await overlay.contentFrame().locator(close).click();
  }
}

async function checkStage(frames, find, shot) {
  assert.match(await (await find('.enemy-side')).locator('body').innerText(), /Revue Starlight.*第一幕/);
  const controls = [];
  for (const f of frames) controls.push(...await f.locator('label.replay-switch').all());
  assert.equal(controls.length, 4);
  for (const control of controls) {
    await control.evaluate(n => n.scrollIntoView({block:'center'}));
    await checkEdges(control);
    assert.equal(await control.evaluate(n => getComputedStyle(n).opacity), '1');
    for (const state of [true,false]) {
      await control.click();
      assert.equal(await control.locator('input').isChecked(), state);
      assert.equal(await control.evaluate(n => n.parentElement.scrollTop), 0);
    }
  }
  // Advance only the finite entrance effects for still captures.
  for (const f of frames) {
    if (await f.locator('label.replay-switch').count()) {
      await f.evaluate(() => document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity)
        .forEach(a => a.finish()));
    }
  }
  for (const cls of ['enemy-side','player-side','revue-card','revue-ultimate-mech','opera-card']) {
    const f = await find('.' + cls);
    const el = f.locator('.' + cls).first();
    assert((await el.innerText()).trim());
    await shot(cls, el);
  }
}

async function checkGate(find, shot) {
  const frame = await find('#silver-key-btn');
  const key = frame.locator('#silver-key-btn');
  const gate = frame.locator('#gate-root');
  const stable = async () => {
    const height = await gate.evaluate(n => n.clientHeight);
    await frame.page().waitForTimeout(340);
    assert(height >= 400 && height < 1000, 'Reward height ' + height);
    assert.equal(await gate.evaluate(n => n.clientHeight), height);
  };
  await stable();
  await key.click();
  const orb = frame.locator('.skill-orb');
  await orb.waitFor();
  await orb.click();
  await frame.locator('#modal-card').waitFor();
  await frame.page().waitForTimeout(440);
  assert.match(await frame.locator('#modal-card').innerText(), /夜灯/);
  await checkEdges(frame.locator('#modal-close'));
  await shot('reward', frame.locator('#modal-card'));
  await frame.locator('#modal-close').click();
  await frame.locator('#modal-card').waitFor({state:'hidden'});
  await stable();
}

async function checkAria(find) {
  const menu = (await find('.ellia-v2-settings-button')).locator('.ellia-v2-settings-button');
  for (const open of ['true','false']) {
    await menu.click();
    await menu.page().waitForTimeout(640);
    assert.equal(await menu.getAttribute('aria-expanded'), open);
  }
  const journal = await find('.stx-shell');
  for (const cls of ['stx-font-inc','stx-font-reset','stx-ink-switch','stx-star-btn','stx-prophecy-close']) {
    await journal.locator('.' + cls).click();
    if (cls === 'stx-star-btn') await journal.locator('.is-prophecy-open').waitFor();
  }
  await journal.locator('.is-prophecy-open').waitFor({state:'hidden'});
  const suggestion = await find('.ellia-suggestion-save-box');
  assert.equal(await suggestion.locator('.ellia-suggestion-save-box.is-error').count(),0);
  await suggestion.locator('.ellia-suggestion-save-button').click({trial:true});
  const album = await find('.voyager-shell');
  for (let i = 1; i <= 2; i++) await album.locator('.voyager-action[data-next="' + i + '"]').click();
  await album.locator('#voyager-copy-btn').click({trial:true});
  const ticket = await find('.et-layout-wrap-v9');
  for (const [trigger, checkbox] of [['.et-stamp-real-v9','.et-fold-check-v9'],['.et-container-v9','.et-toggle-v9']]) {
    for (const state of [true, false]) {
      await ticket.locator(trigger).click();
      await ticket.page().waitForTimeout(770);
      assert.equal(await ticket.locator(checkbox).isChecked(), state);
    }
  }
}

async function checkPlayer(page, frame, shot) {
  const record = frame.locator('#record-btn');
  const track = frame.locator('#track-btn');
  const audio = page.locator('#reader-core-controller').contentFrame().locator('#bgm-player');
  const original = page.viewportSize();
  const widths = [320,425,665,768,970];
  for (const width of widths) {
    await page.setViewportSize({width, height:930});
    await page.waitForTimeout(640);
    await record.evaluate(n=>n.scrollIntoView({block:'center'}));
    await page.waitForTimeout(200);
    await shot('music-' + width);
    await checkEdges(record);
    await checkEdges(track);
    assert(await frame.evaluate(() => {
      const body = document.querySelector('.text-body-royal').getBoundingClientRect();
      return ['#record-btn','#track-btn'].every(sel => {
        const b = document.querySelector(sel).getBoundingClientRect();
        return b.bottom <= body.top || b.top >= body.bottom || b.right <= body.left || b.left >= body.right;
      });
    }), 'Player covers the letter body at width ' + width);
  }
  await page.setViewportSize(original);
  await page.waitForTimeout(730);
  await record.click({timeout:3500});
  await until(page, () => audio.evaluate(a => !a.paused && a.currentTime > 0.25 && a.duration === 30),
    'The record did not play the local silent sample');
  await frame.locator('#record-btn[aria-label="暂停音乐"]').waitFor({timeout:3500});
  await shot('playing');
  await record.click({timeout:3500});
  await until(page, () => audio.evaluate(a => a.paused && !a.error), 'The record did not pause');
  await frame.locator('#record-btn[aria-label="播放音乐"]').waitFor({timeout:3500});
  const paused = await audio.evaluate(a => ({url:a.currentSrc, time:a.currentTime}));
  await track.click();
  const lobby = page.locator('#dlb-overlay');
  await lobby.waitFor();
  await page.waitForFunction(() => document.querySelector('#dlb-art')?.naturalWidth > 0);
  await page.waitForTimeout(720);
  const menuPlayer = lobby.locator('#dlb-jplay:visible');
  await menuPlayer.click({timeout:4500});
  await until(page, () => audio.evaluate((a, pos) => !a.paused && !a.error && a.currentSrc === pos.url && a.currentTime > pos.time, paused),
    'Menu did not resume the same track');
  await shot('jukebox');
  await menuPlayer.click({timeout:4500});
  await until(page, () => audio.evaluate(a => a.paused && !a.error), 'Menu did not pause playback');
  await lobby.locator('[data-dlb="jukelist"]:visible').last().click({timeout:4500});
  const playlist = lobby.locator('#dlb-trackpop');
  await playlist.waitFor({timeout:4500});
  const tracks = playlist.locator('[data-dlb="track"]:visible');
  assert(await tracks.count() > 1, 'No tracks in the album list');
  await shot('playlist');
  await tracks.nth(1).click({timeout:4500});
  await until(page, () => audio.evaluate((a, url) => a.currentSrc !== url && !a.paused && !a.error && a.duration === 30, paused.url), 'Track selection failed');
  await menuPlayer.click({timeout:4500});
  await until(page, () => audio.evaluate(a => a.paused && !a.error), 'New track did not pause');
  await lobby.locator('[data-dlb="close"]:visible').first().click();
  await lobby.waitFor({state:'hidden'});
  await record.press('Enter');
  await frame.locator('#record-btn[aria-label="暂停音乐"]').waitFor({timeout:3500});
  await record.press('Space');
  await frame.locator('#record-btn[aria-label="播放音乐"]').waitFor({timeout:3500});
  assert(await audio.evaluate(a => a.paused && !a.error));
  // Confirm all three album hosts in the actual child frame. These
  // non-existent fixture paths are served only by installSilentMedia.
  const checks = await frame.evaluate(async () => {
    const sources = ['sharkpan.xyz/f/', 'img.baibai.cv/f/', 'files.catbox.moe/'];
    return Promise.all(sources.map(source => new Promise(resolve => {
      const sample = new Audio();
      sample.onloadedmetadata = () => resolve(sample.duration);
      sample.onerror = () => resolve(0);
      sample.src = 'https://' + source + 'tavern-fixture/silent.wav';
      sample.load();
    })));
  });
  assert.deepEqual(checks, [30,30,30]);
  console.log('PASS  Three album hosts, playback by pointer and keyboard, track selection and ' +
    widths.join('/') + 'px hit areas with local silent samples');
}

async function checkLetter(page, find, shot, theme = 'cafe') {
  // The optional notice can arrive after the player becomes interactive.
  // Only close it in this temporary save. Never choose an update action.
  const notice = page.locator('#cpl-overlay .cpl-head')
    .filter({has:page.locator('.cpl-title').filter({hasText:'检查更新'})}).locator('.cpl-close');
  const closeNotice = async () => {
    if (await notice.isVisible()) await notice.click();
  };
  if (theme !== 'summer') await page.addLocatorHandler(notice, closeNotice);
  const frame = await find('.envelope-casing');
  const game = await find('#booksea-game');
  const launch = game.locator('#booksea-actions button').first();
  await launch.waitFor();
  assert.match(await launch.innerText(), /打开迷宫|迷宫模式/);
  await launch.click({trial:true, timeout:4500});
  await page.waitForTimeout(2800);
  // The summer wind chime and mailbox never stop moving. Click the visible
  // target like a user, then check whether the right component responded.
  const clickMail = async control => {
    if (theme !== 'summer') return control.click({timeout:4500});
    await closeNotice();
    await control.evaluate(n=>n.scrollIntoView({block:'center'}));
    await page.waitForTimeout(220);
    const bounds = await control.boundingBox();
    assert(bounds && bounds.width > 0 && bounds.height > 0);
    await page.mouse.click(bounds.x + bounds.width/2, bounds.y + bounds.height/2);
  };
  const tab = frame.locator('.flower-btn');
  for (const open of [false,true]) {
    await clickMail(tab);
    await page.waitForTimeout(700);
    assert.equal(await tab.evaluate(n=>n.closest('details').open), open);
  }
  await clickMail(frame.locator('.envelope-casing'));
  await frame.locator('.letter-interaction[open]').waitFor({state:'attached',timeout:2800});
  await page.waitForTimeout(1500);
  await checkImage(frame, 'img[alt="Dream"]');
  const active = await frame.locator('html').getAttribute('data-dream-theme');
  console.log('Letter theme', active);
  assert.equal(active,theme);
  if (theme === 'summer') await closeNotice();
  await shot('letter');
  await checkPlayer(page, frame, shot);
  const shortcuts = [page.locator('#qr--bar button').filter({hasText:'夜梦菜单'})];
  if (theme !== 'ink') shortcuts.push(frame.locator('#menu-trigger'));
  for (const control of shortcuts) {
    await control.click();
    const menu = page.locator('#dlb-overlay');
    await menu.waitFor();
    await page.waitForFunction(() => document.querySelector('#dlb-art')?.naturalWidth > 0);
    await page.waitForTimeout(720);
    await shot('menu');
    await menu.locator('[data-dlb="close"]:visible').first().click();
    await menu.waitFor({state:'hidden'});
  }
  assert.equal(await page.locator('#dfb').isVisible(), false);
  if (theme !== 'summer') await page.removeLocatorHandler(notice);
}

async function checkLilith(page, floor, find, shot) {
  const frame = await find('.succubus-seal-wrapper');
  assert(await frame.evaluate(() => ['.top-crest-wrapper','.bottom-crest-wrapper'].every(selector => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
  })), 'Cropped dialogue ornaments');
  await frame.locator('.darling-toggle-wrapper').click();
  await frame.locator('.fate-lovers-box.active').waitFor();
  const track = frame.locator('.fate-hearts-track');
  assert.equal(await track.locator('.fate-heart-node').count(), 15);
  await frame.locator('.fate-nav-arrow.next').click();
  await frame.waitForFunction(() => document.querySelector('.fate-hearts-track').scrollLeft > 0);
  await page.waitForTimeout(500);
  await frame.locator('.fate-nav-arrow.prev').click();
  await frame.locator('.darling-toggle-wrapper').click();
  assert.match(await floor.innerText(), /狩猎 · 成功/);
  for (const [action, name] of [['shop','shop'],['hunt','board']]) {
    await floor.locator('.custom-open-'+action).first().click();
    const overlay = page.locator('#lilith-core-overlay');
    const close = overlay.contentFrame().locator('.' + name + '-close-btn');
    await close.waitFor();
    await page.waitForTimeout(750);
    await shot(name);
    await close.click();
    await overlay.waitFor({state:'hidden'});
  }
}

const dialogues = {
  otto: ['.gold-glow-border', '钟响了'],
  leinao: ['[style*="background-image"]', '海边的石头', '[style*="background-image"]'],
  abby: ['.abby-yog-card', '月光照亮', '.portrait-inner'],
  'abby-alt': ['.abby-void-layout', '门后藏着', '.portrait-inner'],
  dalian: ['.phantom-library-container', '旧书', '.portrait-inner'],
  nailong: ['.nailong-container', '好多鱼', '.portrait-img'],
  nightingale: ['.nc', '树林里'],
};

export async function checkCore(page, audit, ready, output) {
  const {sample, readRules} = audit;
  const {id, core, count} = sample;
  const floor = page.locator('#chat .mes[is_user="false"]').last();
  await floor.waitFor();
  await until(page, ready, 'Adaptive regex installer did not finish');
  // The card rules and their names are persisted in two separate writes.
  await until(page, () => {
    const {rules, names} = readRules();
    return rules.length === count && names.length === count;
  }, 'Missing rules or saved rule names for ' + core);
  await page.waitForTimeout(1700);
  const state = readRules();
  assert.equal(state.core, core);
  assert.equal(state.rules.length, count);
  assert.deepEqual(state.names.slice().sort(), state.rules.slice().sort());
  // The paragraph is the entire gametxt. Character widgets follow its closing tag.
  const pencil = floor.getByRole('button', {name: '正文快改', exact: true});
  await pencil.click();
  const prose = page.locator('.field-quick-edit textarea');
  assert.equal(await prose.inputValue(), '天色渐明。', 'Unexpected content in ' + core + ' body editor');
  await prose.press('Escape');
  await prose.waitFor({state: 'hidden'});
  const find = selector => until(page, async () => {
    for (const f of await framesOf(floor)) if (await f.locator(selector).count()) return f;
  }, 'Missing widget ' + selector);
  const launch = page.locator('.status-launcher');
  const detached = await launch.isVisible();
  if (detached) await launch.click();
  const status = detached ? page.locator('.status-dialog iframe').contentFrame() :
    await find('[class*="TitleBar-module__btn"]');
  await status.locator('[class*="TabBar-module__item"]').first().waitFor();
  assert.equal(await status.locator('[class*="TitleBar-module__btn"]').count(),3);
  assert.match(await status.locator('body').innerText(), /地图/);
  if (detached) await page.getByRole('button', {name:'关闭状态栏'}).click();
  const shot = async (name, node) => {
    if (!output) return;
    const file = path.join(output,id+'-'+name+'.png');
    if (!node) return page.screenshot({path:file});
    await node.evaluate(n => n.scrollIntoView({block:'center'}));
    await page.waitForTimeout(220);
    await node.screenshot({path:file, timeout:5000});
  };
  const frames = await framesOf(floor);
  // A styled dialogue can be much narrower than its iframe. Its margins
  // should show the surrounding story paper, without another panel.
  const surfaces = await floor.locator('.inline-widget-wrap').evaluateAll(nodes => nodes.map(n => {
    const css = getComputedStyle(n);
    return [css.backgroundColor, css.backgroundImage, css.boxShadow, css.borderWidth];
  }));
  if (dialogues[id] || id === 'lilith') assert(surfaces.length > 0, 'Expected embedded components in ' + core);
  for (const surface of surfaces) {
    assert.deepEqual(surface, ['rgba(0, 0, 0, 0)','none','none','0px'], 'Unexpected widget frame in ' + core);
  }
  const text = await floor.innerText();
  assert(text.includes('天色渐明。'));
  for (const f of frames) {
    const height = await f.evaluate(() => innerHeight);
    assert(height > 16 && height < 3000, core + ' has a collapsed or runaway frame: ' + height);
  }
  await floor.evaluate(n => n.scrollIntoView({block:'start'}));
  await page.waitForTimeout(380);
  await shot('main');
  if (dialogues[id]) {
    const [selector, line, portrait] = dialogues[id];
    const frame = await find(selector);
    assert((await frame.locator('body').innerText()).includes(line));
    if (portrait) await checkImage(frame,portrait);
    if (id === 'dalian') {
      await frame.locator('.spell-summary').click();
      assert.match(await frame.locator('details[open]').innerText(), /翻开下一页/);
    }
    if (id.startsWith('abby')) await checkGate(find, shot);
  } else if (id === 'giraffe') await checkStage(frames, find, shot);
  else if (id === 'quixote' || id === 'amiya') await checkBook(page, floor, id === 'quixote', shot);
  else if (id === 'aria') await checkAria(find);
  else if (id === 'tsukumo') await checkLetter(page, find, shot, audit.readerTheme);
  else if (id === 'lilith') await checkLilith(page, floor, find, shot);
  else {
    assert.equal(count,0);
    for (const line of sample.text.split('\n').filter(Boolean)) assert(text.includes(line.replace(/^> /,'')),line);
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('PASS  ' + core + ' · ' + count + ' adaptive rules · ' + frames.length + ' visible frames');
}
