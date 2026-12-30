import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { formatFullscreenShortcut, fullscreenErrorMessage, matchesFullscreenKey } from '../src/ui/PanelFullscreen';
import { BLOCKED_COMPANION_ACTIONS } from '../src/agy/companion-web';
import { resetFullscreenSessionForTest, toggleFullscreen } from '../src/agy/panel-fullscreen';
import { TavernStorage } from '../src/core/storage';
import { createDefaultConfig } from '../src/core/types';

function makeFakeChild() {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  return child;
}

describe('panel fullscreen', () => {
  afterEach(() => {
    resetFullscreenSessionForTest();
  });

  it('explains how to restart an outdated MCP server and preserves unrelated errors', () => {
    const stale = new Error('Unknown app action: story_app_toggle_fullscreen');
    expect(fullscreenErrorMessage(stale)).toContain('更多操作 → 重启');
    expect(fullscreenErrorMessage('Panel unavailable')).toBe('Panel unavailable');
  });

  const key = { code: 'KeyF', altKey: true, shiftKey: true } as KeyboardEvent;
  it('only responds to the selected shortcut', () => {
    expect(matchesFullscreenKey(key, 'Alt+Shift+F')).toBe(true);
    expect(matchesFullscreenKey(key, '')).toBe(false);
    expect(matchesFullscreenKey(key, 'Ctrl+Shift+F')).toBe(false);
    expect(matchesFullscreenKey({ code: 'F9' } as KeyboardEvent, 'F9')).toBe(true);
  });

  it('formats presets and custom shortcuts while rejecting unsafe keys', () => {
    expect(formatFullscreenShortcut({ code: 'KeyF', altKey: true, shiftKey: true } as KeyboardEvent)).toBe('Alt+Shift+F');
    expect(formatFullscreenShortcut({ code: 'KeyF', ctrlKey: true, shiftKey: true } as KeyboardEvent)).toBe('Ctrl+Shift+F');
    expect(formatFullscreenShortcut({ code: 'Enter', altKey: true, shiftKey: true } as KeyboardEvent)).toBe('Alt+Shift+Enter');
    expect(formatFullscreenShortcut({ code: 'F9' } as KeyboardEvent)).toBe('F9');
    expect(formatFullscreenShortcut({ code: 'F10' } as KeyboardEvent)).toBe('F10');
    expect(formatFullscreenShortcut({ code: 'Digit1', ctrlKey: true, altKey: true } as KeyboardEvent)).toBe('Ctrl+Alt+1');
    expect(formatFullscreenShortcut({ code: 'Backquote', altKey: true } as KeyboardEvent)).toBe('Alt+Backquote');
    expect(formatFullscreenShortcut({ code: 'F12' } as KeyboardEvent)).toBe('F12');
    expect(formatFullscreenShortcut({ code: 'Space', ctrlKey: true } as KeyboardEvent)).toBe('Ctrl+Space');
    expect(formatFullscreenShortcut({ code: 'ArrowUp', altKey: true } as KeyboardEvent)).toBe('Alt+ArrowUp');

    for (const rejected of [
      { code: 'Escape' },
      { code: 'KeyA' },
      { code: 'KeyA', shiftKey: true },
      { code: 'KeyF', metaKey: true },
      { code: 'ControlLeft', ctrlKey: true },
      { code: 'AltLeft', altKey: true },
      { code: 'ShiftLeft', shiftKey: true },
    ]) {
      expect(formatFullscreenShortcut(rejected as KeyboardEvent)).toBeNull();
    }
  });

  it('matches custom shortcuts', () => {
    expect(matchesFullscreenKey({ code: 'Digit1', ctrlKey: true, altKey: true } as KeyboardEvent, 'Ctrl+Alt+1')).toBe(true);
    expect(matchesFullscreenKey({ code: 'F12' } as KeyboardEvent, 'F12')).toBe(true);
    expect(matchesFullscreenKey({ code: 'Backquote', altKey: true } as KeyboardEvent, 'Alt+Backquote')).toBe(true);
    expect(matchesFullscreenKey({ code: 'Digit2', ctrlKey: true, altKey: true } as KeyboardEvent, 'Ctrl+Alt+1')).toBe(false);
  });

  it('persists panelFullscreenShortcut in TavernStorage config across reloads', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-fullscreen-cfg-'));
    try {
      expect(createDefaultConfig().panelFullscreenShortcut).toBeUndefined();
      const writer = new TavernStorage(tmpDir);
      writer.saveConfig({ proseFontSize: 16 });
      expect(writer.getConfig().panelFullscreenShortcut).toBeUndefined();
      writer.saveConfig({ panelFullscreenShortcut: 'Ctrl+Alt+1' });
      const reader = new TavernStorage(tmpDir);
      expect(reader.getConfig().panelFullscreenShortcut).toBe('Ctrl+Alt+1');
      reader.saveConfig({ panelFullscreenShortcut: '' });
      expect(writer.getConfig().panelFullscreenShortcut).toBe('');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('leaves text editing, composition, held keys and consumed events alone', () => {
    for (const patch of [{ isComposing: true }, { repeat: true }, { metaKey: true }, { defaultPrevented: true },
      { target: { isContentEditable: true } }, { target: { closest: () => true } }]) {
      expect(matchesFullscreenKey({ ...key, ...patch } as KeyboardEvent, 'Alt+Shift+F')).toBe(false);
    }
  });

  it('blocks remote desktop window changes from Companion Web', () => {
    expect(BLOCKED_COMPANION_ACTIONS.has('story_app_toggle_fullscreen')).toBe(true);
  });

  it('clears session on spawn error so subsequent toggles are not wedged', async () => {
    let calls = 0;
    const spawnImpl = (() => {
      calls += 1;
      const child = makeFakeChild();
      queueMicrotask(() => {
        if (calls === 1) child.emit('error', new Error('ENOENT'));
        else child.stdout.write('READY\n');
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;

    await expect(
      toggleFullscreen(process.cwd(), { platform: 'win32', scriptPath: 'fake.ps1', spawnImpl, timeoutMs: 200 }),
    ).rejects.toThrow('ENOENT');

    await expect(
      toggleFullscreen(process.cwd(), { platform: 'win32', scriptPath: 'fake.ps1', spawnImpl, timeoutMs: 200 }),
    ).resolves.toBe(true);
    expect(calls).toBe(2);
  });

  it('ignores non-protocol stdout noise without disarming timeout and recovers cleanly after timeout', async () => {
    let calls = 0;
    const spawnImpl = (() => {
      calls += 1;
      const child = makeFakeChild();
      queueMicrotask(() => {
        if (calls === 1) {
          child.stdout.write('WARNING: benign PowerShell noise\n');
        } else {
          child.stdout.write('WARNING: noise before ready\nREADY\n');
        }
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;

    await expect(
      toggleFullscreen(process.cwd(), { platform: 'win32', scriptPath: 'fake.ps1', spawnImpl, timeoutMs: 40 }),
    ).rejects.toThrow('全屏请求超时');

    await expect(
      toggleFullscreen(process.cwd(), { platform: 'win32', scriptPath: 'fake.ps1', spawnImpl, timeoutMs: 200 }),
    ).resolves.toBe(true);
    expect(calls).toBe(2);
  });
});
