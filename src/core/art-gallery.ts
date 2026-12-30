import type { Illustration, Painter } from './floor-art.js';
import type { ChatArtStatus } from './art-wardrobe.js';

// A gallery item identifies an existing image, never a file path or a prompt.
export interface GalleryKey { group: string; id: string }
export interface GalleryEntry extends GalleryKey, Pick<Illustration, 'title' | 'width' | 'height' | 'painter' | 'model' | 'seed' | 'created'> {
  bytes: number;
  portrait?: string;
  floor?: number;
  missing?: boolean;
}
export interface ImageLibrary {
  items: GalleryEntry[]; // newest first
  revision: string;
  asOf: number;
  unreadable: number;
}

export type CleanRule = 'before24h' | 'keep10';
export type DeleteChoice = { rule: 'selected'; ids: string[] } | { rule: CleanRule };
export interface PortraitRoster { people: ChatArtStatus[]; painter: Painter }

// Both sides use the time at which the library was read. An image crossing
// the boundary while the user reads the confirmation must not join the batch.
export function deletionTargets(library: ImageLibrary, choice: DeleteChoice) {
  if (choice.rule === 'selected') {
    const selected = new Set(choice.ids);
    return library.items.filter(img => selected.has(img.id));
  }
  if (choice.rule === 'keep10') return library.items.slice(10);
  const cutoff = library.asOf - 24 * 60 * 60 * 1000;
  return library.items.filter(img => Date.parse(img.created) < cutoff);
}

export function imageBytes(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GB';
}
