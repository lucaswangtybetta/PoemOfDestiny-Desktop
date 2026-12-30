import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { findLocalChromeBinary } from './local-chrome.js';

const chrome = findLocalChromeBinary();

it.skipIf(!chrome)('offers optional quick setup once, starts without a helper and resumes the chosen save', async () => {
  await runBrowserFixture('tests/reader-welcome.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('switches all reader skins in place and groups the reader destinations under settings', async () => {
  await runBrowserFixture('tests/reader-header.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('keeps transparent dialogue frames in sync across light and dark skins without reloading cards', async () => {
  await runBrowserFixture('tests/reader-card-scheme.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('docks late helper launches in story order and retains their actions across settings pages', async () => {
  await runBrowserFixture('tests/composer-shortcuts.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('syncs only the library frame and preset helper with the current reader theme', async () => {
  await runBrowserFixture('tests/tool-frames.fixture.ts');
}, 60_000);

it.skipIf(!chrome)('links current-chat illustration actions without touching character sheets or selecting other rows', async () => {
  await runBrowserFixture('tests/library-art.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('aligns only new replies and leaves the reader free to scroll', async () => {
  await runBrowserFixture('tests/reader-scroll.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('renders styled story cards without leaking styles or mounting active content', async () => {
  await runBrowserFixture('tests/reader-info-cards.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('fills the reading area for floor edits without moving the transcript or sending a draft', async () => {
  await runBrowserFixture('tests/reader-editor.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('fits runtime settings and ignores old update checks after starting a new install', async () => {
  await runBrowserFixture('tests/runtime-settings.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('dispatches generation once with and without an active helper and cancels stale sends', async () => {
  await runBrowserFixture('tests/st-extension-generation.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('starts and unloads managed extensions in the sidebar without helper scripts', async () => {
  await runBrowserFixture('tests/st-extension-runtime.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('installs catalog extensions with a pinned revision and imports helpers separately', async () => {
  await runBrowserFixture('tests/extension-catalog.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('preserves native extension controls and status at narrow and wide widths', async () => {
  await runBrowserFixture('tests/extension-settings.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('keeps debounced settings and ST REST writes consistent in the mounted sidebar', async () => {
  await runBrowserFixture('tests/st-rest-save.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('routes helper sends through the mounted host and surfaces Companion failures', async () => {
  await runBrowserFixture('tests/helper-runtime.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('scopes shortcut recording to the mounted control and honors saved settings', async () => {
  await runBrowserFixture('tests/panel-fullscreen.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('protects drafts before and during both reader replay actions', async () => {
  await runBrowserFixture('tests/reader-replay.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('confirms destructive history actions and routes desktop and Companion JSONL transfers', async () => {
  await runBrowserFixture('tests/history-controls.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('shows extension toast messages without blocking sidebar controls', async () => {
  await runBrowserFixture('tests/host-toast.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('activates managed modules inside cross-origin srcdoc and blob sidebars', async () => {
  await runBrowserFixture('tests/extension-frame.fixture.ts');
}, 60_000);

it.skipIf(!chrome)('runs concurrent helper modules and jQuery module widgets under a CSP without blob imports', async () => {
  await runBrowserFixture('tests/codex-helper.fixture.ts');
}, 60_000);

it.skipIf(!chrome)('opens one latest status panel and ignores old replies after a turn change', async () => {
  await runBrowserFixture('tests/status-panel.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('opens avatar tools above the sheet, saves a cropped copy and previews library cleanup', async () => {
  await runBrowserFixture('tests/status-avatars.fixture.tsx');
}, 60_000);

it.skipIf(!chrome)('themes action options in place while preserving input handlers and unrelated cards', async () => {
  await runBrowserFixture('tests/reader-action-options.fixture.ts');
}, 60_000);

async function runBrowserFixture(entry: string) {
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    logLevel: 'error',
    build: {
      // Modern local Chrome can run the bundle directly. Vite 6's lib-mode esbuild helper
      // relocation otherwise substitutes "use strict" into React's literal "$&/" replacement.
      write: false, minify: false, target: 'esnext',
      lib: { entry: path.resolve(entry), name: 'Fixture', formats: ['iife'] },
    },
  });
  const result = Array.isArray(bundle) ? bundle[0] : bundle;
  if (!('output' in result)) throw new Error('Missing fixture bundle');
  const js = result.output[0].code;
  const html = [
    '<!doctype html><meta charset="utf-8">',
    entry === 'tests/st-extension-runtime.fixture.tsx' || entry === 'tests/codex-helper.fixture.ts'
      ? `<meta http-equiv="Content-Security-Policy" content="script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:">`
      : '',
    '<div id="root"></div>',
    '<script>window.onerror=m=>fetch("/result",{method:"POST",body:String(m)})</script>',
    '<script src="/app.js"></script>',
  ].join('');
  const server = http.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  const browser = spawn(chrome!, [
    '--headless=new', '--disable-gpu', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'http://127.0.0.1:' + address.port,
  ], { stdio: 'ignore' });
  let timer: ReturnType<typeof setTimeout>;
  try {
    const outcome = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Helper fixture timed out')), 30_000);
      browser.on('error', reject);
      browser.on('exit', code => reject(new Error('Chrome exited: ' + code)));
      server.on('request', async (req, res) => {
        if (req.url === '/result' && req.method === 'POST') {
          let body = '';
          for await (const chunk of req) body += chunk;
          res.end();
          resolve(body);
        } else if (req.url === '/app.js') {
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(js);
        } else if (req.url === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
        } else {
          res.writeHead(404).end();
        }
      });
    });
    expect(outcome).toBe('ok');
  } finally {
    clearTimeout(timer!);
    browser.kill();
    server.close();
    server.closeAllConnections();
  }
}
