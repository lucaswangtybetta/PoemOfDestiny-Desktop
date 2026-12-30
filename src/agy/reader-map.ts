import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import type { ServerResponse } from 'node:http';
import { ATLAS_IMAGES, type AtlasImage } from '../core/reader-map.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = path.join(root, fs.existsSync(path.join(root, 'builtin/maps')) ? 'builtin/maps' : 'packaging/private/maps');
const maxSize = 32 * 1024 * 1024;
const partSize = 480 * 1024;
function local(map: AtlasImage) {
  const file = path.join(dir, path.basename(map[1]));
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  if (stat?.isFile() && stat.size > 0 && stat.size <= maxSize) return {file, size:stat.size};
}

// The resource is larger than a single panel message. Read only this chunk
// from the installation that serves the panel, without loading the entire file.
export async function readMapPart(mapId: number, index: number) {
  const map = Number.isInteger(mapId) && ATLAS_IMAGES[mapId];
  const asset = map && local(map);
  if (!asset) throw Error('未找到内置地图，请检查安装包。');
  const offset = index * partSize;
  if (!Number.isSafeInteger(index) || offset < 0 || offset >= asset.size) throw Error('地图分段超出范围。');
  const handle = await fs.promises.open(asset.file, 'r');
  try {
    const bytes = Buffer.alloc(Math.min(partSize, asset.size - offset));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
    if (bytesRead !== bytes.length) throw Error('地图读取中断。');
    return {index, total:Math.ceil(asset.size / partSize), data:bytes.toString('base64')};
  } finally { await handle.close(); }
}

export async function serveMap(res: ServerResponse, map: AtlasImage) {
  const [, url, mime] = map;
  const headers = { 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
  const asset = local(map);
  if (asset) {
    res.writeHead(200, { ...headers, 'Content-Length': asset.size });
    await pipeline(fs.createReadStream(asset.file),res);
    return;
  }
  // Source checkouts without the private images retain the existing public
  // allowlist. Never forward cookies, redirects or upstream response headers.
  const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(25000)});
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim() !== mime || !response.body)
    throw Error('地图资源暂时不可用。');
  const chunks:Uint8Array[]=[];
  let size=0;
  for await (const chunk of response.body) {
    size+=chunk.length;
    if (size > maxSize) throw Error('地图文件过大。');
    chunks.push(chunk);
  }
  res.writeHead(200, headers);
  res.end(Buffer.concat(chunks));
}
