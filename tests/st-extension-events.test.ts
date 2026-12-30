import { describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { createContextEventSource, createFunctionToolRegistry, ST_EVENT_TYPES } from '../src/ui/st-context';
import { beginExtensionCapture, captureExtensionCallback, trackExtensionEffect } from '../src/ui/compat/extension-effects';

describe('managed extension event dispatch', () => {
  it('does not unload a helper iframe that initialized during an extension await', async () => {
    const source = createContextEventSource();
    const tools = createFunctionToolRegistry();
    const ext = beginExtensionCapture('loading');
    const hit = vi.fn();
    try {
      runInNewContext("source.on('event', () => hit()); tools.registerFunctionTool({name:'helper'})", { source, tools, hit });
      tools.registerFunctionTool({ name: 'managed' });
      ext.finish();
      tools.clearHelperTools();
      expect(tools.ToolManager.tools.map(item => item.name)).toEqual(['managed']);
    } finally { ext.dispose(); }
    await source.emit('event');
    expect(hit).toHaveBeenCalledOnce();
    expect(tools.ToolManager.tools).toEqual([]);
  });
  it('awaits listeners in order, isolates rejections and honors makeFirst/makeLast', async () => {
    const source = createContextEventSource();
    const log: string[] = [];
    const last = () => log.push('last');
    const before = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      source.on('save', last);
      source.on('save', async () => { await Promise.resolve(); log.push('write'); });
      source.on('save', async () => { throw Error('broken extension'); });
      source.on('save', () => log.push('read'));
      source.makeLast('save', last);
      source.makeFirst('save', () => log.push('first'));
      await source.emit('save');
      expect(log).toEqual(['first', 'write', 'read', 'last']);
      expect(before).toHaveBeenCalled();
    } finally { before.mockRestore(); }
  });

  it.each(['APP_INITIALIZED', 'APP_READY'] as const)('replays %s only to new listeners, even across a delayed first dispatch', async key => {
    const source = createContextEventSource();
    const ready = ST_EVENT_TYPES[key];
    expect(ready).toBe(key.toLowerCase());
    const log: string[] = [];
    const first = async () => { await Promise.resolve(); log.push('first'); };
    source.on(ready, first);
    const pending = source.emit(ready, 'saved');
    source.once(ready, value => log.push('during:' + value));
    await pending;
    const late = (value: unknown) => log.push('late:' + value);
    source.on(ready, late);
    source.on(ready, late);
    source.makeFirst(ready, first);
    source.once(ready, value => log.push('once:' + value));
    await source.emit(ready, 'again');
    expect(log).toEqual(['first', 'during:saved', 'late:saved', 'once:saved']);
    expect(source.events[ready]).toEqual([first, late]);
    const ordinary = vi.fn();
    await source.emit('normal');
    source.on('normal', ordinary);
    expect(ordinary).not.toHaveBeenCalled();
  });

  it('runs once handlers once across overlapping events and supports stop/removeListener', async () => {
    const source = createContextEventSource();
    const once = vi.fn();
    const removed = vi.fn();
    source.on('update', async () => { await Promise.resolve(); });
    source.once('update', once);
    source.on('update', removed).stop();
    await Promise.all([source.emitAndWait('update'), source.emit('update')]);
    source.on('update', removed);
    source.removeListener('update', removed);
    await source.emit('update');
    expect(once).toHaveBeenCalledOnce();
    expect(removed).not.toHaveBeenCalled();
  });

  it('releases a stalled startup observer so a later extension can initialize and unload', async () => {
    vi.useFakeTimers();
    const before = vi.spyOn(console, 'error').mockImplementation(() => {});
    const source = createContextEventSource();
    const ext = beginExtensionCapture('stalled');
    try {
      source.on(ST_EVENT_TYPES.APP_READY, () => new Promise(() => {}));
      ext.finish();
      const next = vi.fn();
      source.on(ST_EVENT_TYPES.APP_READY, next);
      const ready = source.emit(ST_EVENT_TYPES.APP_READY);
      await vi.advanceTimersByTimeAsync(5100);
      await ready;
      expect(next).toHaveBeenCalledOnce();
      expect(before).toHaveBeenCalledOnce();
      ext.dispose();
      expect(source.events[ST_EVENT_TYPES.APP_READY]).toEqual([next]);
    } finally {
      ext.dispose();
      before.mockRestore();
      vi.useRealTimers();
    }
  });

  it('disposes registrations made at startup and in async callbacks without touching another extension', async () => {
    const source = createContextEventSource();
    const tools = createFunctionToolRegistry();
    const hit = vi.fn();
    const survivor = vi.fn();
    const disposePrompt = vi.fn();
    const a = beginExtensionCapture('a');
    const oldCallback = captureExtensionCallback(hit);
    source.on('ready', async () => {
      await Promise.resolve();
      source.on('change', hit);
      trackExtensionEffect(disposePrompt);
      tools.registerFunctionTool({ name: 'a' });
    });
    a.finish();
    const b = beginExtensionCapture('b');
    source.on('change', survivor);
    tools.registerFunctionTool({ name: 'b' });
    b.finish();
    await source.emit('ready');
    await source.emit('change');
    a.dispose();
    a.dispose();
    oldCallback();
    await source.emit('change');
    expect(hit).toHaveBeenCalledOnce();
    expect(survivor).toHaveBeenCalledTimes(2);
    expect(disposePrompt).toHaveBeenCalledOnce();
    expect(tools.ToolManager.tools.map(tool => tool.name)).toEqual(['b']);
    b.dispose();
    expect(source.events.change).toHaveLength(0);
  });
});
