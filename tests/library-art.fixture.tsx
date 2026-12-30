// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { FloorArtProvider, FloorArt } from '../src/ui/illustration/FloorArt';
import type { AppRpcClient } from '../src/ui/app-rpc';
import type { ChatArtStatus } from '../src/core/art-wardrobe';
import css from '../src/ui/illustration/library-art.css?inline';

const root = createRoot(document.getElementById('root')!);
const scope = { cardId: 'demo', chatSlot: 'slot-1' };
const requests: Record<string, unknown>[] = [];
const rows: ChatArtStatus[] = [
  { name: '小风铃', revision: 'A' },
  { name: '小风', revision: 'B', archive: 'local' },
];
const app: AppRpcClient = {
  async callServerTool({ arguments: args }) {
    const { request } = args!.params as { request: Record<string, unknown> };
    if (request.op === 'list') return { content: [], structuredContent: { result: {} } };
    if (request.op === 'buildCharacter') {
      requests.push(request);
      const item = rows.find(r => r.name === request.name)!;
      item.archive = 'local';
      item.revision += '1';
    }
    return { content: [], structuredContent: { result: structuredClone(rows) } };
  },
};

async function until(test: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  throw Error('timeout: ' + test);
}

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = css;
  flushSync(() => root.render(<FloorArtProvider app={app} {...scope} refs={['g:0', 't:1']} openSettings={() => {}}>
    <FloorArt index={0} floorRef="g:0" /><FloorArt index={1} floorRef="t:1" />
  </FloorArtProvider>));
  const labels = [...document.querySelectorAll('.art-floor-actions button')].map(b => b.textContent);
  if (labels.join('/') !== '获取生图提示词/生图建档/获取生图提示词/生图建档') throw Error(labels.join('/'));

  const host = document.body.appendChild(document.createElement('div'));
  host.className = 'char-info-library-host';
  host.innerHTML = '<div class="char-info-library-current-layout">' +
    '<div class="char-info-library-list-controls"></div><div style="display:grid;width:320px" class="char-info-library-list">' +
    '<button><span class="char-info-library-list-copy"><strong>小风</strong></span></button>' +
    '<button><span class="char-info-library-list-copy"><strong>小风铃</strong></span></button></div>' +
    '<header style="display:flex;pointer-events:none" class="char-info-library-header"><h2>小风</h2></header>' +
    '<div class="viewer-root"><span>原有详情</span></div></div>';
  const list = host.querySelector<HTMLElement>('.char-info-library-list')!;
  const sheet = host.querySelector('.viewer-root')!;
  const original = sheet.outerHTML;
  let selections = 0;
  for (const button of list.querySelectorAll('button')) button.onclick = () => selections++;
  const actions = () => [...list.querySelectorAll<HTMLButtonElement>('.art-profile-cell button')];
  await until(() => actions()[1]?.textContent === '生图建档');
  if (actions()[0].textContent !== '重新生图建档' || list.querySelector('button button')) throw Error('incorrect initial actions');
  actions()[1].click();
  actions()[1].click();
  await until(() => actions()[1]?.textContent === '重新生图建档');
  if (requests.length !== 1 || requests[0].name !== '小风铃' || requests[0].revision !== 'A' ||
    requests[0].cardId !== scope.cardId || requests[0].chatSlot !== scope.chatSlot) throw Error('wrong character or duplicate request');
  list.querySelector('button')!.remove();
  await until(() => actions().length === 1 && !!actions()[0].ariaLabel?.includes('小风铃'));
  list.style.display = 'none';
  const selected = () => host.querySelector<HTMLButtonElement>('.art-profile-selected button');
  await until(() => !!selected() && selected()!.textContent === '重新生图建档');
  if (getComputedStyle(selected()!).pointerEvents !== 'auto') throw Error('mobile button unreachable');
  selected()!.click();
  await until(() => requests.length === 2);
  if (requests[1].name !== '小风' || requests[1].revision !== 'B' || selections || sheet.outerHTML !== original) {
    throw Error('changed the viewer or used the wrong person');
  }
  host.firstElementChild!.className = 'manager-root library-mode';
  window.dispatchEvent(new Event('focus'));
  host.appendChild(document.createElement('span'));
  await until(() => !host.querySelector('.art-profile-cell'));
  root.unmount();
  if (host.querySelector('.art-profile-column,.art-profile-selected')) throw Error('leaked profile actions');
}
const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
