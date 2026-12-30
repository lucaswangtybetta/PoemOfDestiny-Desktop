import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artFolder, ArtLibrary, readArt, saveArt } from '../src/agy/illustration/gallery.js';
import { FloorArtStore } from '../src/agy/illustration/store.js';
import { digest } from '../src/agy/illustration/planner.js';
import { deletionTargets } from '../src/core/art-gallery.js';
import { centerSquare, corners, dragSquare } from '../src/ui/illustration/crop-square.js';

const tmp = fs.realpathSync(os.tmpdir());
const scope = { cardId: 'test', chatSlot: 'default' };
const other = { ...scope, chatSlot: 'other' };
const now = Date.UTC(2026, 4, 8, 18);
const day = 86400000;
let root: string;
let gallery: ArtLibrary;

function add(age: number, ref = 't:1', where = scope) {
  const folder = artFolder(root, where, digest(ref));
  fs.mkdirSync(folder, { recursive: true });
  const record = readArt(folder);
  const id = randomUUID();
  const img = path.join(folder, id + '.png');
  const thumb = path.join(folder, id + '.thumb.jpg');
  fs.writeFileSync(img, 'image');
  fs.writeFileSync(thumb, 'thumb');
  record.plans = [{ id: 'p', title: 'test', tags: 'private' }];
  record.images.unshift({ id, planId: 'p', title: 'test', tags: 'private', prompt: 'private', negative: 'private',
    width: 40, height: 20, model: 'test', seed: '1', painter: 'comfyui', ext: 'png', created: new Date(now - age).toISOString() });
  saveArt(folder, record);
  return { id, img, thumb, folder };
}

describe('illustration library in one save', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(tmp, 'tavern-gallery-'));
    gallery = new ArtLibrary(root);
    vi.spyOn(Date, 'now').mockReturnValue(now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (path.dirname(fs.realpathSync(root)) === tmp) fs.rmSync(root, { recursive: true, force: true });
  });

  it.each(['moss', 'krea'])('can read old %s pictures without changing the gallery on disk', painter => {
    const { folder, id } = add(1);
    const file = path.join(folder, 'index.json');
    const old = fs.readFileSync(file, 'utf8').replace('"comfyui"', JSON.stringify(painter));
    fs.writeFileSync(file, old);
    expect(gallery.list(scope).items[0]).toMatchObject({ id, painter: 'comfyui' });
    expect(fs.readFileSync(file, 'utf8')).toBe(old);
  });

  it('only deletes originals and thumbnails strictly older than 24 hours at preview time', () => {
    const a = add(day + 1);
    const b = add(day);
    const c = add(day - 1, 'g:0');
    const d = add(day + 90, 'g:0', other);
    const lib = gallery.list(scope);
    expect(lib.items.map(i => i.id)).toEqual([c.id, b.id, a.id]);
    expect(lib.items[0].bytes).toBe(10);
    expect(JSON.stringify(lib)).not.toMatch(/private/);
    expect(deletionTargets(lib, { rule: 'before24h' })).toHaveLength(1);
    vi.mocked(Date.now).mockReturnValue(now + 5000);
    const result = gallery.remove(scope, { rule: 'before24h' }, lib.revision, lib.asOf);
    expect(result.items.map(i => i.id)).toEqual([c.id, b.id]);
    expect(fs.existsSync(a.img) || fs.existsSync(a.thumb)).toBe(false);
    expect([b, c, d].every(row => fs.existsSync(row.img) && fs.existsSync(row.thumb))).toBe(true);
    expect(gallery.list(other).items.map(i => i.id)).toEqual([d.id]);
    expect(readArt(a.folder).plans).toHaveLength(1);
  });

  it('keeps exactly the newest ten across groups, even when more than ten are recent', () => {
    const rows = Array.from({ length: 14 }, (_, i) => add(i * 1000, 't:' + (i % 3)));
    const lib = gallery.list(scope);
    expect(deletionTargets(lib, { rule: 'before24h' })).toHaveLength(0);
    const result = gallery.remove(scope, { rule: 'keep10' }, lib.revision, lib.asOf);
    expect(result.items.map(i => i.id)).toEqual(rows.slice(0, 10).map(i => i.id));
    expect(rows.slice(10).every(row => !fs.existsSync(row.img) && !fs.existsSync(row.thumb))).toBe(true);
    expect(deletionTargets(result, { rule: 'keep10' })).toHaveLength(0);
    expect(deletionTargets(gallery.list(other), { rule: 'keep10' })).toHaveLength(0);
  });

  it('deletes only selected records, preserving the slot and its prior render', () => {
    const a = add(20);
    const b = add(10);
    const c = add(1, 't:2');
    const lib = gallery.list(scope);
    const store = new FloorArtStore(root);
    const slot = () => store.list(scope, ['t:1'])['t:1'].slots?.[0];
    expect(slot()?.latest).toBe(b.id);
    const result = gallery.remove(scope, { rule: 'selected', ids: [b.id, c.id] }, lib.revision, lib.asOf);
    expect(slot()?.latest).toBe(a.id);
    expect(result.items.map(i => i.id)).toEqual([a.id]);
    expect(gallery.asset(scope, result.items[0], false).url).toBe('data:image/png;base64,aW1hZ2U=');
    expect(() => gallery.asset(other, result.items[0], true)).toThrow();
    expect(() => gallery.asset(scope, { id: a.id, group: '../' }, false)).toThrow();
    expect(fs.readdirSync(c.folder)).toEqual(['index.json']);
  });

  it('rejects an expired preview, unexpected IDs and new renders after confirmation', () => {
    const a = add(day + 1);
    const lib = gallery.list(scope);
    expect(() => gallery.remove(scope, { rule: 'selected', ids: [a.id, randomUUID()] }, lib.revision, lib.asOf)).toThrow();
    expect(() => gallery.remove(scope, { rule: 'before24h' }, lib.revision, now - 910000)).toThrow();
    add(5);
    expect(() => gallery.remove(scope, { rule: 'before24h' }, lib.revision, lib.asOf)).toThrow(/重新确认/);
    expect(fs.existsSync(a.img)).toBe(true);
  });

  it('rolls back all records and files when a later image is locked', () => {
    const a = add(day + 1);
    const b = add(day + 2, 'g:0');
    const lib = gallery.list(scope);
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (from === b.thumb) throw new Error('locked');
      rename(from, to);
    });
    expect(() => gallery.remove(scope, { rule: 'before24h' }, lib.revision, lib.asOf)).toThrow('locked');
    spy.mockRestore();
    expect(gallery.list(scope)).toEqual(lib);
    for (const row of [a, b]) expect(fs.readdirSync(row.folder)).toHaveLength(3);
  });

  it('does not try to bulk clean if one index is corrupt', () => {
    const a = add(day + 1);
    const b = add(day + 2, 'g:0');
    fs.writeFileSync(path.join(b.folder, 'index.json'), 'bad');
    const lib = gallery.list(scope);
    expect(lib.unreadable).toBe(1);
    expect(() => gallery.remove(scope, { rule: 'before24h' }, lib.revision, lib.asOf)).toThrow(/暂停/);
    expect(fs.existsSync(a.img)).toBe(true);
    expect(fs.existsSync(b.img)).toBe(true);
  });
});

describe('avatar selection in source pixels', () => {
  it('supports moving, drawing backwards, resizing at each corner and constraining the selection', () => {
    const size = { w: 200, h: 100 };
    const box = centerSquare(size, 60);
    expect(box).toEqual({ side: 60, x: 70, y: 20 });
    const p = { x: 110, y: 60 };
    const q = { x: 80, y: 32 };
    expect(dragSquare(size, box, 'draw', p, q)).toEqual({ side: 30, x: 80, y: 30 });
    expect(dragSquare(size, box, 'move', p, { x: 250, y: -5 })).toEqual({ side: 60, x: 140, y: 0 });
    for (const corner of corners) {
      const x = corner.endsWith('w') ? -10 : 10;
      const y = corner.startsWith('n') ? -10 : 10;
      expect(dragSquare(size, box, corner, p, { x: p.x + x, y: p.y + y }))
        .toEqual({ side: 70, x: x < 0 ? 60 : 70, y: y < 0 ? 10 : 20 });
    }
    expect(centerSquare({ w: 8, h: 20 }, 1)).toEqual({ x: 0, y: 6, side: 8 });
  });
});
