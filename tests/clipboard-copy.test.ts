import { afterEach, describe, expect, it, vi } from 'vitest';
import { getClipboardCommands } from '../src/agy/clipboard';
import { copyTextWithFallback } from '../src/ui/CompanionWebSettings';

describe('clipboard fallback copy', () => {
  const originalNavigator = globalThis.navigator;
  const originalDocument = globalThis.document;

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  function installMockDom(execCommandResult: boolean) {
    const removed = vi.fn();
    const ta = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: removed,
    };
    const execCommand = vi.fn(() => execCommandResult);
    const appendChild = vi.fn();
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn(() => ta),
        body: { appendChild },
        execCommand,
      },
      configurable: true,
      writable: true,
    });
    return { ta, execCommand, appendChild, removed };
  }

  it('falls back to execCommand when navigator.clipboard.writeText rejects in a sandboxed iframe', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          writeText: vi.fn().mockRejectedValue(new DOMException('Blocked by sandbox', 'NotAllowedError')),
        },
      },
      configurable: true,
      writable: true,
    });
    const dom = installMockDom(true);
    const hostFallback = vi.fn().mockResolvedValue(true);

    const ok = await copyTextWithFallback('12345678', hostFallback);

    expect(ok).toBe(true);
    expect(dom.execCommand).toHaveBeenCalledWith('copy');
    expect(dom.removed).toHaveBeenCalledTimes(1);
    expect(hostFallback).not.toHaveBeenCalled();
  });

  it('falls back to host MCP clipboard when both navigator.clipboard and execCommand fail', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
        },
      },
      configurable: true,
      writable: true,
    });
    const dom = installMockDom(false);
    const hostFallback = vi.fn().mockResolvedValue(true);

    const ok = await copyTextWithFallback('http://192.168.1.2:18765/#k=abc', hostFallback);

    expect(ok).toBe(true);
    expect(dom.execCommand).toHaveBeenCalledWith('copy');
    expect(dom.removed).toHaveBeenCalledTimes(1);
    expect(hostFallback).toHaveBeenCalledWith('http://192.168.1.2:18765/#k=abc');
  });

  it('returns false when all three clipboard layers fail', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
        },
      },
      configurable: true,
      writable: true,
    });
    installMockDom(false);
    const hostFallback = vi.fn().mockResolvedValue(false);

    const ok = await copyTextWithFallback('tailscale serve --bg http://127.0.0.1:18765', hostFallback);
    expect(ok).toBe(false);
  });

  it('still reaches the desktop fallback if reading clipboard itself is denied', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { get clipboard() { throw new DOMException('Denied', 'SecurityError'); } },
      configurable: true,
    });
    const dom = installMockDom(false);
    const fallback = vi.fn().mockResolvedValue(true);
    expect(await copyTextWithFallback('pair', fallback)).toBe(true);
    expect(dom.removed).toHaveBeenCalledOnce();
    expect(fallback).toHaveBeenCalledWith('pair');
  });

  it('selects platform-appropriate host clipboard commands', () => {
    const winAscii = getClipboardCommands('12345678', 'win32');
    expect(winAscii[0].command).toBe('clip.exe');
    expect(winAscii[1].command).toBe('powershell.exe');

    const winUnicode = getClipboardCommands('中文配对提示', 'win32');
    expect(winUnicode).toHaveLength(1);
    expect(winUnicode[0].command).toBe('powershell.exe');

    expect(getClipboardCommands('abc', 'darwin').map((c) => c.command)).toEqual(['pbcopy']);
    expect(getClipboardCommands('abc', 'linux').map((c) => c.command)).toEqual(['wl-copy', 'xclip', 'xsel']);
  });
});
