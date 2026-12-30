// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { BootstrapData, TabKey } from '../src/ui/app-model';
import { useComposerClearance } from '../src/ui/reader/useComposerClearance';
import { useComposerDraft } from '../src/ui/reader/useComposerDraft';
import { local } from '../src/ui/compat/embedded/resources';
import { ReaderWelcome } from '../src/ui/reader/welcome/ReaderWelcome';
import styles from '../src/ui/reader/welcome/welcome.css?inline';

const root = createRoot(document.getElementById('root')!);
const slots = ['default', 'two'].map((slotId, i) => ({
  slotId, storyKey: slotId, label: '存档 ' + (i + 1) + ' · ' + i + '轮',
  turnCount: i, updatedAt: '2026-01-02T12:00:00Z', revision: 'r' + i,
}));
let data = { config: { activeCardId: 'test' }, activeChatSlot: 'two', chatSlots: slots,
  readerWriterSettings: { provider: 'codex', revision: 'r1', hasApiKey: false },
} as BootstrapData;
const calls: string[] = [];
const entries: TabKey[] = [];
let blocked = false;
let stale = false;
let removed: Record<string, unknown> | undefined;
let open = true;
let draft: ReturnType<typeof useComposerDraft>;

function go(tab: TabKey) {
  entries.push(tab);
  open = false;
  render();
}
async function callTool(name: string, args: Record<string, unknown>) {
  calls.push(name);
  if (stale) return data;
  if (name === 'story_app_update_config') {
    data = { ...data, config: { ...data.config, ...args } };
    render();
    return data;
  }
  if (name === 'story_app_new_chat_slot') {
    const scope = args.welcome as {cardId: string; slotId: string};
    if (scope.cardId !== 'test' || scope.slotId !== data.activeChatSlot) throw Error('wrong welcome scope');
    data = { ...data, config: { ...data.config, readerQuickSetupSeen: true } };
  }
  if (name === 'story_app_delete_chat_slot') {
    removed = args;
    data = { ...data, activeChatSlot: 'default', chatSlots: data.chatSlots!.filter(slot => slot.slotId !== args.slotId) };
    render();
    return data;
  }
  const slot = name === 'story_app_new_chat_slot' ? 'new' : String(args.slotId);
  data = { ...data, activeChatSlot: slot };
  render();
  return data;
}
function Host() {
  const launchers = useComposerClearance(true);
  draft = useComposerDraft(data.config.activeCardId, data.activeChatSlot);
  return open ? <ReaderWelcome data={data} status="" appRef={{ current: null }} blocked={blocked} launchers={launchers}
    callTool={callTool} onEnter={go} /> : null;
}
function render() { root.render(<Host />); }
function home() { open = true; flushSync(render); }
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('main button')];
function click(text: string) {
  const button = buttons().find(b => b.textContent?.startsWith(text));
  if (!button || button.disabled) throw Error('unavailable: ' + text + ' / ' + calls.join(',') + ' / ' + buttons().map(b=>b.textContent?.slice(0,12)));
  flushSync(() => button.click());
}
async function until(test: () => boolean) {
  for (let i = 0; i < 120; i++) {
    if (test()) return;
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  throw Error('timeout: ' + test);
}
function installAssistant() {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none';
  const shadow = host.attachShadow({mode:'open'});
  shadow.innerHTML = '<div class="destined-root"><button style="position:fixed;width:44px;height:44px" aria-label="打开预设助手"></button><div class="panel-slot"></div></div>';
  const launcher = shadow.querySelector('button')!;
  const panel = shadow.querySelector('.panel-slot')!;
  let count = 0;
  launcher.onclick = () => {
    count++;
    panel.innerHTML = '<section class="panel" role="dialog"><button data-action="close">关闭设置</button>' +
      '<nav class="tabs">' + ['daily','style','custom-settings','tools'].map(id =>
        '<button data-tab="' + id + '">' + id + '</button>').join('') +
      '</nav><main class="content"></main><footer class="status"></footer></section>';
    panel.querySelector<HTMLButtonElement>('[data-action=close]')!.onclick = () => panel.replaceChildren();
    for (const button of panel.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
      button.onclick = () => {
        const body = panel.querySelector('main')!;
        body.className = 'content content-' + button.dataset.tab;
        body.innerHTML = '<input aria-label="' + button.dataset.tab + '">';
        if (button.dataset.tab === 'daily') {
          body.insertAdjacentHTML('afterbegin',
            '<div class="variable-card"><button data-action="variable-mode" data-value="main" aria-pressed="false">主 API</button>' +
            '<button data-action="variable-mode" data-value="extra" aria-pressed="true">额外 API</button>' +
            '<div class="world-link-status checking"></div></div>' +
            '<article class="placed-prompt"><input type="checkbox" data-action="toggle" aria-label="回复摘要"></article>');
          const main = body.querySelector<HTMLButtonElement>('[data-value=main]')!;
          const link = body.querySelector<HTMLElement>('.world-link-status')!;
          const summary = body.querySelector<HTMLInputElement>('[aria-label="回复摘要"]')!;
          main.disabled = true;
          requestAnimationFrame(() => {
            main.disabled = false;
            link.className = 'world-link-status ready';
          });
          main.onclick = () => {
            main.setAttribute('aria-pressed', 'true');
            link.className = 'world-link-status checking';
            summary.disabled = true;
            window.setTimeout(() => {
              summary.disabled = false;
              link.className = 'world-link-status ready';
            }, 460);
          };
        }
      };
    }
  };
  return { host, launcher, panel, count: () => count };
}

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = styles;
  home();
  flushSync(() => draft.setComposerText('留在旧档的文字'));
  if (buttons().filter(b => b.closest('nav')).map(b => b.textContent).join() !== '开始新游戏,继续游戏,手机快连,快速设置,设置') {
    throw Error('wrong title options');
  }
  if (document.querySelector('.welcome-mv') || !document.querySelector('.welcome-site')) {
    throw Error('source-only install must omit the movie and keep its website link');
  }
  local.movieCover = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vz0AAA=';
  flushSync(render);
  const mv = document.querySelector<HTMLButtonElement>('.welcome-mv');
  const site = document.querySelector<HTMLAnchorElement>('a.welcome-site');
  if (!mv?.querySelector('img') || !site || site.href !== 'https://poem-of-destiny.com/' ||
      site.target !== '_blank' || !site.relList.contains('noopener') || document.querySelector('.welcome-player video')) {
    throw Error('missing official link or player loaded before activation');
  }
  const brand = document.querySelector('.welcome-brand');
  if (!brand?.textContent?.includes('命定之诗与黄昏之歌') || brand.querySelector('small')?.textContent !== 'POEM OF DESTINY') {
    throw Error('missing bilingual work title by the quill');
  }
  if (mv.querySelector('.welcome-mv-title')?.textContent !== '半步之外的星图' ||
      /命定之诗|POEM OF DESTINY/.test(mv.textContent || '')) throw Error('movie card should only name the song');
  mv.focus();
  flushSync(() => mv.click());
  const player = document.querySelector<HTMLVideoElement>('.welcome-player[open] video');
  const title = document.querySelector('.welcome-player h2')?.textContent;
  if (!title?.includes('半步之外的星图') || !title.includes('命定之诗与黄昏之歌')) throw Error('wrong movie title');
  if (!player?.controls || !player.autoplay || !player.playsInline || !player.querySelector('track[default][kind=subtitles]')) {
    throw Error('movie needs playback controls and default bilingual lyrics');
  }
  flushSync(() => document.querySelector<HTMLButtonElement>('.mv-close')!.click());
  if (document.querySelector('.welcome-player') || document.activeElement !== mv || calls.length || entries.length) {
    throw Error('closing movie changed game or lost focus');
  }
  click('手机快连');
  if (entries.pop() !== 'lan' || calls.length || data.activeChatSlot !== 'two') throw Error('phone shortcut must only open LAN settings');
  home();
  window.__TAVERN_COMPANION__ = { version: 'test', authenticated: true, desktopRelayOnline: true, lanReader: true };
  flushSync(render);
  if (buttons().some(b => b.textContent === '手机快连')) throw Error('phone cannot manage its own LAN access');
  if (!document.querySelector('.welcome-mv')) throw Error('missing movie on phone');
  delete window.__TAVERN_COMPANION__;
  flushSync(render);
  click('设置');
  if (buttons().map(b => b.textContent).join() !== '角色卡,玩家,世界书,预设,记忆,API设置,插件管理,破线发送,生图设置,局域网设置,状态与设置,关于,返回') throw Error('wrong settings');
  click('API设置');
  if (entries.pop() !== 'api' || calls.length) throw Error('API settings changed saves');
  home();
  click('设置');
  click('玩家');
  if (entries.pop() !== 'personas' || calls.length) throw Error('settings changed saves');
  home();
  click('继续游戏');
  if (!buttons()[0].ariaCurrent || !buttons()[0].textContent?.includes('存档 2')) throw Error('current slot should come first');
  click('返回');
  if (calls.length) throw Error('browsing changed saves');
  click('开始新游戏');
  await until(() => !!document.querySelector('.qs-ask[open]'));
  if (calls.length) throw Error('invitation created a slot');
  click('直接开始');
  await until(() => !open && !document.querySelector('.reader-welcome'));
  if (draft.composerText || draft.composerTextRef.current) throw Error('new slot inherited old draft');
  if (entries.pop() !== 'chat' || entries.length || calls.join() !== 'story_app_new_chat_slot') {
    throw Error('could not start with no helper installed');
  }
  const saved = installAssistant();
  home();
  click('继续游戏');
  stale = true;
  click('存档 1');
  await until(() => !!document.querySelector('[role="alert"]'));
  if (!open || entries.length) throw Error('continued wrong save');
  stale = false;
  click('存档 1');
  await until(() => !open);
  if (entries.pop() !== 'chat' || data.activeChatSlot !== 'default' || saved.count() !== 0) throw Error('wrong save or assistant reopened');
  blocked = true;
  home();
  if (!buttons()[0].disabled) throw Error('new game during pending reply');
  click('手机快连');
  if (entries.pop() !== 'lan' || calls.length !== 3) throw Error('phone shortcut interrupted a pending reply');
  home();
  click('继续游戏');
  if (!buttons().find(button => button.textContent?.startsWith('存档 2'))?.disabled ||
      buttons().some(button => button.classList.contains('welcome-save-delete') && !button.disabled)) {
    throw Error('could switch or delete slots during pending reply');
  }
  click('存档 1');
  if (entries.pop() !== 'chat' || calls.length !== 3) throw Error('could not return to in-flight game');
  blocked = false;
  home();
  click('继续游戏');
  click('存档 2');
  await until(() => !open && draft.composerText === '留在旧档的文字');
  if (entries.pop() !== 'chat' || draft.composerTextRef.current !== draft.composerText) throw Error('stale composer draft reference');
  home();
  click('继续游戏');
  const trash = () => document.querySelectorAll<HTMLButtonElement>('.welcome-save-delete');
  const prompt = document.querySelector<HTMLDialogElement>('.welcome-delete-dialog')!;
  const show = (index: number) => flushSync(() => trash()[index].click());
  const count = calls.length;
  if (trash().length !== 2 || trash()[1].closest('.welcome-save')) throw Error('delete must be separate from resume');
  show(1);
  if (!prompt.open || !prompt.textContent?.includes('存档 1') || document.activeElement?.textContent !== '取消') {
    throw Error('confirmation missed the selected save or safe initial focus');
  }
  click('取消');
  await until(() => !prompt.open && !prompt.querySelector('strong'));
  if (calls.length !== count || entries.length || trash().length !== 2) throw Error('cancel changed the story');
  show(0);
  data = { ...data, chatSlots: slots.map(slot => slot.slotId === 'two' ? { ...slot, revision: 'changed' } : slot) };
  flushSync(render);
  if (!prompt.querySelector('button.confirm:disabled') || !prompt.querySelector('[role=alert]')) throw Error('stale deletion allowed');
  click('取消');
  await until(() => !prompt.open && !prompt.querySelector('strong'));
  show(0);
  click('确认删除');
  await until(() => !prompt.open && trash().length === 1);
  if (removed?.slotId !== 'two' || removed.expectedRevision !== 'changed' || removed.expectedStoryKey !== 'two' ||
      !removed.fromSaveList || calls.length !== count + 1 || !open || entries.length || !buttons()[0].ariaCurrent) {
    throw Error('confirmation did not remove only the selected save and stay in the list');
  }
  click('返回');
  click('快速设置');
  await until(() => !!document.querySelector('.qs-guide[open]'));
  click('下一步');
  await until(() => !!document.querySelector('[data-step=illustration]'));
  click('不开启，跳过');
  await until(() => !!document.querySelector('[data-step=breakline]'));
  click('不开启，跳过');
  for (const id of ['daily', 'style', 'custom-settings']) {
    await until(() => !!saved.panel.querySelector('.content-' + id));
    if (!saved.host.closest('dialog.qs-guide') || saved.count() !== 1) throw Error('helper escaped wizard');
    if (id === 'daily') {
      await until(() => !!document.querySelector('[data-preset-state="ready"]'));
      const summary = saved.panel.querySelector<HTMLInputElement>('[aria-label="回复摘要"]');
      const extra = saved.panel.querySelector<HTMLElement>('[data-value=extra]');
      if (!summary?.checked || extra?.getClientRects().length ||
          saved.panel.querySelector('[data-value=main]')?.getAttribute('aria-pressed') !== 'true') {
        throw Error('quick setup left unsupported settings in the old preset');
      }
    }
    if (id !== 'custom-settings') click('下一步');
  }
  click('完成设置');
  await until(() => !document.querySelector('.qs-guide'));
  if (saved.panel.children.length || saved.host.parentNode !== document.body || data.activeChatSlot !== 'default' ||
      data.config.readerIllustrationEnabled !== false || data.config.readerBreaklineEnabled !== false) {
    throw Error('standalone setup changed save, missed switches or leaked panel');
  }
  click('开始新游戏');
  await until(() => !open);
  if (entries.pop() !== 'chat' || saved.count() !== 1 || calls.filter(n => n === 'story_app_new_chat_slot').length !== 2) {
    throw Error('later start reopened assistant or created the wrong number of saves');
  }
  root.unmount();
  saved.host.remove();
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
