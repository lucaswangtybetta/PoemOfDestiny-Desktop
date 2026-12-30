import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { deletionTargets, type DeleteChoice, type GalleryEntry, type GalleryKey, type ImageLibrary } from '../../core/art-gallery.js';
import type { ArtAsset, ArtRecord, ArtScope, Illustration } from '../../core/floor-art.js';
import { digest } from './planner.js';
import { writeJson } from './settings.js';

type StoredImage = Illustration & { ext: 'jpg' | 'webp' | 'png'; portrait?: string; floor?: number };
export type Stored = Omit<ArtRecord, 'images'> & { version: number; images: StoredImage[] };
const groupName = /^[a-f0-9]{64}$/;
const imageId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const changed = '图库已更新，请刷新后重新确认。';

function inspect(file: string, directory = false) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())))
    throw new Error('图库目录或图片文件无效。');
  return stat;
}

export function artFolder(root: string, scope: ArtScope, group?: string) {
  const base = path.join(root, 'floor-images');
  const dir = path.join(base, digest(JSON.stringify([scope.cardId, scope.chatSlot])));
  inspect(base, true);
  inspect(dir, true);
  if (group === undefined) return dir;
  if (!groupName.test(group)) throw new Error('无效的图片分组。');
  const folder = path.join(dir, group);
  inspect(folder, true);
  return folder;
}

export function readArt(folder: string): Stored {
  const file = path.join(folder, 'index.json');
  if (!inspect(file)) return { version: 0, plans: [], images: [], direction: '' };
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(record.images) || !Array.isArray(record.plans) || !Number.isSafeInteger(record.version)) throw Error();
    for (const image of record.images) {
      if (image.painter === 'moss' || image.painter === 'krea') image.painter = 'comfyui';
    }
    return record;
  } catch { throw new Error('本楼插图记录无法读取，请检查保存文件。'); }
}

export function saveArt(folder: string, state: Stored) {
  state.version = Math.max(state.version + 1, Date.now());
  writeJson(path.join(folder, 'index.json'), state);
}

function paths(folder: string, image: StoredImage) {
  if (!imageId.test(image.id) || !['jpg', 'png', 'webp'].includes(image.ext)) throw new Error('图片记录无效。');
  const base = path.join(folder, image.id);
  return [base + '.' + image.ext, base + '.thumb.jpg'];
}
export function readArtAsset(folder: string, id: string, thumb: boolean): ArtAsset {
  const image = readArt(folder).images.find(i => i.id === id);
  if (!image) throw new Error('找不到该图片，请刷新图库。');
  const [full, small] = paths(folder, image);
  const preview = thumb && !!inspect(small);
  const file = preview ? small : full;
  if (!inspect(file)) throw new Error('图片文件不存在，请检查本机存储。');
  const mime = preview || image.ext === 'jpg' ? 'jpeg' : image.ext;
  return { url: 'data:image/' + mime + ';base64,' + fs.readFileSync(file).toString('base64'),
    name: 'tavern-' + image.painter + '-' + id.slice(0, 8) + '.' + image.ext };
}

export class ArtLibrary {
  constructor(private readonly root: string) {}

  asset(scope: ArtScope, key: GalleryKey, thumb: boolean) {
    return readArtAsset(artFolder(this.root, scope, key.group), key.id, thumb);
  }

  // Include previous renders and rolls even after their turn leaves the current
  // transcript. Only inspect the current save's own indexed originals and thumbs.
  list(scope: ArtScope): ImageLibrary {
    const dir = artFolder(this.root, scope);
    const items: GalleryEntry[] = [];
    const seen = new Set<string>();
    let unreadable = 0;
    for (const group of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (!groupName.test(group)) continue;
      try {
        const folder = artFolder(this.root, scope, group);
        const images = readArt(folder).images.map(img => {
          if (seen.has(img.id) || !Number.isFinite(Date.parse(img.created))) throw new Error();
          seen.add(img.id);
          const [full, thumb] = paths(folder, img);
          const original = inspect(full);
          const { id, title, width, height, painter, created, seed, model, portrait, floor } = img;
          return { group, id, title, width, height, painter, created, seed, model, portrait, floor,
            bytes: (original?.size ?? 0) + (inspect(thumb)?.size ?? 0), missing: !original };
        });
        items.push(...images);
      } catch { unreadable++; }
    }
    items.sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || b.id.localeCompare(a.id));
    const revision = digest(JSON.stringify([scope.cardId, scope.chatSlot, unreadable, items]));
    return { items, revision, asOf: Date.now(), unreadable };
  }

  remove(scope: ArtScope, choice: DeleteChoice, revision: string, asOf: number) {
    const library = this.list(scope);
    if (revision !== library.revision || asOf > library.asOf || library.asOf - asOf > 15 * 60_000)
      throw new Error(changed);
    if (library.unreadable && choice.rule !== 'selected') throw new Error('部分记录无法读取，已暂停一键清理。');
    const selected = deletionTargets({ ...library, asOf }, choice);
    if (!selected.length || (choice.rule === 'selected' && selected.length !== choice.ids.length)) throw new Error(changed);
    const groups = new Map<string, Set<string>>();
    for (const { group, id } of selected) {
      if (!groups.has(group)) groups.set(group, new Set());
      groups.get(group)!.add(id);
    }
    const edits = [...groups].map(([group, ids]) => {
      const folder = artFolder(this.root, scope, group);
      const before = readArt(folder);
      const matches = before.images.filter(i => ids.has(i.id));
      if (matches.length !== ids.size) throw new Error(changed);
      const files = matches.flatMap(img => paths(folder, img)).filter(file => inspect(file));
      const after = { ...before, images: before.images.filter(i => !ids.has(i.id)) };
      return { folder, before, after, files };
    });

    // Stage within each directory. If a file is locked or any index write fails,
    // restore all names and indexes before releasing any image bytes.
    const moved: Array<[string, string]> = [];
    const written: typeof edits = [];
    try {
      for (const edit of edits) {
        if (readArt(edit.folder).version !== edit.before.version) throw new Error(changed);
        for (const file of edit.files) {
          const temporary = file + '.' + randomUUID() + '.pending';
          fs.renameSync(file, temporary);
          moved.push([file, temporary]);
        }
        saveArt(edit.folder, edit.after);
        written.push(edit);
      }
    } catch (error) {
      for (const [file, temporary] of moved.reverse()) fs.renameSync(temporary, file);
      for (const { folder, before } of written.reverse()) writeJson(path.join(folder, 'index.json'), before);
      throw error;
    }
    for (const [, file] of moved) fs.unlinkSync(file);
    return this.list(scope);
  }
}
