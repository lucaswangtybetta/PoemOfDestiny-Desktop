import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppView } from '../src/ui/App';
import styles from '../src/ui/styles.css?inline';

const long = Array.from({length: 180}, (_, i) => '第' + (i + 1) + '行。清晨，船只缓缓驶离港口。').join('\n\n');
const boot = {
  config: { enabled: true, activeCardId: 'harbour', userName: '旅人' },
  cards: [{id: 'harbour', name: '海港', firstMessage: '启程'}],
  sessionState: {affection: 0}, latestOptions: [], presets: [], lorebooks: [], activeChatSlot: 'default',
  storyTurns: [1, 2].map(index => ({
    index, turnId: 't' + index, userMessage: '行动' + index, narrative: index === 1 ? long : '落日。',
  })),
};
const writes: Array<{action: string; params: Record<string, unknown>}> = [];
let sends = 0;
Object.assign(App.prototype, {
  async connect() {}, async close() {}, getHostCapabilities() { return {message: {}}; },
  getHostContext() { return {}; }, async sendSizeChanged() {}, async sendMessage() { sends++; },
  async callServerTool(req: {arguments: typeof writes[number]}) {
    const {action} = req.arguments;
    if (['story_app_edit_turn','story_app_edit_greeting','story_app_rollback_turn'].includes(action)) writes.push(req.arguments);
    return {structuredContent: boot};
  },
});

const find = <T extends Element = HTMLElement,>(selector: string) => document.querySelector<T>(selector);
const edit = () => find<HTMLTextAreaElement>('.app-shell textarea:not(#send_textarea)');
const wait = async (test: () => unknown) => {
  for (let i = 0; i < 120; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('timeout: ' + test);
};
const check = (ok: boolean, reason: string) => { if (!ok) throw Error(reason); };
const type = (el: HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles:true}));
};

async function run() {
  createRoot(document.getElementById('root')!).render(<><style>{styles}</style><AppView /></>);
  const pencil = (title: string) => find<HTMLButtonElement>('button[title="' + title + '"]')!;
  await wait(() => pencil('编辑本层正文') && pencil('编辑我的发言'));
  const stream = find('.chat-stream')!;
  const draft = find<HTMLTextAreaElement>('#send_textarea')!;
  const action = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('.floor-editor button'))
    .find(b => b.textContent === name)!;
  async function open(title: string, expected: string) {
    const button = pencil(title);
    button.scrollIntoView({block:'center'});
    button.focus({preventScroll:true});
    const top = stream.scrollTop;
    button.click();
    await wait(edit);
    const editor = edit()!;
    const inspect = () => {
      const b = editor.getBoundingClientRect(), a = stream.getBoundingClientRect();
      check(b.height >= a.height - 95 && b.width >= a.width - 24,
        'editor is ' + b.width + 'x' + b.height + ' in ' + a.width + 'x' + a.height);
      check(b.top >= a.top && b.bottom <= a.bottom + 1 && b.left >= a.left && b.right <= a.right + 1, 'editor left reading area');
      check(stream.scrollTop === top && stream.inert, 'transcript moved or remained active');
      check(draft.getBoundingClientRect().top >= b.bottom, 'covered the composer');
    };
    inspect();
    check(document.activeElement === editor && editor.value === expected, 'editor did not open at the right floor');
    editor.scrollTop = editor.scrollHeight;
    inspect();
    return {editor, top, button};
  }
  const {editor,top,button} = await open('编辑本层正文',long);
  check(editor.scrollTop > 0, 'long text should scroll inside editor');
  const cancel = action('取消');
  check(cancel.getBoundingClientRect().top >= stream.getBoundingClientRect().top, 'cancel scrolled away');
  type(editor,'丢弃');
  cancel.click();
  await wait(() => !edit());
  check(!stream.inert && stream.scrollTop === top && document.activeElement === button, 'did not return to the edited floor');
  const again = await open('编辑本层正文',long);
  type(again.editor, '新的正文。');
  again.editor.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}));
  await wait(() => !edit());
  check(writes[0]?.params.turnId === 't1' && writes[0].params.narrative === '新的正文。', 'saved to wrong reply');
  const greeting = await open('编辑本层开场白正文','启程');
  type(greeting.editor,'夜航');
  action('保存').click();
  await wait(() => !edit());
  check(writes[1]?.params.index === 0 && writes[1].params.content === '夜航', 'saved to wrong greeting');
  type(draft,'下一步行动');
  const player = await open('编辑我的发言','行动1');
  check(action('修改并重Roll').disabled, 'bottom draft no longer protected');
  type(player.editor,'新的行动');
  action('取消').click();
  await wait(() => !edit());
  check(writes.length === 2 && sends === 0 && draft.value === '下一步行动', 'cancel saved or sent a message');
  type(draft,'');
  const older = await open('编辑我的发言','行动1');
  await wait(() => !action('修改并重Roll').disabled);
  older.editor.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}));
  check(Boolean(action('修改并重Roll')) && writes.length === 2, 'save triggered player rollback');
  action('修改并重Roll').click();
  await wait(() => action('确认重Roll'));
  check(find('.floor-editor [role="alert"]')?.textContent?.includes('后续 1 楼') === true, 'missing rollback confirmation');
  older.editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,isComposing:true}));
  await new Promise(resolve => setTimeout(resolve, 20));
  check(edit() === older.editor, 'IME cancellation closed editor');
  older.editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  await wait(() => !edit());
  check(writes.length === 2 && sends === 0, 'Escape rolled back player reply');
}

const report = (body: string) => fetch('/result', {method:'POST', body});
run().then(() => report('ok'), error => report(String(error)));
