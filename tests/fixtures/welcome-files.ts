import { afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as assets from '../../src/agy/welcome-assets.js';

// Exercise authenticated byte ranges and caption parsing with synthetic bytes only.
export function useMediaFixture() {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pod-test-range-'));
    const file = (video: boolean) => path.join(dir, video ? 'probe.mp4' : 'probe.vtt');
    const bytes = Buffer.alloc(128);
    bytes.writeUInt32BE(24);
    bytes.write('ftypisom', 4);
    fs.writeFileSync(file(true), bytes);
    const cues = Array.from({length: 44}, (_, i) => {
      const at = (n: number) => '00:00:' + String(n).padStart(2, '0') + '.000';
      return (i + 1) + '\n' + at(i) + ' --> ' + at(i + 1) + '\n<c.zh>测试</c>\n<c.ja>テスト</c>';
    });
    fs.writeFileSync(file(false), 'WEBVTT\n\n' + cues.join('\n\n') + '\n');
    vi.spyOn(assets, 'assetFile').mockImplementation(file);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, {recursive: true, force: true});
  });
}
