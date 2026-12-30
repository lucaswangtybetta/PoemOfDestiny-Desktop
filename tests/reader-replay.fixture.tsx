import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppView } from '../src/ui/App';

const boot = {
  config: { enabled: true, activeCardId: 'test', userName: 'User' },
  cards: [{ id: 'test', name: 'Test', firstMessage: 'Start' }],
  sessionState: { affection: 0 }, latestOptions: [], presets: [], lorebooks: [], statData: {},
  storyTurns: [1, 2].map(index => ({
    index, turnId: 't' + index, userMessage: 'input ' + index, narrative: 'reply ' + index,
  })),
};
const rollbacks: string[] = [];
let finish: (ok: boolean) => void;
let sends = 0;
Object.assign(App.prototype, {
  async connect() {}, async close() {}, getHostCapabilities() { return { message: {} }; },
  getHostContext() { return {}; }, async sendSizeChanged() {}, async sendMessage() { sends++; },
  async callServerTool(req: { arguments: { action: string; params: { turnId: string } } }) {
    const { action, params } = req.arguments;
    if (action === 'story_app_rollback_turn') {
      rollbacks.push(params.turnId);
      const ok = await new Promise<boolean>(resolve => { finish = resolve; });
      if (!ok) return { isError: true, content: [{ type: 'text', text: 'rollback failed' }] };
      const at = boot.storyTurns.findIndex(t => t.turnId === params.turnId);
      return { structuredContent: { ...boot, storyTurns: boot.storyTurns.slice(0, at) } };
    }
    return { structuredContent: boot };
  },
});

async function until(test: () => unknown) {
  for (let i = 0; i < 150; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('timeout: ' + test);
}

async function run() {
  createRoot(document.getElementById('root')!).render(<AppView />);
  const status = () => document.querySelector('.composer-status')?.textContent;
  const floor = () => document.querySelector<HTMLButtonElement>('.reader-menu-floor .btn-danger')!;
  await until(() => floor() && !floor().disabled);
  const input = document.querySelector<HTMLTextAreaElement>('#send_textarea')!;
  const draft = () => input.value;
  const bottom = document.querySelector<HTMLButtonElement>('.composer-replay')!;
  const edit = (draft: string) => {
    input.value = draft;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  // 卡片可以在 React 收到 input 事件之前直接写入文本框。
  input.value = '  native draft  ';
  floor().click();
  await until(() => rollbacks.length || status()?.includes('草稿'));
  if (rollbacks.length || draft() !== '  native draft  ') throw Error('floor replay lost the draft');
  edit('new draft');
  bottom.click();
  if (rollbacks.length || draft() !== 'new draft') throw Error('toolbar replay lost the draft');

  edit('');
  bottom.click();
  await until(() => input.disabled && rollbacks.length === 1);
  edit('late draft');
  finish(true);
  await until(() => !input.disabled);
  if (draft() !== 'late draft' || !status()?.includes('新草稿')) throw Error('late draft overwritten');

  edit('');
  floor().click();
  await until(() => input.disabled && rollbacks.length === 2);
  input.value = 'late native draft';
  finish(false);
  await until(() => !input.disabled);
  if (draft() !== 'late native draft' || !status()?.includes('rollback failed')) throw Error('lost draft or error');

  edit('');
  floor().click();
  await until(() => input.disabled && rollbacks.length === 3);
  finish(true);
  await until(() => !input.disabled);
  if (draft() !== 'input 1' || rollbacks.join() !== 't2,t1,t1' || sends) throw Error('expected manual resend');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
