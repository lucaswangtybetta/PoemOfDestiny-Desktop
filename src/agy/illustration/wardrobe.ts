// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { artName as normalize, cardLabels, titleFor, wardrobeFields, type ArtCard, type ArchiveEdit, type Design, type Wardrobe,
  type WardrobeKind, type WardrobeField } from '../../core/art-wardrobe.js';
import type { ArchiveNote, ArtScope } from '../../core/floor-art.js';
import { writeJson } from './settings.js';

type Row = ArtCard & { owner: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isName = (card: Design, name?: string) => !!normalize(name) &&
  [card.fields.zhName, card.fields.enName].some(field => normalize(field) === normalize(name));
const identity = (scope: ArtScope) => hash([scope.cardId, scope.chatSlot]);

function designOf(kind: WardrobeKind, source: Record<string, unknown>): Design {
  const fields: Design['fields'] = {};
  for (const key of wardrobeFields[kind]) {
    const label = cardLabels[key];
    // Older Tavern records used just 上半身 / 下半身 for SFW. Never treat
    // those legacy values as a second set of independently authored fields.
    const legacy = key.includes('Sfw') ? source[label.replace('SFW', '')] : undefined;
    const raw = source[key] ?? source[label] ?? legacy;
    const text = (Array.isArray(raw) ? raw.filter(v => typeof v === 'string').join(', ') :
      typeof raw === 'string' ? raw : '').trim().replace(/\s+/g, ' ');
    if (!text || /^(?:无|未知|留空|none|null|n\/a|-)$/i.test(text)) continue;
    if (/[<>\x00-\x1f]|\$\s*\{/.test(text) || text.length > (['ownerName', 'zhName', 'enName'].includes(key) ? 96 : 1200)) {
      throw new Error('「' + label + '」过长或含未解析标记。');
    }
    fields[key] = text;
  }
  return { kind, fields };
}

// Default designs use a 角色设计 block with named fields. Also accept structured
// responses from OpenAI-compatible models that prefer a JSON object.
export function parseDesigns(raw: string): Design[] {
  const designs: Design[] = [];
  const add = (kind: WardrobeKind, fields: unknown) => {
    if (!fields || typeof fields !== 'object' || designs.length >= 36) return;
    const card = designOf(kind, fields as Record<string, unknown>);
    if (titleFor(card)) designs.push(card);
  };
  const section = raw.match(/<角色设计\s*>([\s\S]*?)<\/角色设计\s*>/)?.[1];
  if (section != null || /<(人物|服装)>/.test(raw)) {
    for (const block of (section ?? raw).matchAll(/<(人物|服装)>([\s\S]*?)<\/\1>/g)) {
      const fields: Record<string, string> = Object.create(null);
      for (const part of block[2].split(/\r?\n/)) {
        const pair = part.trim().replace(/^[-*]\s+/, '').match(/^([^:：]+?)\s*[:：]\s*(.*)$/);
        if (pair) fields[pair[1].replace(/\*/g, '').trim().replace(/\s*(n?sfw)\s*/gi, (_, m: string) => m.toUpperCase())] = pair[2].replace(/\s*'\s*\+\s*$/, '').trim();
      }
      add(block[1] === '人物' ? 'character' : 'outfit', fields);
    }
    if (!designs.length && section?.replace(/[\s，。]/g, '') && !/^(?:无|无新增|无需建档)$/.test(section.trim())) {
      throw new Error('没有读到可用的角色名称，请重试生图建档。');
    }
    return designs;
  }
  let obj;
  try { obj = JSON.parse(raw); } catch { /* Handled below. */ }
  if (!Array.isArray(obj?.characters) && !Array.isArray(obj?.outfits)) {
    throw new Error('生图建档模型未返回角色设计，请重试。');
  }
  if (Array.isArray(obj.characters)) for (const card of obj.characters) add('character', card);
  if (Array.isArray(obj.outfits)) for (const card of obj.outfits) add('outfit', card);
  return designs;
}

export function roster(cards: ArtCard[]) {
  return cards.filter(c => c.enabled).map(c => [c.kind === 'character' ? '人物' : '服装',
    c.fields.zhName, c.fields.enName, c.fields.ownerName].filter(Boolean).join(' | ')).join('\n');
}

export class WardrobeStore {
  private file: string;
  constructor(root: string) { this.file = path.join(root, 'floor-images', 'wardrobe.json'); }

  private read(): Row[] {
    if (!fs.existsSync(this.file)) return [];
    try {
      const rows = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(rows)) return rows;
    } catch { /* Never overwrite an unreadable library. */ }
    throw new Error('本机角色档案无法读取，请检查 wardrobe.json。');
  }
  private visible(scope: ArtScope, rows: Row[]) {
    const owner = identity(scope);
    const local = rows.filter(row => row.owner === owner && !row.global && row.fromLibrary);
    // A shared design can be rebuilt for one chat without changing any other
    // save. Removing that local override reveals the shared original again.
    return rows.filter(row => row.global ? !this.match(local, row) : row.owner === owner)
      .sort((a, b) => Number(b.owner === owner) - Number(a.owner === owner));
  }
  list(scope: ArtScope, source = this.read()): Wardrobe {
    const cards = this.visible(scope, source).map(({ owner: _, ...card }) => card);
    return { cards, revision: hash(cards) };
  }

  // Match an outfit by its owner too: two people can both have a "travelling coat".
  private match(rows: Row[], design: Design) {
    const owner = design.kind === 'outfit' && rows.find(row => row.kind === 'character' && isName(row, design.fields.ownerName));
    return rows.find(row => row.kind === design.kind &&
      (isName(row, design.fields.zhName) || isName(row, design.fields.enName)) &&
      (row.kind === 'character' || normalize(row.fields.ownerName) === normalize(design.fields.ownerName) ||
        (owner && isName(owner, row.fields.ownerName))));
  }

  archive(scope: ArtScope, designs: Design[], fromFloor: number): ArchiveNote {
    // Re-read at completion: manual edits and other floors may have finished meanwhile.
    const all = this.read();
    const visible = this.visible(scope, all);
    const note: ArchiveNote = { characters: 0, outfits: 0, names: [] };
    for (const design of designs) {
      const existing = this.match(visible, design);
      if (existing) {
        // Never overwrite a human correction or silently change a shared/disabled card.
        if (!existing.enabled || existing.global) continue;
        const merged = { ...design.fields, ...existing.fields };
        if (Object.keys(merged).length === Object.keys(existing.fields).length) continue;
        existing.fields = merged;
      } else {
        const row = { ...design, id: randomUUID(), owner: identity(scope), enabled: true, global: false, fromFloor };
        all.push(row);
        visible.push(row);
      }
      if (design.kind === 'character') note.characters++;
      else note.outfits++;
      note.names.push(titleFor(design));
    }
    if (note.names.length) writeJson(this.file, all);
    return note;
  }
  // Only the explicit single-person action may replace populated fields.
  // Commit the selected person and their clothing together, or nothing.
  rebuild(scope: ArtScope, person: Design, outfits: Design[], previousId?: string, heroSource?: string) {
    const all = this.read();
    const visible = this.visible(scope, all);
    const previous = visible.find(c => c.kind === 'character' && c.id === previousId);
    if (previousId && !previous) throw new Error('生图档案已变化，请重新生图建档。');
    const write = (design: Design, existing?: Row): Row => {
      const fields = { ...existing?.fields, ...design.fields };
      // Earlier illustrations may reference either name. Preserve both and
      // the enabled switch even when the model suggests a new translation.
      for (const key of ['zhName', 'enName', 'ownerName'] as const) {
        if (existing?.fields[key]) fields[key] = existing.fields[key];
      }
      const updated = { kind: design.kind, fields, fromLibrary: true };
      const others = visible.filter(row => row !== existing);
      if (this.match(others, updated)) throw new Error('返回的名称和其他档案冲突，请检查中英文名称。');
      if (existing && !existing.global) {
        Object.assign(existing, updated);
        delete existing.fromFloor;
        return existing;
      }
      const row = { ...updated, id: randomUUID(), owner: identity(scope), enabled: existing?.enabled ?? true, global: false };
      all.push(row);
      if (existing) visible.splice(visible.indexOf(existing), 1);
      visible.unshift(row);
      return row;
    };
    const actor = write(person, previous);
    // Commit the profile version together with the newly generated tags.
    if (heroSource) actor.heroSource = heroSource;
    else delete actor.heroSource;
    for (const outfit of outfits) {
      const design = { ...outfit, fields: { ...outfit.fields, ownerName: titleFor(actor) } };
      const outfitCard = write(design, this.match(visible, design));
      if (heroSource) outfitCard.heroSource = heroSource;
      else delete outfitCard.heroSource;
    }
    writeJson(this.file, all);
  }

  edit(scope: ArtScope, revision: string, change: ArchiveEdit | { remove: string }): Wardrobe {
    const all = this.read();
    if (this.list(scope, all).revision !== revision) throw new Error('档案已更新，请刷新档案后重试。');
    const visible = this.visible(scope, all);
    const id = 'remove' in change ? change.remove : change.id;
    const target = visible.find(row => row.id === id);
    if (id && !target) throw new Error('找不到当前存档中的档案。');
    if ('remove' in change) {
      if (target) all.splice(all.indexOf(target), 1);
    } else {
      const design = designOf(change.kind, change.fields);
      if (!titleFor(design)) throw new Error('请填写角色或服装名称。');
      if (target && target.kind !== design.kind) throw new Error('档案类型已变化，请重新打开。');
      const candidates = change.global ? all.filter(c => c.global || c.owner === identity(scope)) : visible;
      if (this.match(candidates.filter(c => c !== target), design)) throw new Error('已有同名档案，请直接编辑该条记录。');
      const row = { ...design, enabled: change.enabled, global: change.global };
      if (target) Object.assign(target, row);
      else all.push({ ...row, owner: identity(scope), id: randomUUID() });
    }
    writeJson(this.file, all);
    return this.list(scope, all);
  }
}

const backView = /^(?:from behind|from back|back view|behind|back|rear view|背面|背影)$/i;
const tokenPattern = /\$\s*(\{[^{}]*\})\s*(?:\$(?!\s*\{)|(?=[,，]|$|\$\s*\{))/g;
export function resolveWardrobe(raw: string, cards: ArtCard[]) {
  const enabled = cards.filter(c => c.enabled);
  let actor: ArtCard | undefined;
  let angle = '';
  const prompt = raw.replace(tokenPattern, (_, json: string) => {
    let token;
    try { token = JSON.parse(json); } catch { throw new Error('角色引用格式有误，请重新获取生图提示词。'); }
    const name = String(token?.name ?? '').trim();
    const matching = enabled.filter(card => isName(card, name));
    const isOutfit = token.type === 'outfit' || token.kind === 'outfit';
    const character = !isOutfit && matching.find(c => c.kind === 'character');
    if (character) {
      actor = character;
      angle = String(token.angle ?? '');
    }
    const clothes = matching.filter(c => c.kind === 'outfit');
    const owner = String(token.ownerName ?? token.owner ?? '');
    const wearer = owner ? enabled.find(c => c.kind === 'character' && isName(c, owner)) : actor;
    const outfit = clothes.find(c => (owner && normalize(c.fields.ownerName) === normalize(owner)) ||
      (wearer && isName(wearer, c.fields.ownerName))) ??
      clothes.find(c => !c.fields.ownerName) ?? (clothes.length === 1 && !owner && !actor ? clothes[0] : undefined);
    const card = character || outfit;
    if (!card) {
      const fallback = typeof token.fallback === 'string' ? token.fallback.trim() : '';
      if (fallback && !/[<>{}]/.test(fallback)) return ', ' + fallback + ', ';
      // A first appearance need not block the whole floor. Keep the raw
      // reference for later renders and use the name until a profile exists.
      if (name && name.length <= 96 && !/[<>{}$\x00-\x1f]/.test(name) && !cards.some(c => isName(c, name))) {
        if (!isOutfit && (token.angle || [token.upperBody, token.lowerBody].some(x => /^n?sfw$/i.test(x)))) {
          actor = undefined;
          angle = String(token.angle ?? '');
        }
        return ', ' + name + ', ';
      }
      throw new Error('没有可用的「' + name.slice(0, 60) + '」生图档案，请先完成生图建档或重新获取生图提示词。');
    }
    const back = backView.test(String(token.angle || angle).trim());
    const f = card.fields;
    const part = (front: WardrobeField, rear: WardrobeField) => back ? f[rear] || f[front] : f[front] || f[rear];
    // The two halves have independent modes. Fallback is front/back only,
    // never across SFW/NSFW or from a hidden/off-screen part.
    const upper = normalize(String(token.upperBody ?? ''));
    const lower = normalize(String(token.lowerBody ?? ''));
    const top = upper === 'visible';
    const bottom = lower === 'visible';
    const tags = character
      ? [f.traits, part('faceFront', 'faceBack'),
        upper === 'nsfw' ? part('upperNsfw', 'upperNsfwBack') : upper === 'sfw' && part('upperSfw', 'upperSfwBack'),
        lower === 'nsfw' ? part('lowerNsfw', 'lowerNsfwBack') : lower === 'sfw' && part('lowerSfw', 'lowerSfwBack')]
      : [top && part('upper', 'upperBack'), top && back && f.upper, bottom && part('lower', 'lowerBack'), bottom && back && f.lower];
    return ', ' + tags.filter(Boolean).join(', ') + ', ';
  });
  if (/\$\s*\{/.test(prompt)) throw new Error('角色引用不完整，请重新获取生图提示词。');
  const unique = new Map<string, string>();
  for (const value of prompt.split(/[,，\n]/)) {
    const tag = value.trim();
    if (tag && !unique.has(normalize(tag))) unique.set(normalize(tag), tag);
  }
  return [...unique.values()].join(', ');
}
