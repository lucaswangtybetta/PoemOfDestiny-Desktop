import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { usePanelFullscreen } from '../src/ui/PanelFullscreen';
import styles from '../src/ui/styles.css?inline';
import { SummarySettings } from '../src/ui/settings/SummarySettings';
import { useSettingsDrafts } from '../src/ui/settings/useSettingsDrafts';
import { resolveMemoryPluginConfig } from '../src/core/memory-engine';

Object.defineProperty(navigator, 'platform', { value: 'Win32' });
const root = createRoot(document.querySelector('#root')!);
const key = 'tavern:panelFullscreenShortcut';
const saves: string[] = [];
let fail = false;

function Panel({ visible, saved }: { visible: boolean; saved?: string }) {
  const controls = usePanelFullscreen(React.useRef(null), false, () => {}, saved, async value => {
    saves.push(value);
    if (fail) throw new Error('offline');
    return value;
  });
  return visible ? controls : <textarea />;
}

const render = (visible: boolean, saved?: string) => flushSync(() => root.render(<Panel visible={visible} saved={saved} />));
const select = () => document.querySelector('select')!;
function choose(value: string) {
  select().value = value;
  flushSync(() => select().dispatchEvent(new Event('change', { bubbles: true })));
}
function press(code: string, ctrlKey = false) {
  const event = new KeyboardEvent('keydown', { code, ctrlKey, bubbles: true, cancelable: true });
  flushSync(() => document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
}
function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}
const tick = () => new Promise(resolve => setTimeout(resolve, 40));

function Layout({ width }: { width: number }) {
  const drafts = useSettingsDrafts(null, async () => undefined, false);
  return <div style={{ width }}>
    <style>{styles}</style>
    <Panel visible saved="Ctrl+Alt+Shift+BracketRight" />
    <SummarySettings memCfg={resolveMemoryPluginConfig({ enabled: true, usePresetSummary: true })}
      turns={[]} drafts={drafts.memory} actions={{ callTool: async () => undefined, setStatusMsg: () => {} }} />
  </div>;
}

async function run() {
  localStorage.setItem(key, 'F9');
  render(true);
  check(select().value === 'F9', 'lost legacy shortcut');
  choose('__custom__');
  render(false);
  document.querySelector('textarea')!.focus();
  check(!press('KeyA') && !press('F10') && !saves.length, 'recording leaked across tabs');
  render(true, '');
  check(select().value === '' && localStorage.getItem(key) === '', 'explicit disable ignored');
  choose('__custom__');
  press('Escape');
  check(!saves.length && select().value === '', 'cancel wrote a shortcut');
  fail = true;
  choose('F10');
  await tick();
  check(select().value === '' && localStorage.getItem(key) === '', 'failed save changed shortcut');
  check(document.body.innerText.includes('offline'), 'missing failure feedback');
  fail = false;
  choose('__custom__');
  press('Digit1', true);
  await tick();
  check(saves.join(',') === 'F10,Ctrl+1', 'unexpected saves: ' + saves.join(','));
  render(true, 'Ctrl+1');
  check(localStorage.getItem(key) === 'Ctrl+1' && select().value === '__custom__', 'missing custom shortcut');
  for (const width of [320, 960]) {
    flushSync(() => root.render(<Layout width={width} />));
    for (const element of [select(), document.querySelector('[aria-label="沿用预设小总结"]')!]) {
      const row = element.closest('.row')!;
      check(row.scrollWidth <= row.clientWidth + 1, 'overflow at ' + width + ': ' + row.textContent);
    }
  }
}

const report = (message: string) => fetch('/result', { method: 'POST', body: message });
run().then(() => report('ok'), error => report(String(error)));
