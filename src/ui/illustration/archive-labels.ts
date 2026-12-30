import type { ChatArtStatus } from '../../core/art-wardrobe';

// These actions create illustration references. The character manager also
// has its own, independent role profile editor next to these controls.
export function artArchiveAction(archive?: ChatArtStatus['archive'], busy = false) {
  return busy ? '生图建档中…' : archive ? '重新生图建档' : '生图建档';
}

export function artArchiveState(archive?: ChatArtStatus['archive']) {
  return archive ? '生图 · 已建档' : '生图 · 未建档';
}
