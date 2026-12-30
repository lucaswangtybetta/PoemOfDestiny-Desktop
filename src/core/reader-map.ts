// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
// Fixed, versioned pictures supplied by the two map viewers. Only the index
// travels through the panel. The caller can never supply a file name or URL.
export const READER_MAPS = [
  ['/reader/map.webp', 'https://i.ibb.co/yBRhwCmp/Map-2774-P.webp', 'image/webp'],
  ['/reader/map-low.avif', 'https://i.ibb.co/gF7WXfmp/Map-2774-P.avif', 'image/avif'],
  ['/reader/map-large.avif', 'https://i.ibb.co/wF37W2MR/Map-8322-P.avif', 'image/avif'],
  ['/reader/map-medium.webp', 'https://i.ibb.co/JFQj2r27/Map-4161-P.webp', 'image/webp'],
  ['/reader/map-large.webp', 'https://i.ibb.co/60XvQWsW/Map-8322-P.webp', 'image/webp'],
  ['/reader/map-medium.avif', 'https://i.ibb.co/xK5pckf7/Map-4161-P.avif', 'image/avif'],
] as const;

export const ATLAS_IMAGES = [...READER_MAPS,
  ['/reader/atlas-avatar.png','https://cdn.poem-of-destiny.com/assets/1.2.2/frontend/images/avatar.png','image/png'],
] as const;

export type AtlasImage = typeof ATLAS_IMAGES[number];
