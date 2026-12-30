import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCharacterCardPng } from '../core/card-parser.js';
import { parsePresetJson } from '../core/preset-parser.js';
import type { TavernStorage } from '../core/storage.js';
import { writePrivateJsonAtomic } from '../agy/update-store.js';

export const bundledDirectory = fileURLToPath(new URL('../../builtin/', import.meta.url));
const cardId = 'pod-destiny-v4-3';
const presetId = 'pod-prime-2-4-2';
const actionOptionsId = 'e8ead062-215f-419a-bfe1-95620672533b';
const receipt = '.pod-builtin-v4-3-prime-2-4-2.json';

// Keep the original in the application, but don't send two copies of the text
// payload (chara and ccv3) to every client in the avatar data URL.
function cover(png: Buffer) {
  const chunks = [png.subarray(0, 8)];
  for (let off = 8; off + 12 <= png.length;) {
    const end = off + 12 + png.readUInt32BE(off);
    if (end > png.length) throw Error('内置角色卡的 PNG 文件不完整。');
    const name = png.toString('ascii', off + 4, off + 8);
    if (!['tEXt','iTXt','zTXt'].includes(name)) chunks.push(png.subarray(off, end));
    if (name === 'IEND') return 'data:image/png;base64,' + Buffer.concat(chunks).toString('base64');
    off = end;
  }
  throw Error('内置角色卡缺少 PNG 结束标记。');
}

export function readBuiltin(directory = bundledDirectory) {
  const png = fs.readFileSync(path.join(directory,'card.png'));
  const card = parseCharacterCardPng(png);
  card.id = cardId;
  card.avatarDataUrl = cover(png);
  const raw = fs.readFileSync(path.join(directory,'Prime-2.4.2.json'),'utf8').replace(/^\uFEFF/, '');
  const preset = parsePresetJson(JSON.parse(raw), { id:presetId, name:'Prime-2.4.2' });
  // Prime already ships with third-person narration. Enable the companion
  // output protocol only on the built-in copy, never on an existing preset.
  const actions = preset.prompts.find(item => item.identifier === actionOptionsId);
  if (!actions) throw Error('内置 Prime 预设缺少行动选项。请重新安装完整版本。');
  actions.enabled = true;
  if (!card.embeddedLorebook?.entries.length || !preset.prompts.length) {
    throw Error('安装包的内置世界书或预设为空。请重新安装完整版本。');
  }
  return {card, preset};
}

// One installation per original library. Commit the receipt last, so an
// interrupted first launch can finish adding the missing part on the next run.
export function addBuiltin(storage: TavernStorage, directory = bundledDirectory, restore = false) {
  const root = storage.rootDir;
  const marker = path.join(root,receipt);
  if ((!restore && fs.existsSync(marker)) || fs.existsSync(path.join(root,'pod-library.json'))) return;
  const {card,preset} = readBuiltin(directory);
  const cards = storage.listCardSummaries();
  const presets = storage.listPresets();
  const existingCard = cards.find(x => x.id === card.id) ?? cards.find(x => x.name === card.name);
  const existingPreset = presets.find(x => x.id === preset.id) ?? presets.find(x => x.name === preset.name);
  const cfg = storage.getConfig();
  const fresh = !fs.existsSync(path.join(root,'config.json'));
  const legacy = cfg.activeCardId === 'pod-starlight-port';
  const storyDir = path.join(root,'stories');
  const hasStories = fs.existsSync(storyDir) && fs.readdirSync(storyDir).some(n => !n.startsWith('.'));
  const canSelect = (restore && !cfg.activeCardId) || (!cfg.activeCardId || legacy) && !hasStories &&
    cards.every(x => x.id === 'pod-starlight-port' || x.id === card.id);
  const selected = existingCard?.id ?? card.id;
  const selectedPreset = existingPreset?.id ?? preset.id;
  if (!existingCard) storage.saveCard(card);
  if (!existingPreset) storage.savePreset(preset);
  if (canSelect || (!cfg.activePresetId && cfg.activeCardId === selected && (restore || !hasStories))) {
    storage.saveConfig({
      ...(fresh ? { enabled:true, userName:'旅人', autoCheckUpdates:false, directorMode:false,
        statelessPerTurn:false, readerBreaklineEnabled:false, readerIllustrationEnabled:false } : {}),
      ...(canSelect ? {activeCardId:selected} : {}),
      ...(!cfg.activePresetId ? {activePresetId:selectedPreset} : {}),
    });
  }
  writePrivateJsonAtomic(marker, {card:selected, preset:selectedPreset});
  return existingCard ?? card;
}
