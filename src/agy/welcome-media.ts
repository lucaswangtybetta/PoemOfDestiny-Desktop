// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { assetFile } from './welcome-assets.js';
import { welcomeMedia, type WelcomeMediaPath } from '../core/welcome-media.js';

// The new MCP panel has an opaque origin. Keep the browser endpoints
// same-origin and serve only these two local assets, on demand.
export async function readWelcomePart(file:'video'|'lyrics', index:number) {
  const chunkSize=480*1024;
  const input=await fs.promises.open(assetFile(file==='video'),'r');
  try {
    const {size}=await input.stat();
    const offset=index*chunkSize;
    if (offset>=size || offset<0 || !Number.isSafeInteger(offset)) throw Error('MV 片段越界。');
    const bytes=Buffer.alloc(Math.min(size-offset,chunkSize));
    const {bytesRead}=await input.read(bytes,0,bytes.length,offset);
    if(bytesRead!==bytes.length)throw Error('MV 读取中断，请重新加载。');
    return {index,total:Math.ceil(size/chunkSize),data:bytes.toString('base64')};
  } finally {await input.close();}
}

function selectBytes(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!match || (!match[1] && !match[2])) return;
  const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (first <= last) return { start: first, end: last };
}

export async function serveWelcomeMedia(
  req: IncomingMessage, res: ServerResponse, route: WelcomeMediaPath,
) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const movie = route === welcomeMedia.video;
  const file = assetFile(movie);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) {
    res.writeHead(404).end();
    return;
  }

  const { size } = stat;
  const range = req.method === 'GET' ? req.headers.range : undefined;
  const bytes = range ? selectBytes(range, size) : { start: 0, end: size - 1 };
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!bytes || !size) {
    res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    return;
  }
  if (range) res.setHeader('Content-Range', `bytes ${bytes.start}-${bytes.end}/${size}`);
  res.writeHead(range ? 206 : 200, {
    'Content-Type': movie ? 'video/mp4' : 'text/vtt; charset=utf-8',
    'Content-Length': bytes.end - bytes.start + 1,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  // A seek or a closed player cancels the old request and its file stream.
  await pipeline(fs.createReadStream(file, bytes), res);
}
