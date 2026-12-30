import { createHash } from 'node:crypto';
import { addCardMediaOrigins, extractOriginsFromText } from '../../core/card-parser.js';
import type { TavernStorage } from '../../core/storage.js';
import type { CharacterCard, Lorebook, LorebookEntry, Preset, RegexScript } from '../../core/types.js';
import { worldInfoEntryKey } from '../../core/world-info.js';

// 面板摘要与编辑动作必须生成一致的修订标记和资源域，否则编辑会误报冲突或漏掉新图源。
const globalHelperOriginsCache = new Map<string, string[]>();

export function helperContentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

export function getCachedHelperOrigins(helper: { id?: string; content: string }): string[] {
  const sig = helperContentHash(helper.content);
  const cached = globalHelperOriginsCache.get(sig);
  if (cached) return cached;
  const set = new Set<string>();
  extractOriginsFromText(helper.content, set);
  const arr = Array.from(set);
  if (globalHelperOriginsCache.size > 64) globalHelperOriginsCache.clear();
  globalHelperOriginsCache.set(sig, arr);
  return arr;
}

export function isHtmlBeautifyRegex(replaceString: string): boolean {
  return /<!doctype|<html|<style|<div|<script/i.test(replaceString);
}

export function getEntryDisplayIndex(e: LorebookEntry): number | undefined {
  const direct = e.nativeFields?.displayIndex;
  if (typeof direct === 'number' && Number.isFinite(direct)) return direct;
  const ext = e.nativeFields?.extensions;
  if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
    const nested = (ext as Record<string, unknown>).display_index;
    if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
  }
  return undefined;
}

export function regexRevision(scripts: RegexScript[]): string {
  return createHash('sha256').update(JSON.stringify(scripts)).digest('hex');
}

export function regexResourceOrigins(scripts: readonly RegexScript[], origins = new Set<string>()): Set<string> {
  for (const script of scripts) extractOriginsFromText(script.replaceString, origins);
  return origins;
}

export function withRegexScripts<T extends CharacterCard | Preset>(asset: T, regexScripts: RegexScript[]): T {
  // Rebuild the media index from the current rules and the asset's other media sources.
  const origins = regexResourceOrigins(regexScripts);
  for (const helper of asset.tavernHelperScripts ?? []) extractOriginsFromText(helper.content, origins);
  if ('firstMessage' in asset) {
    extractOriginsFromText(asset.firstMessage, origins);
    for (const greeting of asset.alternateGreetings ?? []) extractOriginsFromText(greeting, origins);
    addCardMediaOrigins(asset.embeddedLorebook, asset.customExtensions, origins);
  }
  const originList = Array.from(origins);
  return { ...asset, regexScripts, resourceOrigins: originList.length > 0 ? originList : undefined };
}

export function embeddedWorldInfoIndex(book: Lorebook, entryKey: string): number {
  const index = book.entries.findIndex(entry => worldInfoEntryKey(entry) === entryKey);
  if (index === -1) throw new Error('找不到内嵌世界书条目');
  if (book.entries.some((entry, i) => i !== index && worldInfoEntryKey(entry) === entryKey)) {
    throw new Error('内嵌世界书含有重复的条目键');
  }
  return index;
}

export function findPresetByNameOrInUse(storage: TavernStorage, name: string): Preset | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (trimmed.length === 0) return null;
  const config = storage.getConfig();
  if (trimmed === 'in_use') {
    return config.activePresetId ? storage.getPreset(config.activePresetId) : null;
  }
  const presets = storage.listPresets();
  return presets.find((p) => p.name === trimmed) ?? presets.find((p) => p.id === trimmed) ?? null;
}
