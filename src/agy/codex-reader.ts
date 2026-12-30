// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { CompanionWebManager } from './companion-web.js';
import { serveMap } from './reader-map.js';
import { ATLAS_IMAGES } from '../core/reader-map.js';
import { isWelcomeMedia } from '../core/welcome-media.js';

interface Domains { resourceDomains: string[]; connectDomains: string[]; frameDomains: string[] }

// Only the elected loopback reader gets a browser key. Never reuse a LAN pairing code or its cookie.
export function createReaderOptions(rootDir: string, domains: () => Domains) {
  const port = Number(process.env.TAVERN_READER_PORT || 19766);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid TAVERN_READER_PORT');
  const origin = 'http://127.0.0.1:' + port;
  const id = createHash('sha256').update(fs.realpathSync(rootDir)).digest('hex').slice(0, 20);
  return { port, origin, id, domains, key: randomBytes(32), cookie: 'tavern_reader_' + port };
}
export type ReaderOptions = ReturnType<typeof createReaderOptions>;

export function readerCsp(domains: Domains) {
  const sources = (list: string[]) => [...new Set(list.filter(x => /^https?:\/\/(?:\*\.)?[\w.-]+(?::\d+)?$/.test(x)))].join(' ');
  const resources = sources(domains.resourceDomains);
  return [
    "default-src 'self' data: blob: " + resources,
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: " + resources,
    "style-src 'self' 'unsafe-inline' data: blob: " + resources,
    // Additional image hosts referenced by the remote avatar gallery and themes.
    "img-src 'self' data: blob: https://img.baibai.cv https://www.transparenttextures.com https://wsrv.nl " + resources,
    // The remote player declares these paths after the initial card scan.
    // Preserve the default-src fallback list and give the file hosts no new
    // script, fetch or frame permissions.
    "media-src 'self' data: blob: https://sharkpan.xyz/f/ https://img.baibai.cv/f/ " + resources,
    "connect-src 'self' data: blob: " + sources(domains.connectDomains),
    "frame-src 'self' data: blob: " + sources(domains.frameDomains),
    "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'",
  ].join('; ');
}

export async function handleReaderRequest(req: IncomingMessage, res: ServerResponse, reader: ReaderOptions) {
  const { host, origin } = req.headers;
  const site = req.headers['sec-fetch-site'];
  if (host !== '127.0.0.1:' + reader.port || (origin && origin !== reader.origin) ||
      (req.method === 'POST' && origin !== reader.origin) ||
      (site && site !== 'same-origin' && site !== 'none' && req.headers['sec-fetch-mode'] !== 'navigate')) {
    res.writeHead(403).end();
    return true;
  }
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const pathname = new URL(req.url || '/', reader.origin).pathname;
  if (req.method === 'GET' && pathname === '/reader/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(reader.id);
    return true;
  }
  const map = ATLAS_IMAGES.find(([route]) => route === pathname);
  if (req.method === 'GET' && map) {
    await serveMap(res, map);
    return true;
  }
  if (pathname.startsWith('/api/') && !isWelcomeMedia(pathname) && !['/api/events', '/api/rpc', '/api/status'].includes(pathname)) {
    res.writeHead(404).end();
    return true;
  }
  return false;
}

export function readerRevision(root: string, story: string) {
  // Separate stdio processes (including other Codex chats) share disk, not the in-memory SSE emitter.
  return [story, ...['config.json', 'sessions/default.json', 'snapshots', 'reader-writer.local.json', 'reader-breakline.local.json'].map(name => {
    const stat = fs.statSync(path.join(root, name), { throwIfNoEntry: false });
    return stat ? stat.mtimeMs + ':' + stat.size : '';
  })].join('|');
}

export async function startReader(manager: CompanionWebManager, reader: ReaderOptions, open: boolean, exclusive = false) {
  const { origin, port, id } = reader;
  const running = !exclusive && await fetch(origin + '/reader/health', { redirect: 'error', signal: AbortSignal.timeout(1000) })
    .then(async r => r.ok && await r.text() === id).catch(() => false);
  if (!running) {
    const status = await manager.syncFromConfig({enabled: true, bindMode: 'loopback', port, publicTunnel: false});
    if (!status.running || status.port !== port) throw new Error(status.lastError || 'Local reader did not start');
  }
  if (open) {
    const [cmd, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', origin]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', origin];
    const child = spawn(cmd, args, { windowsHide: true, detached: true, stdio: 'ignore' });
    await new Promise<void>((resolve, reject) => child.once('spawn', resolve).once('error', reject));
    child.unref();
  }
  return origin + '/';
}
