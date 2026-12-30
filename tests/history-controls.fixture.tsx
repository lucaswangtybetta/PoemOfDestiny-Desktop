import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppView } from '../src/ui/App';
import { ReaderToolbar } from '../src/ui/reader/ReaderToolbar';
import styles from '../src/ui/styles.css?inline';
import mobile from '../src/ui/companion-mobile.css?inline';

const boot = {
  config: { enabled: true, activeCardId: 'hero', userName: 'User' },
  cards: [{ id: 'hero', name: 'Test', firstMessage: 'Start' }],
  sessionState: { affection: 0 }, latestOptions: [], presets: [], lorebooks: [], statData: {},
  scopedVariables: { chat: { count: 42 } },
  chatMetadata: { note: 'from old chat' },
  chatSlots: [{ slotId: 'default', label: '存档 1 · 2轮', storyKey: 'hero', revision: 'v1' }],
  activeChatSlot: 'default', storyRevision: 'v1',
  storyTurns: [1, 2].map(index => ({
    index, turnId: 't' + index, userMessage: 'input ' + index, narrative: 'reply ' + index,
  })),
};
const calls: any[] = [];
let client: App;
const host = {
  async connect(this: App) { client = this; }, async close() {}, getHostCapabilities() { return { message: {} }; },
  getHostContext() { return {}; }, async sendSizeChanged() {},
  async callServerTool(req: any) {
    const { action, params } = req.arguments;
    if (['story_app_set_scoped_vars', 'story_app_set_chat_variables', 'story_app_delete_chat_slot', 'story_app_rollback_turn', 'story_app_save_chat_history',
      'story_app_export_chat_history'].includes(action)) calls.push({ action, ...params });
    if (action === 'story_app_save_chat_history') return { structuredContent: { savedPath: 'Downloads/test.jsonl' } };
    if (action === 'story_app_export_chat_history') return { structuredContent: { filename: 'test.jsonl', jsonl: '{"mes":"ok"}' } };
    if (action === 'story_app_delete_chat_slot') return { structuredContent: {
      ...boot, storyTurns: [], chatMetadata: {}, scopedVariables: { chat: {} }, storyRevision: undefined,
    } };
    return { structuredContent: boot };
  },
};
Object.assign(App.prototype, host);

async function until(test: () => unknown) {
  for (let i = 0; i < 150; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('timeout: ' + test);
}
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text)!;

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = styles + mobile;
  const root = createRoot(document.getElementById('root')!);
  root.render(<AppView />);
  await until(() => button('清空记录') && button('删除本楼及之后'));
  const picker = () => document.querySelector<HTMLInputElement>('.composer-toolbar input[type=file]')!;
  if (!picker().accept.includes('.jsonl')) throw Error('desktop file filter missing');
  const menu = document.querySelector<HTMLButtonElement>('.composer-toolbar .reader-menu-trigger')!;
  menu.click();
  button('清空记录').click();
  await until(() => document.querySelector('dialog[open]'));
  if (calls.length) throw Error('cleared before confirmation');
  document.querySelector<HTMLButtonElement>('dialog[open] button')!.click();
  await until(() => !document.querySelector('dialog[open]'));
  if (calls.length) throw Error('cancel cleared slot');
  button('删除本楼及之后').click();
  await until(() => button('确认删除本楼及之后'));
  button('确认删除本楼及之后').click();
  await until(() => calls.length === 1 && !document.querySelector('dialog[open]'));
  if (calls[0].turnId !== 't1' || calls[0].inclusive !== false || calls[0].expected.lastTurnId !== 't2') throw Error('wrong rollback');
  const context = () => (window as any).SillyTavern.getContext();
  const old = context();
  if (old.chatMetadata.note !== 'from old chat') throw Error('missing metadata');
  // 正文提交只回传增量，清空对话前也应看到最新轮数和版本。
  await client.ontoolresult!({ structuredContent: {
    delta: true, storyScope: { cardId: 'hero', chatSlot: 'default', previousRevision: 'v1' },
    storyRevision: 'v2', committedTurn: { index: 3, turnId: 't3', userMessage: 'input 3', narrative: 'reply 3' },
  } });
  await until(() => document.body.innerText.includes('reply 3'));
  menu.click();
  button('清空记录').click();
  await until(() => button('确认清空记录'));
  if (!document.querySelector('dialog[open]')?.textContent?.includes('3轮')) throw Error('slot count stayed stale');
  for (const scope of ['chat', 'script']) {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'tavern:updateScopedVars', scope, data: { count: 43 } } }));
  }
  if (context().chatMetadata.variables.count !== 43) throw Error('pending variable missing');
  button('确认清空记录').click();
  await until(() => calls.length === 2 && !document.body.innerText.includes('reply 3'));
  if (calls[1].slotId !== 'default' || calls[1].expectedRevision !== 'v2') throw Error('wrong slot');
  if (context().chatMetadata.note || context().chatMetadata.variables.count) throw Error('cleared slot kept old metadata');
  old.chatMetadata.note = 'late write';
  if (await old.saveMetadata() !== false) throw Error('accepted stale metadata');
  window.dispatchEvent(new Event('pagehide'));
  if (calls.length !== 2) throw Error('restored pending data after clearing slot');
  button('导出 ST 记录').click();
  await until(() => document.querySelector('.composer-status')?.textContent?.includes('Downloads/test.jsonl'));
  if (calls[2].action !== 'story_app_save_chat_history') throw Error('wrong desktop export');

  let downloaded = '';
  document.addEventListener('click', event => {
    if (event.target instanceof HTMLAnchorElement) {
      event.preventDefault();
      downloaded = event.target.download;
    }
  }, true);
  root.render(<ReaderToolbar {...{
    data: boot, appRef: { current: host }, hasCard: true, companionMode: true, controls: {}, setStatusMsg() {},
  } as any} />);
  await until(() => picker() && !picker().hasAttribute('accept'));
  button('导出 ST 记录').click();
  await until(() => downloaded === 'test.jsonl');
  if (calls[3].action !== 'story_app_export_chat_history' || calls[3].storyKey !== 'hero') throw Error('wrong mobile export');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
