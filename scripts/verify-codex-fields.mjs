// A self-contained reader check. A synthetic save is also safe to use for screenshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TavernStorage } from '../dist/core/storage.js';
import { StoryLogStore, getActiveStoryKey } from '../dist/core/story-log.js';
import { resumeCurrentSave } from './verify-codex-entry.mjs';
import { seedDemo } from './verify-codex-writer.mjs';

const memory =
  '旅人从旧码头抵达灯塔，花了十二枚银币，拿到一把黄铜钥匙。守塔人约他等第一束光穿过雾气，再打开塔顶的门。';
const notes =
  '<recorder_thinking>\n灯塔值守日志\n晨雾尚未散去。铜钥匙已交给旅人，交接记录见第七页。\n</recorder_thinking>';
const scene = '<tp>潮汐历 488 年 · 3 月 15 日-07:30 @ 北境海岸 · 暮潮港-旧码头 | 晴，海面有薄雾</tp>';
const prose =
  '潮水在栈桥底下轻轻一荡。守塔人拎起铜环，挑出一把细长的钥匙，搁在你摊开的掌心。\n\n“等第一束光穿过雾气，再去开塔顶那扇门。”';
const taggedProse = '<gametxt>\n' + prose + '\n</gametxt>';
const initialTime = '潮汐历 488 年 · 3 月 15 日-08:00';
const ops = [
  { op: 'replace', path: '/世界/时间', value: initialTime },
  { op: 'replace', path: '/世界/地点', value: '北境海岸 · 暮潮港-白石灯塔' },
  { op: 'delta', path: '/银币', value: -12 },
  { op: 'add', path: '/黄铜钥匙', value: 1 },
  ...Array.from({ length: 18 }, (_, i) => ({
    op: 'add',
    path: '/灯塔/航标' + (i + 1),
    value: '已点亮 ' + (i + 1),
  })),
];
const status =
  '<UpdateVariable>\r\n<Analysis>交班时间为 08:00。</Analysis>\r\n<JSONPatch>\r\n' +
  JSON.stringify(ops, null, 2).replace(/\n/g, '\r\n') +
  '\r\n</JSONPatch>\r\n</UpdateVariable>';

function openFixture(data) {
  assert(path.basename(data).startsWith('codex-verify-') && !fs.lstatSync(data).isSymbolicLink());
  const store = new TavernStorage(data);
  const log = new StoryLogStore(data);
  const key = getActiveStoryKey(store.getConfig());
  return { store, log, key };
}

export function seedFields(data) {
  assert(path.basename(data).startsWith('codex-verify-') && !fs.lstatSync(data).isSymbolicLink());
  seedDemo(data);
  const { store, log, key } = openFixture(data);
  const previous = {
    世界: { 时间: initialTime.replace('08:00', '07:30'), 地点: '旧码头' },
    银币: 60,
    黄铜钥匙: 0,
  };
  const statData = {
    世界: { 时间: initialTime, 地点: '北境海岸 · 暮潮港-白石灯塔' },
    银币: 48,
    黄铜钥匙: 1,
    灯塔: Object.fromEntries(ops.slice(4).map(({ path, value }) => [path.split('/').at(-1), value])),
  };
  log.appendTurn(key, {
    narrative: '旧码头。\n<summary>旅人来到港口。</summary>',
    memorySummary: '旅人来到港口。',
    statData: previous,
  });
  const summary = '<summary>\n' + memory + '\n</summary>';
  log.appendTurn(key, {
    narrative: [notes, scene, taggedProse, '', summary].join('\n'),
    displayNarrative: [notes, scene, taggedProse, status, summary].join('\n'),
    memorySummary: memory,
    statData,
  });
  store.saveSession({ ...store.getSession('default'), statData, turnCount: 2 });
}

export async function checkFields(page, data, output) {
  const { store, log, key } = openFixture(data);
  const turns = () => log.readTurns(key, true);
  const current = () => turns().at(-1);
  const session = () => store.getSession('default');
  const all = page.locator('.story-paper:has(.astrolabe-floor)');
  const first = all.first(),
    last = all.last();
  const click = async (selector) => last.locator(selector).first().click();
  const editor = page.locator('.field-quick-edit');
  const box = editor.locator('textarea');
  const selected = () => box.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd));
  const save = async (shortcut) => {
    if (shortcut) await box.press('Control+s');
    else await editor.getByRole('button', { name: '保存', exact: true }).click();
    await Promise.race([editor.waitFor({ state: 'hidden' }), editor.getByRole('alert').waitFor()]);
    if (await editor.isVisible()) throw new Error(await editor.getByRole('alert').innerText());
  };
  const capture = async (locator, name) => {
    if (!output) return;
    await locator.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' });
  };
  async function assertClosed() {
    for (const button of ['.ff-veil', '.ff-changebutton', '.ff-memorybutton']) {
      const fold = last.locator(button);
      await fold.waitFor();
      assert.equal(await fold.getAttribute('aria-expanded'), 'false');
      assert(!(await page.locator('[id="' + (await fold.getAttribute('aria-controls')) + '"]').isVisible()));
    }
  }
  await assertClosed();
  await page.setViewportSize({ width: 924, height: 974 });
  await page.mouse.move(0, 0);
  await capture(last, 'collapsed');
  assert.equal(await first.locator('.ff-body-edit').count(), 0);
  assert(await last.getByRole('button', { name: '正文快改', exact: true }).isVisible());
  await click('.ff-veil');
  await capture(last, 'scene');
  await page.setViewportSize({ width: 376, height: 900 });
  await capture(last, 'scene-narrow');
  await page.setViewportSize({ width: 320, height: 730 });
  for (const button of await last.locator('.ff-scene-value, .ff-body-edit, .ff-source').all()) {
    await button.click({ trial: true });
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click('.ff-veil');
  await click('.ff-changebutton');
  assert(!(await last.locator('.ff-memory').isVisible()));
  await click('.ff-memorybutton');
  await last.locator('.ff-memory .ff-source').waitFor();
  assert.equal(await all.count(), 2);
  assert.equal(await first.locator('.ff-memorybutton').getAttribute('aria-expanded'), 'false');
  const baseline = turns();
  await last.locator('.ff-before').filter({ hasText: /^60$/ }).waitFor();
  assert.equal(await last.locator('.ff-item .ff-after').nth(2).innerText(), '48');
  for (const width of [320, 376, 480, 768, 1440, 924]) {
    await page.setViewportSize({ width, height: width === 1440 ? 562 : 974 });
    await last.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    const overflow = await last.evaluate((el) => {
      const parent = el.getBoundingClientRect();
      return [...el.querySelectorAll('.ff-cover button,.ff-foot button,.ff-body-edit')]
        .filter((button) => {
          const b = button.getBoundingClientRect();
          return b.x < parent.left - 1 || b.right > parent.right + 1 || b.width < 12 || b.height < 20;
        })
        .map((button) => button.className);
    });
    assert.deepEqual(overflow, [], 'overflow at ' + width + 'px');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width === 376) await capture(last, 'narrow');
  }
  await page.mouse.move(0, 0);
  await capture(last, 'preview');
  console.log('PASS  Independent folds and visible controls at 320, 376, 480, 768, 1440 and 924 px');
  await click('.ff-veil');
  await click('.ff-changebutton');
  assert(!(await last.locator('.ff-log').isVisible()));
  assert(await last.locator('.ff-reading').isVisible());
  assert(await last.locator('.ff-memory').isVisible());
  await click('.ff-changebutton');
  await click('.ff-veil');
  await click('.ff-more');
  await last.locator('.ff-item').last().click();
  assert.equal(await selected(), '已点亮 18');
  assert(await box.evaluate((el) => el.scrollTop > 0));
  await box.fill('仅测试取消');
  await box.press('Escape');
  await editor.waitFor({ state: 'hidden' });
  assert.deepEqual(turns(), baseline);
  await click('.ff-more');
  await click('.ff-log .ff-source');
  assert.equal(await box.inputValue(), status.replace(/\r\n/g, '\n'));
  const malformed = (await box.inputValue()).replace('"replace"', '"replace');
  await box.fill(malformed);
  await box.press('Control+s');
  await editor.getByRole('alert').waitFor();
  assert.equal(await box.inputValue(), malformed);
  assert.deepEqual(turns(), baseline);
  await editor.getByRole('button', { name: '取消', exact: true }).click();
  console.log('PASS  Long CRLF source, exact last value, Esc, validation and draft retention');
  await page.locator('#send_textarea').fill('未发送的行动');
  await click('.ff-item');
  assert.equal(await selected(), '08:00');
  await capture(editor, 'source');
  await page.keyboard.insertText('08:37');
  await save();
  const revised = initialTime.replace('08:00', '08:37');
  const after = structuredClone(baseline[1].statData);
  after.世界.时间 = revised;
  assert.equal(current().displayNarrative, baseline[1].displayNarrative.replace(initialTime, revised));
  assert.deepEqual(current().statData, after);
  assert.deepEqual(session().statData, after);
  assert.equal(await page.locator('#send_textarea').inputValue(), '未发送的行动');
  await click('.ff-memory .ff-source');
  assert.equal(await selected(), memory);
  await box.fill('修订后只保留这一段。');
  await save(true);
  assert.equal(current().memorySummary, '修订后只保留这一段。');
  assert(current().narrative.includes('<summary>\n修订后只保留这一段。\n</summary>'));
  await click('.ff-veil');
  await click('.ff-sample .ff-source');
  assert.equal(await box.inputValue(), notes);
  await box.fill(notes.replace('第七页', '第八页'));
  await save();
  await click('.ff-source-block:nth-child(2) .ff-source');
  assert.equal(await box.inputValue(), scene);
  await box.fill(scene.replace('07:30', '07:25'));
  await save();
  const rows = last.locator('.ff-scene-value');
  const expectedValues = ['潮汐历 488 年 · 3 月 15 日-07:25', '北境海岸 · 暮潮港-旧码头', '晴，海面有薄雾'];
  assert.deepEqual(await rows.locator('.ff-scene-text').allTextContents(), expectedValues);
  for (const [index, part] of expectedValues.entries()) {
    await rows.nth(index).click();
    assert.equal(await selected(), index === 0 ? '07:25' : part);
    if (index !== 2) {
      await box.press('Escape');
      await editor.waitFor({ state: 'hidden' });
    }
  }
  await page.keyboard.insertText('晴，云开雾散');
  await save(true);
  assert.equal(await last.locator('.ff-weather').innerText(), '晴，云开雾散');
  await click('.ff-veil');
  const beforeBody = current();
  await click('.ff-body-edit');
  assert.equal(await box.inputValue(), prose);
  await box.fill('取消后不应保存');
  await box.press('Escape');
  await editor.waitFor({ state: 'hidden' });
  assert.deepEqual(current(), beforeBody);
  await click('.ff-body-edit');
  await capture(editor, 'body-editor');
  const bodySize = await box.boundingBox();
  assert(bodySize && bodySize.height > 500 && bodySize.width > 600, 'Body editor should fill the reading pane');
  await box.fill(taggedProse);
  await box.press('Control+s');
  await editor.getByRole('alert').waitFor();
  assert.equal(await box.inputValue(), taggedProse);
  assert.deepEqual(current(), beforeBody);
  const newProse = prose.replace('栈桥', '长堤');
  await box.fill(newProse);
  await save(true);
  assert.deepEqual(current(), {
    ...beforeBody,
    narrative: beforeBody.narrative.replace(prose, newProse),
    displayNarrative: beforeBody.displayNarrative.replace(prose, newProse),
  });
  assert.equal(await page.locator('#send_textarea').inputValue(), '未发送的行动');
  await last.getByRole('button', { name: '编辑整楼原文', exact: true }).click();
  const full = page.locator('.floor-editor:not(.field-quick-edit) textarea');
  assert.equal(await full.inputValue(), current().displayNarrative.replace(/\r\n/g, '\n'));
  await full.press('Escape');
  await full.waitFor({ state: 'hidden' });
  console.log(
    'PASS  Scene values and selection, body-only edit, cancellation, protected tags and full pencil',
  );
  const latest = current();
  assert.equal(latest.statData.世界.时间, revised);
  assert.deepEqual(turns()[0], baseline[0]);
  await first.locator('.ff-memorybutton').click();
  await first.locator('.ff-memory .ff-source').click();
  await box.fill('旅人正从港口出发。');
  await save();
  assert.deepEqual(current(), latest);
  assert.deepEqual(session().statData, after);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await resumeCurrentSave(page);
  await assertClosed();
  await click('.ff-memorybutton');
  assert(!(await last.locator('.ff-log').isVisible()));
  await click('.ff-changebutton');
  await last.locator('.ff-when time').waitFor();
  assert.equal(await last.locator('.ff-when time').innerText(), '07:25');
  assert.equal(await last.locator('.ff-weather').innerText(), '晴，云开雾散');
  assert((await last.innerText()).includes('潮水在长堤'));
  await click('.ff-body-edit');
  assert.equal(await box.inputValue(), newProse);
  await box.press('Escape');
  await editor.waitFor({ state: 'hidden' });
  assert.equal(await last.locator('.ff-item .ff-after').first().innerText(), '08:37');
  assert.equal(await last.locator('.ff-memory p').innerText(), '修订后只保留这一段。');
  await click('.ff-veil');
  assert((await last.locator('.ff-reading').innerText()).includes('第八页'));
  await first.locator('.ff-memorybutton').click();
  assert.equal(await first.locator('.ff-memory p').innerText(), '旅人正从港口出发。');
  assert.deepEqual(session().statData, after);
  console.log('PASS  Edited time, memory, notes, start clock and history survive reload. No double debit.');
}
