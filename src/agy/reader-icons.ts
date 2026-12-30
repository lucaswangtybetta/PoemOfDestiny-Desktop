import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, path.basename(here) === 'chunks' ? '../../..' : '../..');
const assets = path.join(root, fs.existsSync(path.join(root, 'plugin/assets/pod')) ? 'plugin/assets/pod' : 'assets/pod');
const icons = new Map([
  ['/icon.svg', 'pod.svg'], ['/favicon.ico', 'pod.ico'], ['/pod/sigil.svg', 'pod.svg'],
  ['/apple-touch-icon.png', 'pod-180.png'], ['/apple-touch-icon-precomposed.png', 'pod-180.png'],
  ...[32, 180, 192, 512].map(n => ['/pod/sigil-' + n + '.png', 'pod-' + n + '.png'] as const),
]);
export const readerManifestIcons = [
  { src: '/pod/sigil-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/pod/sigil-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
  { src: '/pod/sigil.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
];

export function readerIconTags(origin: string) {
  return [
    '<link rel="icon" type="image/png" sizes="32x32" href="/pod/sigil-32.png">',
    '<link rel="icon" type="image/svg+xml" sizes="any" href="/pod/sigil.svg">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/pod/sigil-180.png">',
    '<meta name="application-name" content="命定之诗">',
    '<meta property="og:title" content="命定之诗与黄昏之歌 · POEM OF DESTINY">',
    '<meta property="og:image" content="' + origin + '/pod/sigil-512.png">',
    '<meta property="og:image:width" content="512">',
    '<meta property="og:image:height" content="512">',
  ].join('\n');
}

// Public even before pairing, without exposing library files or other assets.
export function serveReaderIcon(pathname: string, res: ServerResponse, head: boolean) {
  const file = icons.get(pathname);
  if (!file) return false;
  const name = path.join(assets, file);
  const info = fs.statSync(name, { throwIfNoEntry: false });
  if (!info?.isFile()) { res.writeHead(404).end(); return true; }
  res.writeHead(200, {
    'Content-Type': file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.ico') ? 'image/x-icon' : 'image/png',
    'Content-Length': info.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(head ? undefined : fs.readFileSync(name));
  return true;
}
