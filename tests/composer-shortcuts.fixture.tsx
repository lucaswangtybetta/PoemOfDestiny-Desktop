import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { MvuZodRuntimeHandle } from '../src/ui/MvuZodRuntimeHost';
import { ComposerShortcuts } from '../src/ui/reader/ComposerShortcuts';
import { StoryToolButton } from '../src/ui/reader/StoryToolButton';
import { useComposerClearance } from '../src/ui/reader/useComposerClearance';
import styles from '../src/ui/styles.css?inline';
import tools from '../src/ui/reader/story-tools.css?inline';

const root = createRoot(document.getElementById('root')!);
const calls: string[] = [];
const runtime = { clickButton: (id, name) => calls.push(id + '/' + name) } as MvuZodRuntimeHandle;
const helpers = [{
  enabled: true, id: 'fixture', name: 'test', content: '',
  button: { enabled: true, buttons: ['命定创意工坊', '其他', '命定预设助手'].map(name => ({ name, visible: true })) },
}];
function Reader({ visible, waiting }: { visible: boolean; waiting: boolean }) {
  const launchers = useComposerClearance(true);
  return visible ? (
    <div className="desktop-composer">
      <ComposerShortcuts localReader runtimeReady waiting={waiting} launchers={launchers}
        runtimeRef={{ current: runtime }} sendingRef={{ current: false }} buttonOverrides={new Map()}
        helperScripts={helpers} statusLauncher={<StoryToolButton tool="状态栏" onClick={() => calls.push('status')} />} />
    </div>
  ) : null;
}
function render(visible = true, waiting = false) {
  flushSync(() => root.render(<Reader visible={visible} waiting={waiting} />));
}
function floating(title: string, useShadow: boolean) {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none';
  const target = useShadow ? host.attachShadow({ mode: 'open' }) : host;
  const button = target.appendChild(document.createElement('button'));
  button.style.cssText = 'position:fixed;top:0;width:48px;height:48px;pointer-events:auto';
  button.setAttribute('aria-label', title);
  button.onclick = () => calls.push(title);
  return button;
}
async function until(test: () => boolean) {
  for (let i = 0; i < 90; i++) {
    if (test()) return;
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  throw Error('timeout: ' + test);
}

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = styles + tools;
  render();
  const preset = floating('打开命定预设助手', true);
  const characters = floating('打开当前角色列表', false);
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('#qr--bar button')];
  const docked = () => [preset, characters].every(el => getComputedStyle(el).visibility === 'hidden');
  await until(() => docked() && buttons().length === 5);
  if (buttons().map(b => b.textContent).join() !== '状态栏,角色列表,预设助手,创意工坊,其他') throw Error('wrong order');
  const row = document.querySelector<HTMLElement>('.desktop-composer')!;
  for (const width of [250, 302, 360, 390, 460, 690, 980]) {
    row.style.width = width + 'px';
    const tools = buttons().slice(0, 4);
    const bounds = row.getBoundingClientRect();
    const top = tools[0].getBoundingClientRect().top;
    let previousRight = bounds.left;
    for (const button of tools) {
      const rect = button.getBoundingClientRect();
      if (!button.querySelector('svg') || button.scrollWidth > button.clientWidth + 1 ||
          rect.top !== top || rect.left < previousRight || rect.right > bounds.right) {
        throw Error('clipped or wrapped ' + button.textContent + ' at ' + width);
      }
      previousRight = rect.right;
    }
  }
  render(false);
  if (buttons().length || !docked()) throw Error('floating launchers reappeared outside the story');
  render(true, true);
  if (!buttons().slice(1).every(b => b.disabled)) throw Error('helper actions enabled while waiting');
  render();
  characters.disabled = true;
  await until(() => buttons()[1].disabled);
  characters.disabled = false;
  await until(() => !buttons()[1].disabled);
  buttons().forEach(b => b.click());
  if (calls.join() !== 'status,打开当前角色列表,fixture/命定预设助手,fixture/命定创意工坊,fixture/其他') {
    throw Error('shortcut did not dispatch the original action exactly once: ' + calls.join());
  }
  root.unmount();
  if (preset.style.visibility || characters.style.visibility) throw Error('leaked launcher styles');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
