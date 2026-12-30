import { afterEach, describe, expect, it, vi } from 'vitest';
import { isolatedGeneration } from '../src/ui/compat/isolated-generation';
import { ST_EVENT_TYPES as events } from '../src/ui/st-context';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('isolated reader sidebar', () => {
  it('keeps downloaded helper code and opening resources private to the local build', async () => {
    const { withLocalEntry } = await import('../src/ui/compat/embedded/resources');
    const { withBundledPrime } = await import('../src/ui/compat/prime/bundled');
    const text = "const version = '3.24.1'; /gh/rhys-3/destined-journey-assistant@v${version}/dist/destined-journey-assistant.js";
    const loader = 'async function downloadAssistant(retry) { return getRemote(); }';
    expect(withBundledPrime(text, loader, '"owner"')).toBe(loader);
    expect(withLocalEntry('var found = await resolve(config, "frontend/home/index.html");', false))
      .toBe('var found = await resolve(config, "frontend/home/index.html");');
  });

  it('matches the known loader and version only, preserving the original import and explicit resource version', async () => {
    vi.stubGlobal('__POD_ENTRIES__', { assistant: 'abc123', home: 'cached', homeData: 'data' });
    vi.stubGlobal('__POD_FRAMES__', {helper: 'helper', card:'card', opening:'opening'});
    const { withLocalEntry } = await import('../src/ui/compat/embedded/resources');
    const { withBundledPrime } = await import('../src/ui/compat/prime/bundled');
    const prime = "const version = '3.24.1'; /gh/rhys-3/destined-journey-assistant@v${version}/dist/destined-journey-assistant.js";
    const loader = 'async function downloadAssistant(retry) { return getRemote(); }';
    const mapped = withBundledPrime(prime, loader, '"test-script"');
    expect(mapped).toContain('atob("abc123")');
    expect(mapped).toContain('return getRemote()');
    expect(withBundledPrime(prime.replace('3.24.1', '4.0.0'), loader, '"owner"')).toBe(loader);
    const widget = '{"key":"命定之诗","roots":["https://cdn.poem-of-destiny.com/assets/{version}"],"version":"1.2.2",' +
      '"storageKey":"destiny:resource-root"};var found = await resolve(config, "frontend/home/index.html");';
    const installed = withLocalEntry(widget, false);
    expect(installed).toContain('POD_PINNED_OPENING');
    expect(installed).toContain('selected === config.version');
    expect(installed).toContain('await resolve(config, "frontend/home/index.html")');
    for (const alt of [widget.replace('1.2.2','1.4.0'),widget.replace('命定之诗','其他'),widget.replace('home','custom')]) {
      expect(withLocalEntry(alt, false)).toBe(alt);
    }
    expect(withLocalEntry(widget, true)).toBe(widget);
  });

  it('correlates simultaneous requests and applies the assistant edits to the pending generation', async () => {
    vi.stubGlobal('window', globalThis);
    const ports: MessagePort[] = [];
    const send = vi.fn((msg, _origin: string, transfer?: MessagePort[]) => {
      expect(msg.widgetId).toBe('current');
      if (transfer) ports.push(transfer[0]);
    });
    const reader = isolatedGeneration({postMessage:send} as unknown as Window, 'current');
    const a = reader.presetMacros!('a');
    const b = reader.presetMacros!('b');
    ports[1].postMessage({ok:true,value:{presetId:'b'}});
    ports[0].postMessage({ok:true,value:{presetId:'a'}});
    expect(await a).toMatchObject({presetId:'a'});
    expect(await b).toMatchObject({presetId:'b'});
    const controller = new AbortController();
    const setup = {signal:controller.signal};
    const start = reader.emit(events.GENERATION_STARTED,'normal',setup,false);
    expect(send.mock.calls[2][0].data.args[1].signal).toBeUndefined();
    expect(setup.signal).toBe(controller.signal);
    ports[2].postMessage({ok:true});
    await start;
    const payload = {chat:['old']};
    const change = reader.emit(events.CHAT_COMPLETION_PROMPT_READY,payload);
    ports[3].postMessage({ok:true,value:{chat:['new']}});
    await change;
    expect(payload.chat).toEqual(['new']);
    reader.cancel();
    expect(send.mock.lastCall?.[0]).toMatchObject({method:'cancel'});
    for (const port of ports) port.close();
  });

  it('fails visibly rather than silently using a previous macro value when the frame is gone', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    const send = vi.fn((_msg, _origin: string, transfer: MessagePort[]) => transfer[0].close());
    const reader = isolatedGeneration({postMessage:send} as unknown as Window, 'current');
    const expired = expect(reader.presetMacros!('missing')).rejects.toThrow('等待预设助手超时');
    await vi.advanceTimersByTimeAsync(8001);
    await expired;
    expect(send).toHaveBeenCalledTimes(1);
  });
});
