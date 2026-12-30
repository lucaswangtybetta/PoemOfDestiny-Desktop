import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TavernStorage } from '../src/core/storage.js';
import { ST_COMPAT_VERSION, type ManagedExtensionInfo } from '../src/core/types.js';
import {
  ManagedExtensionRuntime, planExtensionActivation, type ExtensionHost,
} from '../src/ui/compat/extension-lifecycle.js';

function ext(id: string, patch: Partial<ManagedExtensionInfo> = {}): ManagedExtensionInfo {
  return { id, displayName: id, jsFile: 'index.js', version: '1', sizeBytes: 10, enabled: true, ...patch };
}

const runtime = new ManagedExtensionRuntime();
function fixture(sources: Record<string, string>) {
  const log: string[] = [];
  vi.stubGlobal('lifecycleTrace', log);
  const publish = vi.fn<ExtensionHost['publish']>();
  const readModules = vi.fn<ExtensionHost['readModules']>(async id => {
    if (!(id in sources)) throw Error('missing test bundle');
    return { modules: { 'index.js': sources[id] } };
  });
  const host: ExtensionHost = {
    origin: 'https://local.test',
    readModules,
    publish,
    ready: async () => { log.push('ready'); },
    beginExtensionCapture(id) {
      log.push('start ' + id);
      return {
        finish() { log.push('finish ' + id); },
        dispose() { log.push('dispose ' + id); },
      };
    },
  };
  return { log, host, readModules, last: () => publish.mock.calls.at(-1)! };
}

afterEach(() => {
  runtime.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('managed ST manifest and lifecycle', () => {
  it('keeps recognized fields, and restores the previous package if validation fails after the swap', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-lifecycle-'));
    try {
      const storage = new TavernStorage(dir);
      const install = (version: string) => storage.installManagedExtensionFiles([
        { name: 'manifest.json', content: JSON.stringify({
          id: 'phase-one', js: 'index.js', version, loading_order: '12',
          dependencies: ['third-party/first', null], requires: ['speech'], minimum_client_version: '1.10.2',
          hooks: { activate: 'start', disable: 'stop', unknown: 'ignored', clean: 2 },
        }) },
        { name: 'index.js', content: 'export const version = ' + version },
      ]);
      expect(install('1').info).toMatchObject({
        loadingOrder: 12, dependencies: ['third-party/first'], requires: ['speech'],
        minimumClientVersion: '1.10.2', hooks: { activate: 'start', disable: 'stop' },
      });
      storage.saveConfig({ managedExtensions: { 'phase-one': { enabled: true } } });
      storage.saveExtensionSettings({ original: { keep: 123 } });
      vi.spyOn(storage, 'listManagedExtensions').mockReturnValueOnce([]);
      expect(() => install('2')).toThrow('校验失败');
      const reopened = new TavernStorage(dir);
      expect(reopened.getManagedExtensionAssets('phase-one')).toMatchObject({
        info: { enabled: true, version: '1' }, js: 'export const version = 1',
      });
      expect(reopened.getExtensionSettings()).toEqual({ original: { keep: 123 } });
      expect(fs.readdirSync(path.join(dir, 'managed-extensions'))).toEqual(['phase-one']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('distinguishes dependencies, Extras modules, cycles and client minimums without blocking other extensions', () => {
    const { ordered, blocked } = planExtensionActivation([
      ext('client', { minimumClientVersion: '1.100.0' }),
      ext('extras', { requires: ['available'] }),
      ext('off', { enabled: false }),
      ext('needs-off', { dependencies: ['off'] }),
      ext('cycle', { dependencies: ['cycle-2'] }), ext('cycle-2', { dependencies: ['cycle'] }),
      ext('after', { dependencies: ['third-party/available'], loadingOrder: -5 }),
      ext('first', { loadingOrder: 1, minimumClientVersion: ST_COMPAT_VERSION }),
      ext('available', { loadingOrder: 9, dependencies: ['third-party/JS-Slash-Runner'] }),
    ]);
    expect(ordered.map(item => item.id)).toEqual(['first', 'available', 'after']);
    expect(blocked.get('client')).toContain(ST_COMPAT_VERSION);
    expect(blocked.get('extras')).toContain('Extras');
    expect(blocked.get('needs-off')).toContain('off');
    expect(blocked.get('cycle')).toContain('循环');
    expect(blocked.get('cycle-2')).toContain('循环');
  });

  it('awaits only declared hooks, isolates errors, and publishes readiness once after all initial entries', async () => {
    const { host, log, last } = fixture({
      a: 'globalThis.lifecycleTrace.push("top"); export function init(){ throw Error("undeclared") }',
      b: 'export async function start(){ await Promise.resolve(); globalThis.lifecycleTrace.push("activated") }',
      c: 'export function init(){ throw Error("plugin failed") }',
      e: 'export const other = 1;',
      f: 'globalThis.lifecycleTrace.push("still working")',
    });
    const initial = [ext('a'), ext('b', { hooks: { activate: 'start' } }), ext('c', { hooks: { activate: 'init' } }),
      ext('d', { dependencies: ['c'] }), ext('e', { hooks: { activate: 'missing' } }), ext('f')];
    await runtime.reconcile(initial, true, host);
    expect(log).toEqual(['start a', 'top', 'finish a', 'start b', 'activated', 'finish b',
      'start c', 'finish c', 'dispose c', 'start e', 'finish e', 'dispose e',
      'start f', 'still working', 'finish f', 'ready']);
    expect(last()[0]).toMatchObject({
      a: { state: 'ready' }, b: { state: 'ready' }, c: { state: 'failed', message: 'plugin failed' },
      d: { state: 'missing' }, e: { state: 'failed' }, f: { state: 'ready' },
    });
    const prior = [...log];
    await runtime.reconcile(initial, true, host);
    expect(log).toEqual(prior);
    await runtime.reconcile([...initial.slice(1), ext('a', { version: '2' })], true, host);
    expect(last()[0].a.state).toBe('reload');
    expect(log).toEqual(prior);
  });

  it('awaits disable, cleans tracked resources, and prevents duplicate old-style global registrations', async () => {
    const { host, log, last } = fixture({
      modern: [
        'export function init(){globalThis.lifecycleTrace.push("init")}',
        'export async function stop(){await Promise.resolve();globalThis.lifecycleTrace.push("stop")}',
        'export function enable(){globalThis.lifecycleTrace.push("enable")}',
      ].join('\n'),
      legacy: 'globalThis.lifecycleTrace.push("legacy")',
    });
    const list = [ext('modern', { hooks: { activate: 'init', disable: 'stop', enable: 'enable' } }), ext('legacy')];
    await runtime.reconcile(list, true, host);
    await runtime.reconcile(list, false, host);
    expect(last()[1]).toEqual([]);
    expect(log.slice(-3)).toEqual(['stop', 'dispose modern', 'dispose legacy']);
    await runtime.reconcile(list, true, host);
    expect(last()[0].legacy.state).toBe('reload');
    expect(last()[1]).toEqual(['modern']);
    expect(log.slice(-4)).toEqual(['start modern', 'enable', 'init', 'finish modern']);
    expect(log.filter(entry => entry === 'legacy')).toHaveLength(1);
    expect(log.filter(entry => entry === 'ready')).toHaveLength(1);
  });

  it('finishes an in-flight activation before running disable and never reports a canceled plugin ready', async () => {
    const { host, log, last } = fixture({
      async: 'export async function init(){ await globalThis.waitForDisable() }\nexport function stop(){ globalThis.lifecycleTrace.push("stopped") }',
    });
    const extList = [ext('async', { hooks: { activate: 'init', disable: 'stop' } })];
    let stop!: Promise<void>;
    vi.stubGlobal('waitForDisable', () => { stop = runtime.reconcile([], true, host); });
    await runtime.reconcile(extList, true, host);
    await stop;
    expect(log).toEqual(['start async', 'finish async', 'stopped', 'dispose async', 'ready']);
    expect(last()[1]).toEqual([]);
  });

  it('cancels a delayed module read before execution when disabled', async () => {
    const { host, log, readModules } = fixture({});
    let release!: () => void;
    readModules.mockImplementation(async () => {
      await new Promise<void>(resolve => { release = resolve; });
      return { modules: { 'index.js': 'globalThis.lifecycleTrace.push("wrong")' } };
    });
    const loading = runtime.reconcile([ext('slow')], true, host);
    await Promise.resolve();
    const off = runtime.reconcile([], true, host);
    release();
    await Promise.all([loading, off]);
    expect(log).toEqual(['ready']);
  });

  it('releases the activation queue when a disabled extension is still fetching chunks', async () => {
    const { host, log, readModules, last } = fixture({ other: 'globalThis.lifecycleTrace.push("other")' });
    let signal: AbortSignal | undefined;
    let release!: () => void;
    readModules.mockImplementationOnce(async (_id, abort) => {
      signal = abort;
      await new Promise<void>(resolve => { release = resolve; });
      return { modules: { 'index.js': 'globalThis.lifecycleTrace.push("disabled")' } };
    });
    const loading = runtime.reconcile([ext('slow')], true, host);
    await Promise.resolve();
    const changed = runtime.reconcile([ext('other')], true, host);
    try {
      expect(signal?.aborted).toBe(true);
      // 即使宿主未响应取消通知，新的扩展也能立即启动。
      await changed;
      expect(last()[1]).toEqual(['other']);
    } finally {
      release();
      await Promise.all([loading, changed]);
    }
    expect(log).toEqual(['start other', 'other', 'finish other', 'ready']);
  });
});
