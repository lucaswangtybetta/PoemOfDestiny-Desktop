// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StatusAvatars } from '../src/ui/reader/StatusAvatars';
import { ImageLibrary } from '../src/ui/illustration/ImageLibrary';
import type { AppRpcClient } from '../src/ui/app-rpc';
import { deletionTargets, type DeleteChoice, type ImageLibrary as Gallery, type PortraitRoster } from '../src/core/art-gallery';
import css from '../src/ui/illustration/image-library.css?inline';
import defaults from '../src/ui/illustration/illustration.css?inline';
import formStyle from '../src/ui/illustration/hero-profile.css?inline';
import { appearanceTemplate, type HeroAppearance } from '../src/core/hero-appearance';

const scope = { cardId: 'test', chatSlot: 'current' };
const now = Date.now();
const root = createRoot(document.querySelector('#root')!);
const gallery: Gallery = { asOf: now, revision: 'demo', unreadable: 0, items: Array.from({ length: 13 }, (_, index) => ({
  id: String(index), group: 'art', title: '图' + index, painter: 'comfyui', model: 'test', seed: '0', width: 200, height: 100,
  bytes: 500, created: new Date(now - index * 3600_000 * 4).toISOString(),
})) };
const roster: PortraitRoster = { painter: 'comfyui', people: [
  { name: 'Guide', player: true, revision: 'A', base: { fields: appearanceTemplate(), saved: false, built: false } },
  { name: '阿青', archive: 'local', revision: 'B' },
] };
const changes: Record<string, unknown>[] = [];
const photo = document.createElement('canvas');
photo.width = 200;
photo.height = 100;
const ctx = photo.getContext('2d')!;
ctx.fillStyle = '#fa0011';
ctx.fillRect(0, 0, 100, 100);
ctx.fillStyle = '#0000dd';
ctx.fillRect(100, 0, 100, 100);
const asset = { name: 'test.png', url: photo.toDataURL() };
let finish = false;
const app: AppRpcClient = {
  async callServerTool({ arguments: args }) {
    const { request: r } = args!.params as { request: Record<string, unknown> };
    const response = (result: unknown) => ({ content: [], structuredContent: { result: structuredClone(result) } });
    if (r.cardId !== scope.cardId || r.chatSlot !== scope.chatSlot) throw Error('wrong scope');
    if (r.op === 'libraryAsset') return response(asset);
    if (r.op === 'imageLibrary') return response(gallery);
    if (r.op === 'portraitRoster') {
      if (finish) roster.people[0].portrait = { result: { id: '0', group: 'art' } };
      return response(roster);
    }
    changes.push(r);
    if (r.op === 'saveHeroProfile') {
      const row = roster.people[0];
      row.base = { saved: true, built: false, fields: r.fields as HeroAppearance };
      row.revision = 'saved';
      return response(row);
    }
    if (r.op === 'buildCharacter') {
      const row = roster.people.find(item => item.name === r.name)!;
      if (row.base?.saved) row.base.built = true;
      row.archive = 'local';
      row.revision += '+';
      return response(roster.people.slice(1));
    }
    if (r.op === 'renderAvatar') {
      roster.people[0].portrait = { state: 'painting' };
      return response(roster);
    }
    if (r.op === 'deleteImages') {
      const remove = deletionTargets(gallery, r.choice as DeleteChoice);
      gallery.items = gallery.items.filter(item => !remove.includes(item));
      return response(gallery);
    }
    throw Error('unexpected request');
  },
};

async function until(test: () => unknown) {
  for (let i = 0; i < 220; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 16));
  }
  throw Error('timeout: ' + test + ' ' + document.body.innerText.slice(-100));
}
function button(text: string, host: ParentNode = document) {
  return [...host.querySelectorAll('button')].find(b => b.textContent === text)!;
}

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = defaults + css + formStyle;
  const frame = document.body.appendChild(document.createElement('iframe'));
  frame.width = '385';
  frame.height = '425';
  const doc = frame.contentDocument!;
  doc.body.innerHTML = '<main id="status-window" style="height:1500px"><div class="Status__heroIdentity--test"></div></main>';
  doc.head.appendChild(doc.createElement('style')).textContent = '\uFEFF.ConfirmModal-module__overlay--test{position:fixed}';
  const data = {};
  flushSync(() => root.render(<StatusAvatars doc={doc} art={{ app, scope }} snapshot={data} />));
  await until(() => doc.body.innerText.includes('基础资料待填写'));
  button('填写资料', doc).click();
  await until(() => button('保存基础资料'));
  const form = () => document.querySelector<HTMLDialogElement>('.hero-profile')!;
  if (form().querySelectorAll('input').length !== 18 || [...form().querySelectorAll('input')].some(i => !i.value))
    throw Error('missing template values');
  button('取消', form()).click();
  await until(() => !form());
  if (changes.length) throw Error('opening the editor should not call the model or save data');
  let saved: File | undefined;
  function open(name: string) {
    const div = doc.body.appendChild(doc.createElement('div'));
    div.className = 'ConfirmModal-module__overlay--test';
    div.innerHTML = '<div class="AvatarActionModal-module__modal--test">' +
      '<span class="atlasAvatarTitle">' + name + '头像<button class="atlasAvatarClose"></button></span>' +
      '<div class="ConfirmModal-module__content--test"><div class="AvatarActionModal-module__panel--test">' +
      '<input type="file"></div></div></div>';
    div.querySelector('button')!.onclick = () => div.remove();
    div.querySelector('input')!.onchange = event => {
      saved = (event.target as HTMLInputElement).files?.[0];
      div.remove();
    };
    return div;
  }
  const hero = open('主角');
  await until(() => button('从图库选择', hero));
  const rect = hero.getBoundingClientRect();
  if (rect.top !== 0 || rect.height !== frame.clientHeight || !button('生成头像', hero).disabled)
    throw Error('avatar outside viewport, or enabled before archive');
  if (!button('生图建档', hero).disabled) throw Error('builder must wait for a profile');
  button('填写资料', hero).click();
  await until(() => button('保存基础资料'));
  const field = (name: string) => form().querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  const edit = (name: string, value: string) => {
    const node = field(name);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  };
  edit('nose', '');
  await until(() => field('nose').value === '');
  button('保存基础资料').click();
  await until(() => field('nose').getAttribute('aria-invalid') === 'true');
  if (changes.length || document.activeElement !== field('nose')) throw Error('failed to validate nose');
  edit('eyes', '含笑圆眼'); edit('nose', '清晰的鼻梁'); edit('lips', '淡粉色唇峰');
  await until(() => field('nose').getAttribute('aria-invalid') === 'false');
  button('保存基础资料').click();
  await until(() => !form() && button('生图建档', hero)?.disabled === false);
  if (changes.length !== 1 || changes[0].op !== 'saveHeroProfile' || !button('生成头像', hero).disabled)
    throw Error('basic save must not start a build or enable generation');
  button('编辑资料', hero).click();
  await until(() => form());
  if (field('eyes').value !== '含笑圆眼' || field('nose').value !== '清晰的鼻梁' || field('lips').value !== '淡粉色唇峰')
    throw Error('saved values not restored');
  button('取消', form()).click();
  await until(() => !form());
  button('生图建档', hero).click();
  button('生图建档', hero).click();
  await until(() => button('重新生图建档', hero));
  if (+changes.length !== 2 || !changes[1].player || changes[1].name !== 'Guide' || changes[1].revision !== 'saved') throw Error('wrong target');
  button('生成头像', hero).click();
  await until(() => button('生成中…', hero));
  finish = true;
  await until(() => button('设为头像')?.disabled === false);
  if (changes[2].revision !== 'saved+' || !changes[2].player) throw Error('stale revision');
  const box = document.querySelector<HTMLElement>('.av-selection')!;
  await until(() => box.offsetWidth > 60);
  const moves = Math.ceil(box.parentElement!.clientWidth * .3 / 10);
  for (let i = 0; i < moves; i++) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
  await until(() => box.offsetLeft > 0.54 * box.parentElement!.clientWidth);
  button('设为头像').click();
  await until(() => saved && !hero.isConnected && !document.querySelector('.av-crop'));
  const result = await createImageBitmap(saved!);
  ctx.drawImage(result, 0, 0, 200, 100);
  const pixel = ctx.getImageData(4, 50, 1, 1).data;
  if (result.width !== 512 || result.height !== 512 || pixel[0] !== 0 || pixel[2] !== 221) throw Error('incorrect crop');
  result.close();

  const status = doc.querySelector('main')!;
  status.innerHTML = '<div class="Destiny__partnerRow--test"><span class="Destiny__partnerRowName--test">阿青</span>' +
    '<div class="Destiny__partnerRowMeta--test"></div></div>' +
    '<div class="Destiny__partnerDetailHeader--test"><span class="Destiny__partnerName--test">阿青</span></div>';
  await until(() => button('重新生图建档', status));
  if (!status.querySelector('.reader-portrait-row')?.textContent?.includes('已建档')) throw Error('missing list badge');
  button('重新生图建档', status).click();
  await until(() => changes[3]?.name === '阿青' && changes[3].player === false);
  const partner = open('阿青');
  await until(() => button('从图库选择', partner));
  button('从图库选择', partner).click();
  await until(() => document.querySelector<HTMLButtonElement>('[aria-label="裁剪图1"]'));
  if (button('一键清理')) throw Error('picker should not delete');
  document.querySelector<HTMLButtonElement>('[aria-label="裁剪图1"]')!.click();
  await until(() => button('设为头像')?.disabled === false);
  button('取消').click();
  await until(() => !document.querySelector('.av-crop') && document.querySelector('.image-library'));
  document.querySelector<HTMLButtonElement>('[aria-label="关闭从图库选择"]')!.click();
  await until(() => !document.querySelector('.image-library'));
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await until(() => !partner.isConnected && !status.inert);
  flushSync(() => root.render(<div className="art-ui"><ImageLibrary app={app} scope={scope} /></div>));
  await until(() => button('一键清理')?.disabled === false);
  button('一键清理').click();
  await until(() => document.querySelector('.lib-count')?.textContent?.includes('剩余 7 张'));
  document.querySelectorAll<HTMLInputElement>('.lib-removal input')[1].click();
  await until(() => document.querySelector('.lib-count')?.textContent?.includes('剩余 10 张'));
  button('取消').click();
  await until(() => !button('确认删除'));
  if (+changes.length !== 4) throw Error('unexpected change on cancel');
  const check = (title: string) => document.querySelector<HTMLInputElement>('[aria-label="选择' + title + '"]')!.click();
  check('图1'); check('图2');
  await until(() => button('删除所选'));
  button('删除所选').click();
  await until(() => document.querySelector('.lib-count')?.textContent?.includes('删除 2 张'));
  button('确认删除').click();
  await until(() => document.querySelector('.lib-notice')?.textContent?.includes('已删除 2 张'));
  if (gallery.items.length !== 11 || gallery.items.some(i => ['1', '2'].includes(i.id))) throw Error('wrong deletion');
  root.unmount();
}
const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
