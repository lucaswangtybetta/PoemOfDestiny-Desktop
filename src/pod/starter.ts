import fs from 'node:fs';
import { addBuiltin, bundledDirectory } from './builtin.js';
import type { TavernStorage } from '../core/storage.js';

// Source checkouts without private resources use the synthetic test card.
export function seedFirstLibrary(storage: TavernStorage, directory = bundledDirectory) {
  if (fs.existsSync(directory)) return addBuiltin(storage, directory);
  const root = storage.rootDir;
  if (fs.readdirSync(root).some(name => !name.startsWith('.'))) return;
  const id = 'pod-starlight-port';
  storage.saveCard({
    id, name: '星灯港的夜航信', importedAt: new Date().toISOString(), tags: ['示例', '奇幻', '冒险'],
    description: '星灯港的引航人岚负责守护港口的潮汐钟。玩家是初次来访的旅人，随身带着一封没有署名的信。夜里，只有被邀请的人能看见第七座栈桥。',
    personality: '岚沉着而敏锐，习惯用港口的旧故事暗示线索。',
    scenario: '海雾笼罩的港城里，一条失踪多年的夜航船即将靠岸。',
    firstMessage: '潮汐钟敲过六声。你手里的信被海风吹开，空白处慢慢浮出一行蓝字。\n\n第七声响起前，请把我交给一个记得归路的人。\n\n提灯的引航人停在台阶尽头，望了望你，又望了望海面。\n\n你也看见那座栈桥了？',
    messageExample: '', creatorNotes: '命定之诗独立版示例。你可在设置里导入自己的角色卡。',
    systemPrompt: '用中文写互动奇幻故事。承接玩家的行动，保持线索和人物关系连贯，让玩家决定自己的下一步行动。',
    postHistoryInstructions: '仅书写本轮公开剧情，不代替玩家做关键决定。',
  });
  storage.saveConfig({ activeCardId: id, enabled: true, userName: '旅人', autoCheckUpdates: false,
    directorMode: false, statelessPerTurn: false, readerBreaklineEnabled: false, readerIllustrationEnabled: false });
}
