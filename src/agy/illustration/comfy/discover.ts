import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { comfyUrl } from '../settings.js';
import { ComfyClient, mapLimited } from './client.js';

const run = promisify(execFile);

// Ask only running ComfyUI launchers for their explicit local ports. Do not
// enumerate network services or return process details to the reader.
const windowsPorts = `
Get-CimInstance -ClassName Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe' OR Name='ComfyUI.exe' OR Name='python3.exe'" |
  Where-Object { $_.CommandLine -match '(?:^|[\\s\\\\/"])main\\.py(?:[\\s"]|$)|comfyui' } |
  ForEach-Object {
    if ($_.CommandLine -match '(?:^|\\s)--port(?:\\s+|=)"?(\\d{1,5})(?:[\\s"]|$)') { $Matches[1] }
  }
`;

async function launcherPorts() {
  const options = { windowsHide: true, timeout: 3500, maxBuffer: 1024 * 1024 };
  try {
    if (process.platform === 'win32') {
      const { stdout } = await run('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', windowsPorts], options);
      return stdout.trim().split(/\s+/);
    }
    const { stdout } = await run('ps', ['-axo', 'args='], options);
    return stdout.split('\n').flatMap(line => {
      if (!/^(?:\S*\/)?(?:python[\d.]*|comfyui)\s/i.test(line) || !/(?:^|[\s/])main\.py\s|comfyui/i.test(line)) return [];
      return line.match(/(?:^|\s)--port(?:\s+|=)(\d{1,5})(?:\s|$)/)?.[1] ?? [];
    });
  } catch {
    // The user can still detect a saved address or enter a port manually.
    return [];
  }
}

export async function discoverComfy(preferred?: string, ports?: string[]) {
  const candidates = new Map<number, string>();
  function include(value?: string) {
    if (!value || !comfyUrl.safeParse(value).success) return;
    const url = new URL(value);
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    if (!candidates.has(port)) candidates.set(port, url.origin);
  }
  include(preferred);
  include(process.env.COMFYUI_URL);
  for (const port of [...(ports ?? await launcherPorts()).slice(0, 12), '8188', '8000']) {
    if (/^\d{1,5}$/.test(port) && +port > 0 && +port <= 65535) include('http://127.0.0.1:' + port);
  }
  const matches = await mapLimited([...candidates.values()], async url => {
    try {
      await new ComfyClient(url).connect(true);
      return url;
    } catch { return ''; }
  });
  return { urls: matches.filter(Boolean) };
}
