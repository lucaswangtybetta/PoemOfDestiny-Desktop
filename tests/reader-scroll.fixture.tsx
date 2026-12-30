import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppView } from '../src/ui/App';
import styles from '../src/ui/styles.css?inline';

const turn = (index: number, turnId: string, lines = 40) => ({
  index, turnId, userMessage: 'test', narrative: Array(lines).fill(turnId).join('\n\n'),
  createdAt: new Date().toISOString(),
});
const first = turn(200, 'first');
const boot = {
  config: { enabled: true, activeCardId: 'card', allowHostDomHelperMount: false },
  cards: [{ id: 'card', name: 'Test', firstMessage: '' }],
  sessionState: { affection: 0 }, latestOptions: [], presets: [], lorebooks: [],
  activeChatSlot: 'default', activeDisplayRegexScripts: [], storyTurns: [first],
};
let client: App;
Object.assign(App.prototype, {
  async connect() { client = this; }, async close() {}, getHostCapabilities() { return { message: {} }; },
  getHostContext() { return {}; }, async sendSizeChanged() {},
  async callServerTool(req: { arguments: { action: string } }) {
    return { structuredContent: req.arguments.action === 'story_app_bootstrap' ? boot : {} };
  },
});

async function run() {
  createRoot(document.querySelector('#root')!).render(<><style>{styles}</style><AppView /></>);
  const body = () => Array.from(document.querySelectorAll('#chat.chat-stream > .story-paper.mes[mesid] > .mes_block > .floor-segments')).at(-1);
  for (let i = 0; i < 100 && !body(); i++) await new Promise(resolve => setTimeout(resolve, 20));
  const stream = document.querySelector<HTMLElement>('.chat-stream')!;
  const atStart = () => Math.abs(body()!.getBoundingClientRect().top - stream.getBoundingClientRect().top) <= 2;
  const check = (ok: boolean, message: string) => { if (!ok) throw Error(message); };
  check(stream.scrollHeight - stream.clientHeight - stream.scrollTop < 2, 'initial load moved away from end');

  // Finish smooth scrolling synchronously to check the destination without relying on animation timing.
  const scroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (options) {
    scroll.call(this, typeof options === 'object' ? { ...options, behavior: 'instant' } : options);
  };
  const notify = (update: object) => flushSync(() => {
    void client.ontoolresult!({ content: [], structuredContent: { ...boot, ...update } });
  });
  const enabled = { config: { ...boot.config, scrollToReplyStart: true } };
  const next = turn(201, 'new');
  notify({ storyTurns: [first, next] });
  check(!atStart(), 'changed default scrolling');
  notify({ ...enabled, storyTurns: [next, turn(202, 'long')] });
  check(atStart(), 'missed a new reply in a sliding window');
  const reply = turn(202, 'retry', 1);
  notify({ ...enabled, storyTurns: [next], pendingSwipe: 'long' });
  notify({ ...enabled, storyTurns: [next, reply] });
  check(atStart(), 'short reroll not aligned');
  stream.scrollTop -= 100;
  stream.style.height = '250px';
  stream.style.flex = 'none';
  notify({ ...enabled, storyTurns: [next, reply] });
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  check(!atStart(), 'duplicate result or resize interrupted reading');
  notify({ ...enabled, storyTurns: [next, turn(202, 'other')] });
  check(!atStart(), 'existing candidate treated as new');
  notify({ ...enabled, storyTurns: [next], pendingSwipe: 'other' });
  notify({ ...enabled, storyTurns: [next, turn(202, 'other')] });
  check(!atStart(), 'restored candidate treated as new');
  notify({ ...enabled, activeChatSlot: 'other', storyTurns: [turn(300, 'history')] });
  check(!atStart(), 'another save treated as new');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
