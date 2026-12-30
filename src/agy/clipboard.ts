import { spawn } from 'node:child_process';

export interface ClipboardCommand {
  command: string;
  args: string[];
}

const ASCII_ONLY_RE = /^[\x00-\x7F]*$/;
const PS_SET_CLIPBOARD_SCRIPT =
  '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())';

export function getClipboardCommands(
  text: string,
  platform: NodeJS.Platform = process.platform,
): ClipboardCommand[] {
  if (platform === 'win32') {
    const psCmd: ClipboardCommand = {
      command: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Command', PS_SET_CLIPBOARD_SCRIPT],
    };
    // clip.exe is near-instant for ASCII (pairing codes, URLs, CLI commands),
    // while non-ASCII text goes directly to PowerShell UTF-8 Set-Clipboard to avoid ANSI codepage mojibake.
    return ASCII_ONLY_RE.test(text)
      ? [{ command: 'clip.exe', args: [] }, psCmd]
      : [psCmd];
  }
  if (platform === 'darwin') {
    return [{ command: 'pbcopy', args: [] }];
  }
  return [
    { command: 'wl-copy', args: [] },
    { command: 'xclip', args: ['-selection', 'clipboard'] },
    { command: 'xsel', args: ['--clipboard', '--input'] },
  ];
}

function runClipboardCommand(cmd: ClipboardCommand, text: string, timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };

    let child;
    try {
      child = spawn(cmd.command, cmd.args, {
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
      });
    } catch {
      resolve(false);
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore kill errors
      }
      finish(false);
    }, timeoutMs);

    child.once('error', () => finish(false));
    child.once('close', (code) => finish(code === 0));

    if (child.stdin) {
      child.stdin.once('error', () => finish(false));
      child.stdin.end(text, 'utf8');
    } else {
      finish(false);
    }
  });
}

/**
 * Write text to the host OS clipboard via stdin (never interpolates text into shell args).
 * Used as a fallback when the sandboxed side-pane iframe blocks browser clipboard APIs.
 */
export async function writeSystemClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const candidates = getClipboardCommands(text, platform);
  for (const cmd of candidates) {
    if (await runClipboardCommand(cmd, text)) {
      return true;
    }
  }
  return false;
}
