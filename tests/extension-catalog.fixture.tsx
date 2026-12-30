import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppView } from '../src/ui/App';
import { EXTENSION_CATALOG, HELPER_CATALOG } from '../src/ui/extension-catalog';
import styles from '../src/ui/styles.css?inline';
import catalogStyles from '../src/ui/extension-catalog.css?inline';
import themes from '../src/ui/themes.css?inline';

const sample = EXTENSION_CATALOG[0];
const installed = {
  id: 'test-entry', displayName: 'Example', repoUrl: sample.repoUrl, version: sample.testedVersion,
  enabled: false, jsFile: 'index.js', sizeBytes: 100,
};
const boot = {
  config: { enabled: true, activeCardId: 'card', userName: 'User' },
  cards: [{ id: 'card', name: 'Fixture', firstMessage: 'Start' }],
  managedExtensions: [] as typeof installed[], globalHelperScripts: [] as Array<{ name: string; id: string; index: number; enabled: boolean; contentHash: string }>,
  sessionState: { affection: 0, inventory: [] }, latestOptions: [], presets: [], lorebooks: [], storyTurns: [], statData: {},
};
const installs: Array<Record<string, string>> = [];
let finish: (ok: boolean) => void;
let helper: any;
Object.assign(App.prototype, {
  async connect() {}, async close() {}, getHostCapabilities() { return { message: {} }; },
  getHostContext() { return {}; }, async sendSizeChanged() {},
  async callServerTool({ arguments: { action, params } }: any) {
    if (action === 'story_app_managed_extension' && params.action === 'installUrl') {
      installs.push(params);
      if (!await new Promise<boolean>(resolve => { finish = resolve; })) {
        return { isError: true, content: [{ type: 'text', text: 'offline' }] };
      }
      boot.managedExtensions = [installed];
      return { structuredContent: { ok: true, installed, extensions: [installed] } };
    }
    if (action === 'story_app_import_helper_script') {
      helper = params;
      boot.globalHelperScripts = [{ id: 'test', index: 0, name: 'Sample', contentHash: '1', enabled: false }];
    }
    if (action === 'story_app_toggle_global_helper') {
      check(params.id === 'test' && params.index === 0, 'wrong helper target');
      boot.globalHelperScripts = boot.globalHelperScripts.map(s => ({ ...s, enabled: params.enabled }));
    }
    return { structuredContent: { ...boot } };
  },
});

function check(ok: unknown, message: string) {
  if (!ok) throw Error(message);
}
const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(label));
const byLabel = (label: string) => document.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]');
async function until(test: () => unknown) {
  for (let i = 0; i < 140; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw Error('timeout: ' + test + ' ' + document.body.innerText.slice(-230));
}

async function selectSetting(label: string) {
  button('设置')!.click();
  await until(() => button(label)?.offsetWidth);
  button(label)!.click();
}

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = styles + themes + catalogStyles;
  const el = document.getElementById('root')!;
  createRoot(el).render(<AppView />);
  await until(() => button('设置'));
  await selectSetting('状态与设置');
  await until(() => button('扩展与插件'));
  button('扩展与插件')!.click();
  const install = () => byLabel('安装 ' + sample.name);
  await until(() => install()?.offsetWidth);
  const catalog = document.querySelector<HTMLElement>('.extension-catalog')!;
  for (const entry of [...EXTENSION_CATALOG, ...HELPER_CATALOG]) {
    const link = catalog.querySelector<HTMLAnchorElement>('a[href="' + entry.repoUrl + '"]');
    check(link?.closest('li')?.textContent?.includes(entry.author), 'missing credit or source');
  }
  for (const width of [300, 960]) {
    el.style.width = width + 'px';
    for (const theme of ['classic', 'day', 'agy']) {
      el.querySelector<HTMLElement>('.app-shell')!.dataset.uiTheme = theme;
      check(catalog.scrollWidth <= catalog.clientWidth + 1, 'catalog overflow ' + width);
      const rows = catalog.querySelectorAll('li');
      check((rows[0].offsetTop === rows[1].offsetTop) === (width > 500), 'column layout ' + width);
    }
  }
  install()!.click();
  await until(() => byLabel('正在安装 ' + sample.name));
  check(installs.length === 1 && installs[0].url === sample.repoUrl && installs[0].catalogCommit === sample.testedCommit
    && !installs[0].branch, 'wrong install revision or update branch');
  check(button('按地址安装')?.disabled && byLabel('安装 ' + EXTENSION_CATALOG[1].name)?.disabled, 'concurrent install');
  finish(false);
  await until(() => catalog.querySelector('[role=alert]') && !install()?.disabled);
  install()!.click();
  await until(() => installs.length === 2);
  finish(true);
  await until(() => byLabel('已安装 ' + sample.name)?.disabled);
  check(!catalog.querySelector('[role=alert]'), 'stale error');
  const toggle = document.querySelector<HTMLInputElement>('input[aria-label="启用 Example"]');
  check(toggle && !toggle.checked && button('检查更新'), 'installed list out of sync');
  const input = catalog.querySelector<HTMLInputElement>('input[type=file]')!;
  const files = new DataTransfer();
  files.items.add(new File([JSON.stringify({ type: 'script', id: 'test', name: 'Sample', content: 'let a = 1', enabled: true })], 'sample.json'));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => button('确认导入'));
  check(!helper, 'helper imported before confirmation');
  button('确认导入')!.click();
  const helperToggle = () => document.querySelector<HTMLInputElement>('input[aria-label="启用全局助手 Sample"]');
  await until(() => helper && helperToggle() && !helperToggle()!.disabled);
  check(JSON.parse(helper.jsonText)[0].enabled === false && installs.length === 2, 'wrong helper workflow');
  check(!helperToggle()!.checked, 'import enabled a helper');
  helperToggle()!.click();
  await until(() => helperToggle()?.checked && !helperToggle()?.disabled);
  await selectSetting('预设');
  await until(() => document.querySelector('.regex-manager-title') && button('全局助手脚本'));
  button('全局助手脚本')!.click();
  await until(() => helperToggle()?.checked && helperToggle()?.closest('label')?.offsetWidth);
  helperToggle()!.click();
  await until(() => !boot.globalHelperScripts[0].enabled && !helperToggle()?.disabled);
  await selectSetting('状态与设置');
  await until(() => button('扩展与插件'));
  button('扩展与插件')!.click();
  await until(() => helperToggle() && !helperToggle()?.checked && document.querySelector('.extension-catalog'));
  check(boot.globalHelperScripts.length === 1 && installs.length === 2, 'duplicated import');
}
const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
