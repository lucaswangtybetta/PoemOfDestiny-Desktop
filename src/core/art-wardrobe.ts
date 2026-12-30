import type { HeroProfile } from './hero-appearance.js';

export const cardLabels = {
  zhName: '中文名称', enName: '英文名称', traits: '角色特征', faceFront: '五官外貌', faceBack: '五官外貌背面',
  upperSfw: '上半身SFW', upperSfwBack: '上半身SFW背面', lowerSfw: '下半身SFW', lowerSfwBack: '下半身SFW背面',
  upperNsfw: '上半身NSFW', upperNsfwBack: '上半身NSFW背面', lowerNsfw: '下半身NSFW', lowerNsfwBack: '下半身NSFW背面',
  ownerName: '归属人', upper: '上半身', upperBack: '上半身背面', lower: '下半身', lowerBack: '下半身背面',
} as const;
export type WardrobeField = keyof typeof cardLabels;
export const wardrobeFields = {
  character: ['zhName', 'enName', 'traits', 'faceFront', 'faceBack', 'upperSfw', 'upperSfwBack', 'lowerSfw', 'lowerSfwBack',
    'upperNsfw', 'upperNsfwBack', 'lowerNsfw', 'lowerNsfwBack'],
  outfit: ['ownerName', 'zhName', 'enName', 'upper', 'upperBack', 'lower', 'lowerBack'],
} as const;
export type WardrobeKind = keyof typeof wardrobeFields;
export type Design = { kind: WardrobeKind; fields: Partial<Record<WardrobeField, string>> };
export interface ArtCard extends Design {
  id: string;
  enabled: boolean;
  global: boolean;
  fromFloor?: number;
  fromLibrary?: boolean;
  heroSource?: string;
}

// The host library and the illustration store can spell the same name with
// full-width characters or different middle dots. Never match substrings.
export const artName = (value?: string) => value?.normalize('NFKC').trim()
  .replace(/\s*[·•・‧]\s*/g, '·').replace(/\s+/g, ' ').toLowerCase() ?? '';

export interface ChatArtStatus {
  name: string;
  revision: string;
  player?: boolean;
  base?: HeroProfile;
  conflict?: boolean;
  portrait?: {
    state?: 'queued' | 'painting';
    result?: { id: string; group: string };
    error?: string;
  };
  archive?: 'local' | 'shared' | 'disabled';
  busy?: boolean;
  error?: string;
  updated?: boolean;
}
export interface Wardrobe { cards: ArtCard[]; revision: string; building?: boolean }
export const titleFor = ({ fields }: Design) => fields.zhName || fields.enName || '';
export const fieldLabel = (key: WardrobeField) => cardLabels[key];
export type ArchiveEdit = { id?: string; enabled: boolean; global: boolean } & Design;
