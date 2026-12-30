// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { UI_THEMES, type UiTheme } from '../src/core/types';
import type { AppToolCall, TabKey, TavernConfig } from '../src/ui/app-model';
import { ThemeChoices } from '../src/ui/settings/ThemeChoices';
import { useReaderTheme } from '../src/ui/settings/useReaderTheme';
import { ReaderHeader } from '../src/ui/reader/ReaderHeader';
import { ReaderSettingsFrame } from '../src/ui/reader/ReaderSettingsFrame';
import styles from '../src/ui/styles.css?inline';
import gate from '../src/ui/reader/welcome/welcome.css?inline';
import theme from '../src/ui/reader/destiny/theme.css?inline';
import reading from '../src/ui/reader/destiny/reading.css?inline';
import settings from '../src/ui/reader/destiny/settings.css?inline';

const writes: unknown[] = [];
function Header({ legacy = false, initial = 'classic' }: { legacy?: boolean; initial?: UiTheme }) {
  const [tab, setTab] = useState<TabKey>('chat');
  const [enabled, setEnabled] = useState(true);
  const [saved, setTheme] = useState<UiTheme>(initial);
  const callTool: AppToolCall = async (name, args) => {
    writes.push([name, args]);
    setTheme(args.uiTheme as UiTheme);
    return undefined;
  };
  const { uiTheme, selectTheme } = useReaderTheme({
    config: { uiTheme: saved } as TavernConfig,
    supportedUiThemes: legacy ? undefined : UI_THEMES,
  }, callTool, true);
  return (
    <div className="app-shell is-codex" data-ui-theme={uiTheme}>
      <ReaderHeader localReader tab={tab} onSelectTab={setTab} onHome={() => {}} onTypography={()=>{}} cardName={'书名'.repeat(24)}
        selectTheme={selectTheme} updateFlowLocked={false} uiTheme={uiTheme}
        avatarDataUrl="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"
        turnCount={150} cardCount={1} userName="旅人" presetCount={3} lorebookCount={5}
        rpEnabled={enabled} memoryActive onRefresh={() => {}} onToggleRp={() => setEnabled(value => !value)} />
      <output data-saved={saved}>{tab}</output>
      <ReaderSettingsFrame localReader tab={tab} onSelectTab={setTab}>
        <section className="main-scroll">
          <input aria-label="草稿" />
          <div className="card-box">
            <div className="theme-picker">
              <ThemeChoices localReader selectTheme={selectTheme} updateFlowLocked={false} uiTheme={uiTheme} />
            </div>
          </div>
          <div style={{ height: 1800 }} />
        </section>
      </ReaderSettingsFrame>
    </div>
  );
}

async function checkHeader() {
  document.head.appendChild(document.createElement('style')).textContent = [styles, gate, theme, reading, settings].join('\n');
  const root = createRoot(document.getElementById('root')!);
  flushSync(() => root.render(<Header />));
  const shell = document.querySelector<HTMLElement>('.app-shell')!;
  const nav = shell.querySelector('nav')!;
  const header = shell.querySelector('header')!;
  const status = () => header.querySelector('.reader-connection')?.textContent;
  if (status() !== 'POD运行中') throw Error('missing POD running label');
  flushSync(() => header.querySelector<HTMLButtonElement>('[title="暂停 POD"]')!.click());
  if (status() !== 'POD已暂停') throw Error('missing POD paused label');
  flushSync(() => header.querySelector<HTMLButtonElement>('[title="启用 POD"]')!.click());
  if (status() !== 'POD运行中') throw Error('POD status did not resume');
  const directory = shell.querySelector<HTMLElement>('.destiny-directory')!;
  const form = shell.querySelector<HTMLElement>('.main-scroll')!;
  const menu = nav.querySelector<HTMLElement>('.reader-settings-menu')!;
  const toggle = nav.querySelector<HTMLButtonElement>('.reader-settings-trigger')!;
  const skins = nav.querySelector<HTMLElement>('.reader-skin-menu')!;
  const picker = form.querySelector<HTMLElement>('.theme-picker')!;
  const page = () => shell.querySelector('output')!.value;
  const buttons = () => [...nav.querySelectorAll('button')].filter(button => button.offsetHeight);
  const select = (name: string) => flushSync(() => buttons().find(b => b.textContent === name)!.click());

  for (const width of [246, 280, 296, 320, 340, 360, 380, 390, 460, 541, 768, 821, 960]) {
    shell.style.width = width + 'px';
    if (buttons().map(b => b.textContent).join() !== '正文,皮肤,字体,设置') throw Error('unexpected top-level entries');
    if (header.scrollWidth > header.clientWidth || nav.scrollWidth > nav.clientWidth || buttons().some(b => b.scrollWidth > b.clientWidth)) {
      throw Error('clipped header at ' + width);
    }
    const top = shell.querySelector('output')!.getBoundingClientRect().top;
    const previous = page();
    select('设置');
    if (page() !== previous || top !== shell.querySelector('output')!.getBoundingClientRect().top) {
      throw Error('opening settings displaced the current page');
    }
    if (buttons().slice(4).map(b => b.textContent).join() !== '角色卡,玩家,世界书,预设,记忆,API设置,插件管理,破线发送,生图设置,局域网设置,状态与设置,关于') throw Error('settings list');
    select('设置');
    if (menu.offsetHeight || page() !== previous) throw Error('closing settings changed page');
    select('皮肤');
    if (menu.offsetHeight || !skins.offsetHeight || skins.scrollWidth > skins.clientWidth ||
      [...skins.querySelectorAll('button')].map(b => b.textContent).join() !== '星夜,晨光,墨色,青瓷,松岚') {
      throw Error('skin menu at ' + width);
    }
    select('星夜');
    if (writes.length || skins.offsetHeight || page() !== previous) throw Error('selecting current theme');
  }

  for (const [name, key] of Object.entries({
    角色卡: 'cards', 玩家: 'personas', 世界书: 'lorebooks', 预设: 'presets', 记忆: 'memory',
    API设置: 'api', 插件管理:'plugins', 破线发送: 'breakline', 生图设置: 'illustration', 局域网设置: 'lan', 关于:'about', 状态与设置: 'state',
  })) {
    select('设置');
    select(name);
    if (menu.offsetHeight || page() !== key || !toggle.ariaCurrent) throw Error('wrong destination: ' + name);
    select('设置');
    if (menu.querySelector('[aria-current]')?.textContent !== name) throw Error('wrong highlight: ' + name);
    select('设置');
  }
  if (!directory.offsetWidth || directory.querySelector('[aria-current]')?.textContent !== '状态与设置') {
    throw Error('wide settings directory lost the selected page');
  }
  const draft = form.querySelector('input')!;
  draft.value = '编辑中';
  form.scrollTop = 110;
  if (!form.scrollTop) throw Error('settings content cannot scroll');
  const selected = (group: Element) => group.querySelector('[aria-pressed="true"]')?.getAttribute('data-swatch');
  for (const id of UI_THEMES.slice(1)) {
    select('皮肤');
    flushSync(() => skins.querySelector<HTMLButtonElement>('[data-swatch="' + id + '"]')!.click());
    if (skins.offsetHeight || page() !== 'state' || shell.dataset.uiTheme !== id ||
        selected(picker) !== id || selected(skins) !== id || !form.scrollTop || draft.value !== '编辑中') {
      throw Error('lost appearance state: ' + id);
    }
    if (JSON.stringify(writes.at(-1)) !== JSON.stringify(['story_app_update_config', { uiTheme: id }])) {
      throw Error('changed unrelated settings');
    }
  }
  flushSync(() => picker.querySelector<HTMLButtonElement>('[data-swatch="parchment"]')!.click());
  if (selected(skins) !== 'parchment' || getComputedStyle(shell).colorScheme !== 'light') throw Error('stale skin menu');
  for (const width of [246, 280, 301, 320, 360, 390, 500, 960]) {
    shell.style.width = width + 'px';
    if (picker.scrollWidth > picker.clientWidth || [...picker.querySelectorAll('button')].some(b => b.scrollWidth > b.clientWidth))
      throw Error('theme picker overflow at ' + width);
  }
  flushSync(() => directory.querySelector('button')!.click());
  if (page() !== 'cards' || form.scrollTop || shell.querySelector('h1')?.textContent !== '角色卡') {
    throw Error('directory and settings content are out of sync');
  }
  shell.style.width = '320px';
  if (directory.offsetWidth || !form.offsetWidth || form.scrollWidth > form.clientWidth) throw Error('narrow settings overflow');
  select('正文');
  if (form.offsetHeight || shell.querySelector('input')?.value !== '编辑中') throw Error('lost or visible editor after returning');
  if (page() !== 'chat' || toggle.ariaCurrent || nav.querySelector('[aria-current]')?.textContent !== '正文') {
    throw Error('did not return to story');
  }
  const arrow = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  toggle.focus();
  arrow('ArrowDown');
  if (document.activeElement?.textContent !== '角色卡') throw Error('missing keyboard entry');
  arrow('ArrowUp');
  if (document.activeElement?.textContent !== '关于') throw Error('missing keyboard wrap');
  nav.querySelector('button')!.focus();
  if (menu.offsetHeight || page() !== 'chat') throw Error('settings stayed open after focus left');
  const skinToggle = nav.querySelector<HTMLButtonElement>('.reader-skin-trigger')!;
  skinToggle.focus();
  arrow('ArrowUp');
  if (document.activeElement?.textContent !== '松岚') throw Error('missing skin keyboard wrap');
  arrow('ArrowDown');
  if (document.activeElement?.textContent !== '星夜') throw Error('missing skin keyboard entry');
  toggle.focus();
  if (skins.offsetHeight) throw Error('skin popover obscured settings');

  // New HTML can be served by a still-running reader that accepts the first three themes only.
  writes.length = 0;
  flushSync(() => root.render(<Header legacy key="old" />));
  const current = () => document.querySelector<HTMLElement>('.app-shell')!.dataset.uiTheme;
  const clickSkin = () => flushSync(() =>
    document.querySelector<HTMLButtonElement>('.reader-skin-menu [data-swatch="pine"]')!.click());
  clickSkin();
  if (current() !== 'pine' || writes.length) throw Error('tried to save an unsupported choice');
  flushSync(() => root.render(<Header legacy key="reload" />));
  if (current() !== 'pine' || writes.length) throw Error('lost the pending theme on reload');
  flushSync(() => root.render(<Header initial="day" key="changed" />));
  if (current() !== 'day' || writes.length) throw Error('overwrote an external selection');
  flushSync(() => root.render(<Header legacy key="old-again" />));
  clickSkin();
  flushSync(() => root.render(<Header key="updated" />));
  // Allow the async config roundtrip and React's passive effect to complete before remounting.
  for (let i = 0; i < 15 && document.querySelector('output')?.dataset.saved !== 'pine'; i++) {
    await new Promise(requestAnimationFrame);
  }
  await new Promise(requestAnimationFrame);
  if (JSON.stringify(writes) !== JSON.stringify([['story_app_update_config', { uiTheme: 'pine' }]]))
    throw Error('failed to sync pending choice exactly once');
  flushSync(() => root.render(<Header key="clean" />));
  if (current() !== 'classic' || writes.length !== 1) throw Error('stale theme overrode the saved choice');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
void checkHeader().then(() => report('ok'), error => report(String(error)));
