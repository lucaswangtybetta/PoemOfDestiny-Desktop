import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StatusLauncher } from '../src/ui/reader/StatusPanel';

const turn = (index: number) => ({ index, turnId: 't' + index, narrative: 'reply', createdAt: '2026-12-29' });
const root = createRoot(document.getElementById('root')!);
let resolveOld: (value: { hp: number }) => void;
const old = new Promise<{ hp: number }>(resolve => { resolveOld = resolve; });
const reads: string[] = [];
const render = (latest: number, replacement = 'ready-rule') => root.render(
  <StatusLauncher turns={[turn(2), turn(latest)]} remaining={1} readOnly={false}
    loadEarlier={async () => ({ turns: [turn(1)], earlierFloorCount: 0 })}
    loadSnapshot={async id => { reads.push(id); return id === 't1' ? old : { hp: 20 }; }}
    widget={{
      cardContext: { cardId: 'test', chatSlot: 'default' },
      regexScripts: [{ scriptName: 'adaptive', findRegex: 'sample', replaceString: replacement, disabled: false, placement: [2] }],
      charName: 'Test', userName: 'Reader', statData: { hp: latest * 10 }, onSendMessage() {},
      html: '<body><script>document.body.dataset.hp = getVariables().stat_data.hp</script></body>',
    }}
  />,
);

async function until(check: () => unknown) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('timeout: ' + check);
}

async function run() {
  const launcher = () => document.querySelector<HTMLButtonElement>('.status-launcher');
  const frame = () => document.querySelector<HTMLIFrameElement>('.status-frame iframe');
  const hp = () => frame()?.contentDocument?.body?.dataset.hp;
  const select = () => document.querySelector<HTMLSelectElement>('.status-actions select')!;
  const choose = (id: string) => {
    select().value = id;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  };
  render(3, 'startup-rule');
  await until(launcher);
  if (frame()) throw Error('status loaded while closed');
  launcher()!.click();
  await until(() => hp() === '30');
  if (reads.length || select().value !== '') throw Error('old snapshot loaded by default');
  const opened = frame()!.srcdoc;
  flushSync(() => render(3));
  if (frame()!.srcdoc !== opened) throw Error('adaptive rules reset the open status dialog');
  choose('t2');
  await until(() => hp() === '20');
  document.querySelector<HTMLButtonElement>('.status-close')!.click();
  await until(() => !frame());
  launcher()!.click();
  await until(() => hp() === '30');
  if (!frame()!.srcdoc.includes('ready-rule')) throw Error('reopened dialog kept stale display rules');
  document.querySelector<HTMLButtonElement>('.status-more')!.click();
  await until(() => select().options.length === 3);
  choose('t1');
  await until(() => reads.includes('t1'));
  render(4);
  await until(() => hp() === '40');
  resolveOld({ hp: 10 });
  await new Promise(resolve => setTimeout(resolve, 50));
  if (hp() !== '40' || select().value || select().options.length !== 2 ||
    document.querySelectorAll('iframe').length !== 1) throw Error('a late snapshot replaced the latest turn');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
