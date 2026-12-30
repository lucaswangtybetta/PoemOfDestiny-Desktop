// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { CompanionWebManager } from '../src/agy/companion-web.js';
import { createReaderOptions } from '../src/agy/codex-reader.js';
import { TavernStorage } from '../src/core/storage.js';
import { welcomeMedia } from '../src/core/welcome-media.js';
import { useMediaFixture } from './fixtures/welcome-files.js';

useMediaFixture();

it('streams only the welcome movie and its bilingual captions to a signed-in reader', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-movie-'));
  const reader = createReaderOptions(dir, () => ({ resourceDomains: [], connectDomains: [], frameDomains: [] }));
  reader.port = 0;
  const manager = new CompanionWebManager({
    reader, storage: new TavernStorage(dir), getRuntimeVersion: () => 'test',
    loadAppHtml: () => '<html><head></head></html>', loadIconSvg: () => '<svg/>',
    getStoryRevision: () => 'test', dispatchAppAction: async () => { throw Error('unexpected game action'); },
  });
  try {
    const status = await manager.syncFromConfig({ enabled: true, bindMode: 'loopback', port: 0, publicTunnel: false });
    reader.port = status.port;
    reader.origin = status.localUrl;
    const video = reader.origin + welcomeMedia.video;
    const lyrics = reader.origin + welcomeMedia.lyrics;
    expect((await fetch(video, { method: 'HEAD' })).status).toBe(401);
    expect((await fetch(lyrics)).status).toBe(401);
    const root = await fetch(reader.origin);
    const cookie = root.headers.get('set-cookie')!.split(';')[0];
    await root.text();
    const head = await fetch(video, { method: 'HEAD', headers: { cookie } });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('video/mp4');
    expect(head.headers.get('accept-ranges')).toBe('bytes');
    const size = Number(head.headers.get('content-length'));
    expect(size).toBeGreaterThan(32);
    const read = (range: string) => fetch(video, { headers: { cookie, range } });
    const start = await read('bytes=0-15');
    expect(start.status).toBe(206);
    expect(start.headers.get('content-range')).toBe(`bytes 0-15/${size}`);
    expect(Buffer.from(await start.arrayBuffer()).subarray(4, 8).toString()).toBe('ftyp');
    const tail = await read('bytes=-8');
    expect(tail.headers.get('content-length')).toBe('8');
    const seek = await read(`bytes=${size - 8}-`);
    expect(await seek.arrayBuffer()).toEqual(await tail.arrayBuffer());
    const pastEnd = await read(`bytes=${size}-`);
    expect(pastEnd.status).toBe(416);
    expect(pastEnd.headers.get('content-range')).toBe('bytes */' + size);
    expect((await read('bytes=99-10')).status).toBe(416);
    expect((await fetch(video + '.old', { headers: { cookie } })).status).toBe(404);

    const vtt = await fetch(lyrics, { headers: { cookie } });
    expect(vtt.headers.get('content-type')).toContain('text/vtt');
    const [header, ...cues] = (await vtt.text()).trim().replace(/\r/g, '').split(/\n\n+/);
    expect(header).toBe('WEBVTT');
    expect(cues).toHaveLength(44);
    expect(cues.every(cue => /^\d+\n.+ --> .+\n<c\.zh>.+<\/c>\n<c\.ja>.+<\/c>$/u.test(cue))).toBe(true);
  } finally {
    await manager.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
