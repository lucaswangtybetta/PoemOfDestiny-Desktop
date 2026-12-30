import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ExtensionSettings, ExtensionSettingsSlots } from '../src/ui/settings/ExtensionSettings';
import type { SettingsActions } from '../src/ui/settings/useSettingsDrafts';
import type { ManagedExtensionStatus } from '../src/ui/compat/extension-lifecycle';
import styles from '../src/ui/styles.css?inline';

const root = createRoot(document.getElementById('root')!);
const statuses: Record<string, ManagedExtensionStatus> = {
  old: { state: 'ready' },
  loading: { state: 'loading' },
  blocked: { state: 'missing', message: '缺少 test-module' },
  broken: { state: 'failed', message: '加载失败 ' + 'x'.repeat(240) },
  disabled: { state: 'reload', message: '请重开侧栏' },
};
const extensions = Object.keys(statuses).map(id => ({
  id, displayName: id, version: '1.0.0', jsFile: 'index.js', sizeBytes: 1024, enabled: id !== 'disabled',
}));
let status = '';
let changes = 0;
const actions: SettingsActions = {
  appRef: { current: { callServerTool: async () => { throw Error('offline'); } } as SettingsActions['appRef']['current'] },
  setData: () => { changes++; },
  setStatusMsg: value => { status = value; },
  callTool: async () => undefined,
};

function render(width: number, visible: boolean) {
  flushSync(() => root.render(
    <div className="app-shell" style={{ width, height: 500 }}>
      <style>{styles}</style>
      <div className="main-scroll">
        {visible && <ExtensionSettings actions={actions} extensions={extensions} hostMountEnabled
          statuses={statuses} loadedIds={['old']} errors={{}} onDelete={async () => {}} />}
        <ExtensionSettingsSlots visible={visible} />
      </div>
    </div>,
  ));
}

function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}

async function run() {
  render(300, false);
  const first = document.getElementById('extensions_settings')!;
  const second = document.getElementById('extensions_settings2')!;
  const control = document.createElement('button');
  let clicks = 0;
  control.addEventListener('click', () => clicks++);
  control.textContent = '插件操作';
  first.append(control);
  const wideTable = document.createElement('div');
  wideTable.style.width = '1200px';
  wideTable.textContent = '表格';
  second.append(wideTable);
  for (const width of [300, 960]) {
    check(control.isConnected && !control.offsetWidth, 'controls leaked outside settings');
    render(width, true);
    const scroll = document.querySelector<HTMLElement>('.main-scroll')!;
    check(scroll.scrollWidth <= scroll.clientWidth, 'horizontal overflow at ' + width);
    check(control.offsetWidth > 0 && wideTable.offsetWidth === 1200, 'missing plugin control');
    check(second.scrollWidth > second.clientWidth, 'oversized content should scroll inside the slot');
    check(first.offsetTop === second.offsetTop ? width === 960 : width === 300, 'incorrect column layout');
    check(document.getElementById(first.id) === first && document.getElementById(second.id) === second, 'slots replaced');
    const labels = [...document.querySelectorAll('.managed-extension-status')].map(el => el.textContent);
    check(labels.join(',') === '可用,加载中,缺少依赖,激活失败,需重开侧栏', 'wrong statuses ' + labels);
    check(scroll.innerText.includes('test-module'), 'missing dependency detail');
    control.click();
    const toggle = document.querySelector<HTMLInputElement>('input[aria-label="启用 old"]')!;
    toggle.click();
    await new Promise(resolve => setTimeout(resolve, 40));
    check(!changes && status.includes('offline') && toggle.checked && !toggle.disabled, 'failed toggle changed extension');
    render(width, false);
  }
  check(clicks === 2, 'listener lost or duplicated');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
