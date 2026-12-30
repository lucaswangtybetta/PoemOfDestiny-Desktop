import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

let session: ChildProcessWithoutNullStreams | undefined;

export interface FullscreenRuntimeOptions {
  platform?: NodeJS.Platform;
  timeoutMs?: number;
  spawnImpl?: typeof spawn;
  scriptPath?: string;
}

export function resetFullscreenSessionForTest(): void {
  session = undefined;
}

// Only a fixed, bundled helper runs. No paths or arguments come from the UI.
export async function toggleFullscreen(serverDir: string, options: FullscreenRuntimeOptions = {}): Promise<boolean> {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') throw new Error('仅支持 Windows 桌面端');
  if (session) {
    const active = session;
    active.stdin.end();
    return false;
  }
  const relative = 'sidecars/tavern-fullscreen.ps1';
  const script = options.scriptPath ?? ['../..', '../../plugin', '../../..']
    .map(base => path.resolve(serverDir, base, relative))
    .find(file => fs.existsSync(file));
  if (!script) throw new Error('缺少全屏组件，请重新安装插件');
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const exe = path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const spawnFn = options.spawnImpl ?? spawn;
  const child = spawnFn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
    { windowsHide: true });
  session = child;
  child.stdin.on('error', () => {}); // Esc can close the pipe during a toggle.
  child.stderr.resume();
  const timeoutMs = options.timeoutMs ?? 15000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const lines = createInterface({ input: child.stdout });
    const cleanupSession = () => {
      if (session === child) session = undefined;
    };
    const finishResolve = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      lines.close();
      resolve(value);
    };
    const finishReject = (err: Error, endChild = true) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      lines.close();
      if (endChild) {
        try { child.stdin.end(); } catch { /* ignore */ }
      }
      cleanupSession();
      reject(err);
    };
    const timeout = setTimeout(() => {
      finishReject(new Error('全屏请求超时'), true);
    }, timeoutMs);
    lines.on('line', line => {
      const trimmed = line.trim();
      if (trimmed === 'READY') {
        finishResolve(true);
      } else if (trimmed.startsWith('ERROR ')) {
        finishReject(new Error(trimmed.slice(6)), true);
      }
    });
    child.once('error', (err) => {
      finishReject(err instanceof Error ? err : new Error(String(err)), false);
    });
    child.once('close', () => {
      cleanupSession();
      finishReject(new Error('无法进入全屏，请检查 Windows PowerShell 和面板布局'), false);
    });
  });
}
