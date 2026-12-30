import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const coreVersion = 1;
// Protocol-compatible desktop releases still need the newer UI and initial assets.
export const coreGeneration = 13;
export const defaultPort = 19766;
export const defaultLibrary = 'Library';

export function podEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const parent = env.LOCALAPPDATA || env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const home = path.resolve(env.POD_HOME?.trim() || path.join(parent, 'PoemOfDestiny'));
  const port = Number(env.POD_PORT || defaultPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65534 || [18765, 18766, 18767].includes(port)) {
    throw new Error('独立版需要两个连续端口，请避开旧版的 18766 和 18767。');
  }
  const identity = process.platform === 'win32' ? home.toLowerCase() : home;
  const id = createHash('sha256').update(identity).digest('hex').slice(0, 24);
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\poem-of-destiny-' + id
    : path.join(os.tmpdir(), 'pod-' + id + '.sock');
  const tokenPath = path.join(home, 'runtime', 'host.json');
  const selection = path.join(home, 'active-library.json');
  let relative = defaultLibrary;
  if (fs.existsSync(selection)) {
    const value = JSON.parse(fs.readFileSync(selection, 'utf8')).library;
    if (typeof value !== 'string' || !/^(Library|Libraries\/copy-[a-f0-9-]{36})$/.test(value)) {
      throw new Error('当前资料库位置无效。请检查独立版的资料库选择。');
    }
    if (value !== defaultLibrary && !fs.existsSync(path.join(home, value, 'pod-library.json'))) {
      throw new Error('无法打开选中的资料库。请检查独立版数据目录。');
    }
    relative = value;
  }
  return { home, port, origin: 'http://127.0.0.1:' + port, pipe, tokenPath, selection,
    library: path.join(home, relative), relative };
}

export type PodEnvironment = ReturnType<typeof podEnvironment>;

// Never inherit the data pointer, provider, exports or HTML from a legacy plugin.
export function configureStandalone() {
  const pod = podEnvironment();
  process.env.TAVERN_DATA_DIR = pod.library;
  process.env.TAVERN_READER_PORT = String(pod.port);
  process.env.TAVERN_ART_ROOT = pod.home;
  process.env.TAVERN_EXPORT_DIR = path.join(pod.home, 'Exports');
  delete process.env.TAVERN_APP_HTML;
  delete process.env.PLUGIN_DATA;
  return pod;
}
