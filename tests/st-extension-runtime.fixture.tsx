import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppView } from '../src/ui/App';

const state = { log: [] as string[], actions: 0, calls: 0, events: 0, disabled: 0 };
(window as any).probe = state;
const vendor = `
  (function(root, factory) {
    if (typeof define === 'function' && define.amd) define([], factory);
    else if (typeof exports === 'object') exports.TextTools = factory();
    else root.TextTools = factory();
  })(globalThis, function() { return { cap: text => text.toUpperCase() }; });
`;
const entries: Record<string, string> = {
  legacy: `
    import { eventSource, event_types } from '../../../../script.js';
    const p = window.probe;
    p.log.push('legacy');
    eventSource.on(event_types.APP_INITIALIZED, () => p.log.push('initialized'));
    eventSource.on(event_types.APP_READY, async () => {
      await Promise.resolve();
      p.log.push('ready');
    });
    export function init() { throw Error('undeclared init must not run'); }
  `,
  modern: `
    import { getContext } from '../../../../scripts/extensions.js';
    import { SlashCommandParser } from '../../../../scripts/slash-commands/SlashCommandParser.js';
    import { SlashCommand } from '../../../../scripts/slash-commands/SlashCommand.js';
    import { chat_completion_sources } from '../../../../scripts/openai.js';
    const p = window.probe;
    if (chat_completion_sources.OPENAI !== 'openai' || TavernHelper.getCharData().name !== 'Fixture') throw Error('missing host APIs');
    p.log.push('modern entry');
    async function loadTools(response) {
      const content = await response.text();
      const scope = {};
      const factory = new Function("define", "globalThis", "exports", \`\${content}\nreturn globalThis.TextTools;\`);
      return factory.call(scope, undefined, scope, undefined);
    }
    export async function activate() {
      const file = await fetch('/scripts/extensions/third-party/modern/vendor.js');
      const tools = await loadTools(file);
      if (tools.cap('first') !== 'FIRST' || window.TextTools) throw Error('isolated library failed');
      p.loadTools = loadTools;
      await new Promise(r => setTimeout(r, 20));
      const ctx = getContext();
      if (ctx.extensionSettings.saved !== 42) throw Error('settings still loading');
      p.log.push('modern active');
      if (!p.loadingImage) {
        p.loadingImage = new Image();
        p.loadingImage.src = '/user/images/Gallery/pending.svg';
      }
      ctx.eventSource.on(ctx.eventTypes.APP_READY, () => {
        p.log.push('modern ready');
        const el = document.createElement('button');
        el.id = 'probe-action';
        el.onclick = () => {
          p.actions++;
          ctx.extensionSettings.clicks = p.actions;
          ctx.saveSettingsDebounced();
        };
        document.getElementById('extensions_settings').appendChild(el);
        document.getElementById('extensions_settings2').appendChild(document.createTextNode('probe'));
      });
      ctx.eventSource.on('probe-event', () => p.events++);
      SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'probe', aliases: ['pp'], callback: (args, value) => {
          p.calls++;
          return args.tag + '-' + value;
        }
      }));
      const { MacrosParser } = await import('/scripts/macros.js');
      MacrosParser.registerMacro('customNote', () => 'note');
      if (ctx.substituteParams('{{customNote}}') !== 'note') throw Error('macro substitution failed');
      ctx.registerFunctionTool({ name: 'probe-tool' });
    }
    export function stop() { p.disabled++; }
  `,
  broken: `
    const ctx = SillyTavern.getContext();
    ctx.eventSource.on('probe-event', () => window.probe.log.push('leak'));
    ctx.registerSlashCommand('failed-command', () => 'leak');
    const el = document.createElement('div');
    el.id = 'failed-control';
    document.getElementById('extensions_settings').appendChild(el);
    throw Error('deliberate activation failure');
  `,
};
const manifest = (id: string, loadingOrder: number) => ({
  id, displayName: id, version: '1.0.0', jsFile: 'index.js', sizeBytes: 100, enabled: true, loadingOrder,
});
let extensions = [
  { ...manifest('modern', 2), hooks: { activate: 'activate', disable: 'stop' }, dependencies: ['third-party/legacy'] },
  manifest('broken', 1), manifest('legacy', 3), { ...manifest('blocked', 0), dependencies: ['absent'] },
];
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const reads: string[] = [];
let settings = { saved: 42, clicks: 0 };
let settingsReads = 0;
let releasePhoto: (() => void) | undefined;
let avatarReads = 0;
Object.assign(App.prototype, {
  async connect() {}, async close() {}, getHostCapabilities() { return { message: {} }; },
  getHostContext() { return {}; }, async sendSizeChanged() {},
  async callServerTool(req: { arguments: { action: string; params: any } }) {
    const { action, params } = req.arguments;
    if (action === 'story_app_get_card_frontend') return { structuredContent: {
      cardId: 'fixture', cardName: 'Fixture', charData: { name: 'Fixture' }, customExtensions: {},
      worldbooks: [], worldbookNames: [], helperScripts: [], htmlTemplates: [],
    } };
    if (action === 'story_app_get_extension_settings') {
      // A transient IPC failure must not activate a plugin with empty defaults.
      if (++settingsReads === 1) return { isError: true };
      await wait(240);
      return { structuredContent: { settings: { ...settings } } };
    }
    if (action === 'story_app_save_extension_settings') {
      settings = JSON.parse(params.jsonText);
      return { structuredContent: { ok: true } };
    }
    if (action === 'story_app_card_avatars') {
      avatarReads++;
      return { structuredContent: { avatars: [{ id: 'fixture', dataUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }] } };
    }
    if (action === 'story_app_st_media' && params.action === 'read') {
      const gallery = params.kind === 'images' && params.folder === 'Gallery' && ['photo.svg', 'pending.svg'].includes(params.filename);
      if (gallery && params.filename === 'pending.svg') await new Promise<void>(resolve => { releasePhoto = resolve; });
      const thumbnail = params.kind === 'files' && !params.folder && params.filename === 'thumb.svg';
      if (!gallery && !thumbnail) return { isError: true };
      return { structuredContent: { ok: true, mimeType: 'image/svg+xml',
        dataBase64: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="11" height="13"/>') } };
    }
    if (action === 'story_app_managed_extension') {
      if (params.action === 'toggle') {
        extensions = extensions.map(item => item.id === params.id ? { ...item, enabled: params.enabled } : item);
        return { structuredContent: { ok: true, extensions } };
      }
      if (params.action === 'readFile') {
        if (params.relPath === 'vendor.js') return { structuredContent: {
          ok: true, encoding: 'utf8', mimeType: 'text/javascript', content: vendor,
        } };
        if (params.relPath === 'themes/example.css') return { structuredContent: {
          ok: true, encoding: 'utf8', mimeType: 'text/css', content: '@import "./nested.css";',
        } };
        const css = params.relPath === 'themes/nested.css';
        if (!css && params.relPath !== 'icon.svg') return { isError: true };
        return { structuredContent: { ok: true, encoding: 'utf8', mimeType: css ? 'text/css' : 'image/svg+xml',
          content: css ? ':host { --probe: mounted; background-image: url(../icon.svg) }' :
            '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="9"/>' } };
      }
      reads.push(params.id);
      return { structuredContent: { ok: true, entryJsFile: 'index.js', modules: {
        'vendor.js': vendor, 'index.js': entries[params.id], 'first.js': 'window.sequence = [1]', 'second.js': 'window.sequence.push(2)',
        'staged.js': 'window.stagedScript = true', 'shadow.js': 'window.shadowScript = true',
      },
        css: '.test-only-' + params.id + ' { color: red; }' } };
    }
    return { structuredContent: {
      config: { enabled: true, activeCardId: 'fixture', userName: 'User' }, activeChatSlot: 'default',
      cards: [{ id: 'fixture', name: 'Fixture', firstMessage: 'Start' }],
      sessionState: { affection: 0, inventory: [] }, latestOptions: [], presets: [], lorebooks: [], statData: {},
      storyTurns: [{ index: 1, turnId: 't1', createdAt: '2026-10-10T10:00:00.000Z', userMessage: 'go', narrative: 'probe floor' }],
      managedExtensions: extensions,
    } };
  },
});
const get = (id: string) => document.getElementById(id);
const context = () => (window as any).SillyTavern.getContext();
function check(value: unknown, label: string) {
  if (!value) throw Error(label + ' ' + JSON.stringify({ state, reads }) + ' ' + document.body.innerText.slice(-500));
}
async function until(test: () => unknown) {
  for (let i = 0; i < 150; ++i) { if (test()) return; await wait(35); }
  check(false, String(test));
}
async function tab(text: string) {
  const button = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes(text) && b.offsetWidth);
  await until(button);
  button()!.click();
  await wait(40);
}
async function toggle(name: string) {
  const input = () => document.querySelector<HTMLInputElement>('input[aria-label="启用 ' + name + '"]');
  await until(() => input() && !input()!.disabled);
  input()!.click();
}

async function run() {
  const container = document.getElementById('root')!;
  const native = {
    append: Node.prototype.appendChild, before: Node.prototype.insertBefore,
    add: Element.prototype.append, prepend: Element.prototype.prepend,
    html: Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!.set,
    shadow: Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'innerHTML')!.set,
    insert: Element.prototype.insertAdjacentHTML, attach: Element.prototype.attachShadow,
    fragment: DocumentFragment.prototype.append, shadowAppend: ShadowRoot.prototype.append,
    image: Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!.set,
  };
  const nativeMarkup = () => native.html === Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!.set &&
    native.shadow === Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'innerHTML')!.set &&
    native.insert === Element.prototype.insertAdjacentHTML;
  const nativeDom = () => nativeMarkup() && native.append === Node.prototype.appendChild &&
    native.before === Node.prototype.insertBefore && native.add === Element.prototype.append &&
    native.prepend === Element.prototype.prepend && native.attach === Element.prototype.attachShadow &&
    native.image === Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!.set &&
    native.shadowAppend === ShadowRoot.prototype.append;
  const first = createRoot(container);
  first.render(<AppView />);
  await until(() => state.log.includes('ready'));
  await until(() => get('probe-action'));
  const menuSlot = get('extensionsMenu')!;
  const trigger = get('extensionsMenuButton')!;
  const panel = get('reader-extensions')!;
  const entry = document.createElement('a');
  entry.className = 'list-group-item';
  entry.textContent = 'Menu action';
  let selections = 0;
  entry.onclick = event => {
    event.stopPropagation();
    selections++;
    menuSlot.style.display = 'none';
  };
  check(trigger.hidden && trigger.previousElementSibling?.classList.contains('composer-replay'), 'empty menu or wrong position');
  menuSlot.append(entry);
  await until(() => !trigger.hidden);
  trigger.click();
  await until(() => panel.matches(':popover-open'));
  entry.click();
  await until(() => !panel.matches(':popover-open'));
  trigger.click();
  await until(() => entry.getClientRects().length);
  check(selections === 1, 'duplicate menu action');
  entry.remove();
  await until(() => trigger.hidden && !panel.matches(':popover-open'));
  const inline = document.createElement('script');
  inline.type = 'module';
  inline.textContent = 'import(' + JSON.stringify(location.origin + '/scripts/world-info.js') +
    ').then(m => window.books = [m.world_names, m.world_info.globalSelect, m.selected_world_info]);';
  document.head.appendChild(inline);
  await until(() => (window as any).books);
  check((window as any).books.every(Array.isArray), 'missing native world information');
  check(nativeMarkup(), 'extension replaced native HTML writers');
  check(native.fragment === DocumentFragment.prototype.append, 'ordinary fragment append was replaced');
  const deferred = document.createElement('script');
  deferred.type = 'module';
  document.head.appendChild(deferred);
  deferred.text = 'import("/scripts/world-info.js").then(m => window.lateBooks = m.world_names);';
  await until(() => Array.isArray((window as any).lateBooks));
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-xmark';
  document.body.appendChild(icon);
  const fonts = await document.fonts.load('900 16px "Font Awesome 6 Free"');
  check(fonts.length && icon.offsetWidth > 0, 'icon-only controls have no hit area');
  icon.remove();
  const storage = (window as any).localforage;
  const index = storage.createInstance({ name: 'fixture', storeName: 'features', driver: storage.INDEXEDDB });
  await index.setItem('sample', new Float32Array([0.5, 1]));
  check((await index.getItem('sample'))?.[0] === 0.5, 'local extension index lost typed data');
  await index.removeItem('sample');
  check((await fetch('/api/vector/list', { method: 'POST' })).status === 501, 'missing local index fallback signal');
  const base = '/scripts/extensions/third-party/modern/';
  const dataScript = document.createElement('script');
  dataScript.type = 'application/json';
  document.head.appendChild(dataScript);
  const offline = document.implementation.createHTMLDocument();
  const external = offline.createElement('script');
  external.src = base + 'first.js';
  offline.head.appendChild(external);
  const config = document.createElement('script');
  config.type = 'application/json';
  config.src = base + 'first.js';
  document.head.appendChild(config);
  const shadowHost = document.createElement('div');
  const shadowScript = document.createElement('script');
  shadowScript.src = base + 'shadow.js';
  shadowHost.attachShadow({ mode: 'open' }).append(shadowScript);
  document.body.appendChild(shadowHost);
  const holder = document.createElement('div');
  const staged = document.createElement('script');
  let loaded = 0;
  staged.onload = () => { loaded++; };
  staged.src = base + 'staged.js';
  holder.appendChild(staged);
  await wait(10);
  document.head.appendChild(holder);
  await until(() => (window as any).stagedScript && releasePhoto);
  for (const path of ['first.js', 'second.js']) {
    const script = document.createElement('script');
    script.src = base + path + '?timestamp=123';
    script.async = false;
    document.head.appendChild(script);
  }
  const host = document.body.appendChild(document.createElement('div'));
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = base + 'themes/example.css';
  host.attachShadow({ mode: 'open' }).append(sheet);
  const image = new Image();
  image.src = base + 'icon.svg';
  await until(() => (window as any).sequence?.join() === '1,2' && getComputedStyle(host).getPropertyValue('--probe') && image.naturalWidth === 7);
  check(getComputedStyle(host).getPropertyValue('--probe').trim() === 'mounted' &&
    getComputedStyle(host).backgroundImage.includes('blob:'), 'stylesheet or nested resource failed');
  const content = document.createElement('div');
  host.shadowRoot!.appendChild(content);
  content.innerHTML = '<img src="' + base + 'icon.svg"/>';
  await until(() => content.querySelector('img')?.naturalWidth === 7);
  content.insertAdjacentHTML('afterend', '<img src="' + base + 'icon.svg"/>');
  await until(() => (content.nextElementSibling as HTMLImageElement)?.naturalWidth === 7);
  content.innerHTML = '<img src="/user/media/files/thumb.svg?rev=1"/><img src="/user/media/images/Gallery/photo.svg"/>';
  await until(() => Array.from(content.querySelectorAll('img')).every(img => img.naturalWidth === 11));
  // A template can render a card avatar and reuse that node for a gallery image.
  const previousReads = avatarReads;
  content.innerHTML = '<img src="/characters/Fixture.png"/>';
  const preview = content.querySelector('img')!;
  await until(() => preview.naturalWidth === 1);
  preview.setAttribute('src', '/user/images/Gallery/photo.svg');
  await until(() => preview.naturalWidth === 11);
  preview.setAttribute('src', base + 'icon.svg');
  await until(() => preview.naturalWidth === 7);
  check(avatarReads === previousReads + 1, 'repeated avatar fetch');
  const lateHost = document.body.appendChild(document.createElement('div'));
  await wait(20);
  const lateRoot = lateHost.attachShadow({ mode: 'open' });
  lateRoot.innerHTML = '<div><img src="' + base + 'icon.svg"/></div>';
  await until(() => lateRoot.querySelector('img')?.naturalWidth === 7);
  const photo = new Image();
  photo.src = '/user/images/Gallery/photo.svg';
  host.shadowRoot!.appendChild(photo);
  await until(() => photo.naturalWidth === 11);
  photo.src = '/user/images/Gallery/photo.svg';
  photo.src = image.src;
  await until(() => photo.naturalWidth === 7);
  check(photo.src === image.src, 'a late media response replaced a newer image');
  const imageUrl = image.src;
  const button = get('probe-action')!;
  const slot = get('extensions_settings2')!;
  check(!button.getClientRects().length && get('send_textarea'), 'not a cold start on the reader');
  check(state.log.join(',') === 'legacy,modern entry,modern active,initialized,ready,modern ready', 'startup order');
  check(!reads.includes('blocked') && !get('failed-control') && !context().SlashCommandParser.commands['failed-command'], 'failed extension leaked');
  const form = get('send_form')!;
  const quick = get('qr--bar')!.appendChild(document.createElement('button'));
  const floor = Array.from(document.querySelectorAll('#chat .mes_text')).find(el => el.textContent?.includes('probe floor'));
  check(floor, 'missing reader floor');
  const panelNode = floor!.appendChild(document.createElement('span'));
  for (let i = 0; i < 2; ++i) {
    await tab('设置');
    check(form.getClientRects().length, 'opening settings hid the reader before selecting a page');
    await tab('状态与设置');
    check(!form.getClientRects().length && (get('send_but') as HTMLButtonElement)?.disabled, 'background send enabled');
    await tab('扩展与插件');
    check(get('probe-action') === button && get('extensions_settings2') === slot && button.getClientRects().length, 'lost controls');
    check(document.querySelector('[data-state="missing"]') && document.querySelector('[data-state="failed"]'), 'missing statuses');
    button.click();
    await tab('正文');
    check(form === get('send_form') && quick.isConnected && panelNode.isConnected && form.getClientRects().length,
      'lost extension controls in the reader');
  }
  check(state.actions === 2 && reads.filter(id => id === 'legacy').length === 1, 'duplicate handlers');
  await until(() => settings.clicks === 2);
  const result = await context().executeSlashCommandsWithOptions('/pp tag=ok text');
  check(result.pipe === 'ok-text' && state.calls === 1, 'missing command');
  await context().eventSource.emit('probe-event');
  await tab('设置');
  await tab('状态与设置');
  await tab('扩展与插件');
  await toggle('modern');
  await until(() => state.disabled && !get('probe-action'));
  releasePhoto!();
  await wait(90);
  const lateImage = (window as any).probe.loadingImage;
  const leaks = [
    Object.hasOwn(dataScript, 'textContent') && 'non-module script intercepted',
    !external.hasAttribute('src') && 'offline document mutated',
    !config.hasAttribute('src') && 'data src replaced with executable script text',
    !(window as any).shadowScript && 'script inside a staged shadow tree did not run',
    loaded !== 1 && 'staged script lost its load event',
    lateImage.hasAttribute('src') && 'disabled extension image was populated',
  ].filter(Boolean);
  check(!leaks.length, leaks.join(', '));
  await context().eventSource.emit('probe-event');
  const retired = (window as any).probe.loadTools;
  check(await retired(new Response(vendor)).then(() => false, () => true), 'unloaded library remained callable');
  check(!await fetch(imageUrl).then(() => true, () => false), 'extension asset survived unload');
  check(state.events === 1 && !state.log.includes('leak') && !slot.textContent, 'unload left controls or events');
  check(context().substituteParams('{{customNote}}') === '{{customNote}}', 'unload left a macro');
  check(!context().SlashCommandParser.commands.pp && !context().ToolManager.tools.length, 'unload left a command or tool');
  check(!document.querySelector('style[data-tavern-managed-ext="modern"]'), 'unload left a style');
  await toggle('modern');
  await until(() => get('probe-action'));
  await context().eventSource.emit('probe-event');
  await context().executeSlashCommandsWithOptions('/probe tag=ok again');
  check(state.events === 2 && state.calls === 2 && state.disabled === 1, 'reactivation duplicated callbacks');
  check(state.log.filter(item => item === 'ready').length === 1 && state.log.filter(item => item === 'modern ready').length === 2,
    'ready replayed to the wrong subscribers');
  await toggle('legacy');
  await until(() => document.querySelector('[data-state="reload"]'));
  check(!get('probe-action'), 'dependency stayed active');
  await toggle('legacy');
  await wait(70);
  check(reads.filter(id => id === 'legacy').length === 1, 'legacy code ran twice in the same document');
  const previous = context().SlashCommandParser;
  first.unmount();
  check(!Object.hasOwn(deferred, 'text') && !Object.hasOwn(deferred, 'innerHTML'), 'deferred script kept its shims');
  check(!('localforage' in window), 'extension storage library survived unmount');
  const originalStorage = (window as any).localforage = { external: true };
  const reopened = createRoot(container);
  reopened.render(<AppView />);
  await until(() => get('probe-action'));
  check(previous !== context().SlashCommandParser && context().SlashCommandParser === (window as any).SlashCommandParser,
    'global registry stayed bound to the previous sidebar');
  check(context().extensionSettings.clicks === 2, 'settings lost across restart');
  await context().executeSlashCommandsWithOptions('/pp tag=ok after-restart');
  check(state.calls === 3, 'command did not execute once after restart');
  reopened.unmount();
  check((window as any).localforage === originalStorage, 'existing storage global was replaced or removed');
  delete (window as any).localforage;
  check(nativeDom(), 'unmount left DOM hooks');
  extensions = [];
  const plain = createRoot(container);
  plain.render(<AppView />);
  await until(() => get('send_textarea'));
  await wait(80);
  check(nativeDom(), 'a reader without extensions or scripts intercepted DOM methods');
  plain.unmount();
}
const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
