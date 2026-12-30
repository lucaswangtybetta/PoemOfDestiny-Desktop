import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createDefaultConfig } from '../src/core/types';
import type { AppClient, BootstrapData } from '../src/ui/app-model';
import { RuntimeSettings } from '../src/ui/settings/RuntimeSettings';
import { usePluginUpdate } from '../src/ui/usePluginUpdate';
import styles from '../src/ui/styles.css?inline';
import mobile from '../src/ui/companion-mobile.css?inline';

const root = createRoot(document.getElementById('root')!);
const config = { ...createDefaultConfig(), autoCheckUpdates: false };
const actions = { callTool: async () => undefined, setStatusMsg: () => {} };

function checkLayout() {
  for (const width of [300, 390, 960]) {
    for (const companion of [true, false]) {
      flushSync(() => root.render(
        <div className={companion ? 'app-shell is-companion-web' : 'app-shell'} style={{ width }}>
          <style>{styles + mobile}</style>
          <div className="main-scroll">
            <RuntimeSettings data={{ config }} activeCard={null} actions={actions} pendingSend={false}
              updateFlowLocked={false} writerSwitchLocked={false} handleSelectDirectorSubagent={async () => {}} />
          </div>
        </div>,
      ));
      const scroll = document.querySelector<HTMLElement>('.main-scroll')!;
      const controls = scroll.querySelectorAll('select, .mem-badge');
      const mode = width + '/' + companion;
      if (scroll.scrollWidth > scroll.clientWidth || controls.length !== 6) throw Error('settings overflow ' + mode);
      for (const control of controls) {
        const description = control.previousElementSibling!.getBoundingClientRect();
        const rect = control.getBoundingClientRect();
        if (description.width < Math.min(width * 0.7, 320) || rect.top < description.bottom || !rect.width) {
          throw Error('cramped setting ' + mode + ' ' + description.width);
        }
      }
    }
  }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 25));
let hook: ReturnType<typeof usePluginUpdate>;
let statusReads = 0;
let releaseOldRead: () => void;
const oldRead = new Promise<void>(resolve => { releaseOldRead = resolve; });
const app = {
  async callServerTool({ arguments: args }: { arguments: { action: string } }) {
    const reply = (status: string) => ({ structuredContent: { status, version: '1.1.0' } });
    switch (args.action) {
      case 'story_app_check_update': return reply('current');
      case 'story_app_install_update': return reply('preparing');
      case 'story_app_update_status':
        if (++statusReads === 1) return reply('ready');
        if (statusReads === 2) { await oldRead; return reply('idle'); }
        return reply('installing');
      default: return { structuredContent: { items: [] } };
    }
  },
} as unknown as AppClient;

function UpdatePanel() {
  hook = usePluginUpdate({
    appRef: { current: app }, data: { config } as BootstrapData, setData: () => {}, setStatusMsg: () => {},
    companionMode: false, tab: 'state', stateSubTab: 'about', pendingSend: null, uiVersion: '1.0.0',
  });
  return null;
}

async function run() {
  checkLayout();
  flushSync(() => root.render(<UpdatePanel />));
  for (let i = 0; i < 60 && hook.updateInstall.status !== 'ready'; i++) await tick();
  const refresh = hook.refreshUpdateInfo(true);
  await tick();
  if (statusReads !== 2) throw Error('missing reconciliation read');
  await hook.installDownloadedUpdate();
  for (let i = 0; i < 60 && hook.updateInstall.status !== 'installing'; i++) await tick();
  if (!hook.updateFlowLocked) throw Error('install did not lock sending');
  releaseOldRead();
  await refresh;
  await tick();
  if (!hook.updateFlowLocked || hook.updateInstall.status !== 'installing') throw Error('stale read unlocked active install');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
