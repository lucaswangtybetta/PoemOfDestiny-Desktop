import { randomUUID } from 'node:crypto';
import { constants as fsFlags, promises as fs } from 'node:fs';
import path from 'node:path';
import { writePrivateJsonAtomic } from '../agy/update-store.js';
import { defaultLibrary, type PodEnvironment } from './environment.js';

interface Entry { name: string; bytes: number; modified: number; file: number }
export interface LibraryInfo { library: string; name: string; created?: string; files?: number }
const imported = /^Libraries\/copy-[0-9a-f-]{36}$/;
const metadata = 'pod-library.json';
const collections = /^(?:cards|presets|lorebooks|chat-lorebooks|snapshots|table-db)\/[^/]+\.json$/;
const originals = /^(?:config|card-favorites|global-helper-scripts|global-regex|rewrite-rules)\.json$/;
const dirs = new Set(['cards','presets','lorebooks','chat-lorebooks','stories','snapshots','table-db',
  'sessions','user-media','floor-images']);
const configKeys = [
  'userName','userPersona','userPersonas','legacyUserName','activeCardId','activePresetId','activeLorebookIds',
  'cooldownTurns','stateRefreshInterval','postHistoryRefreshInterval','enablePostHistoryInjection','statelessPerTurn',
  'writerLeaseMaxTurns','writerLeaseMaxContextTokens','uiScale','uiTheme','proseFontSize','readerTypography','proseLineHeight',
  'maxReadingWidth','scrollToReplyStart','panelFullscreenShortcut','enableRegexBeautify','unknownTagMode',
  'authorsNote','authorsNoteEnabled','activeChatSlots','savedGameIndex','activeGreetingIndices','visibleFloorLimit',
  'memoryPlugin','sensitiveWordFilter','promptPadding','rewriteEngine','chatLorebookIdsByStoryKey','lorebookSettings',
];
const sessionKeys = [
  'turnCount','storyContextEpoch','injectedLorebookTurns','recentMessages','variables','statData','scopedVariables',
  'state','latestOptions','lastCommittedMvuSignature','lastFallbackMvuSignature','lastTurnPersona','lastPostHistoryTurn',
];

function accepted(name: string) {
  return originals.test(name) || collections.test(name) || name === 'sessions/default.json' ||
    /^stories\/[^/]+\.jsonl(?:\.swipes)?$/.test(name) ||
    /^user-media\/[^:]+[.](?:jpe?g|png|webp|avif|gif|webm|mp4|wav|mp3|ogg|m4a)$/i.test(name) ||
    name === 'floor-images/wardrobe.json' ||
    /^floor-images\/[\w-]+\/[\w-]+\/(?:index\.json|[\w-]+(?:\.thumb)?\.(?:jpe?g|png|webp))$/.test(name);
}

function within(parent: string, file: string) {
  const relative = path.relative(parent,file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function safeDirectory(dir: string, create = false) {
  if (create) await fs.mkdir(dir,{recursive:true});
  const st = await fs.lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('请选择实际的资料库目录，不能使用链接。');
  return fs.realpath(dir);
}

async function inventory(root: string, prefix = ''): Promise<Entry[]> {
  const result: Entry[] = [];
  for (const child of await fs.readdir(path.join(root,prefix),{withFileTypes:true})) {
    if (child.name.startsWith('.') || child.name.includes(':') || child.name.includes('\\')) continue;
    const name = prefix + child.name;
    if (child.isSymbolicLink()) {
      if (accepted(name) || !prefix && dirs.has(name)) throw new Error('待复制的资料库中含链接，请选择原始目录。');
      continue;
    }
    if (child.isDirectory()) {
      if (!prefix ? dirs.has(child.name) : /^(user-media|floor-images)\//.test(prefix) && prefix.split('/').length<6) {
        result.push(...await inventory(root,name+'/'));
      }
      continue;
    }
    if (!child.isFile() || !accepted(name)) continue;
    const stat = await fs.lstat(path.join(root,name));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('源资料库有变化，请稍后重试。');
    result.push({name,bytes:stat.size,modified:stat.mtimeMs,file:stat.ino});
  }
  return result.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
}

function pick(input: unknown, keys: string[]): Record<string,unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('旧档的设置或进度格式不正确。');
  const data = input as Record<string,unknown>;
  return Object.fromEntries(keys.filter(key=>Object.hasOwn(data,key)).map(key=>[key,data[key]]));
}

async function json(file: string) {
  return JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
}

// The original is opened for reads only. A copy becomes selectable only when
// every file has arrived and the source inventory still matches the initial one.
export async function importLibrary(pod: PodEnvironment, selected: string, progress?: (done:number,total:number)=>void) {
  let source = await safeDirectory(path.resolve(selected));
  if (!await fs.stat(path.join(source,'config.json')).catch(()=>null)) {
    try { source = await safeDirectory(path.join(source,'.tavern-data')); }
    catch { throw new Error('请选择包含 config.json 的旧版数据目录或旧酒馆文件夹。'); }
  }
  if (within(source,pod.home) || within(pod.home,source)) throw new Error('请从独立版资料库以外的旧版目录导入。');
  const home = await safeDirectory(pod.home,true);
  if (within(source,home) || within(home,source)) throw new Error('请从独立版资料库以外的旧版目录导入。');
  const entries = await inventory(source);
  if (!entries.some(item=>item.name==='config.json') ||
      !entries.some(item=>/^(cards|stories|presets|lorebooks)\//.test(item.name))) {
    throw new Error('未找到可复制的角色卡、存档、预设或世界书。');
  }
  const parent = await safeDirectory(path.join(home,'Libraries'),true);
  const id = 'copy-' + randomUUID();
  const dest = path.join(parent,id);
  await fs.mkdir(dest,{recursive:false});
  try {
    let done = 0;
    for (const {name,bytes} of entries) {
      const from = path.join(source,name);
      const to = path.join(dest,name);
      if (!within(source,await fs.realpath(from)) || !within(dest,to)) throw new Error('导入文件位置无效。');
      if (name === 'config.json') {
        writePrivateJsonAtomic(to,{ ...pick(await json(from),configKeys), enabled:true, directorMode:false,
          writerCommitMode:'mcp_tool', autoCheckUpdates:false, allowExternalApiProxy:false, allowHostDomHelperMount:false,
          readerQuickSetupSeen:true, readerIllustrationEnabled:false, readerBreaklineEnabled:false,
          companionWeb:{enabled:false,bindMode:'loopback',publicTunnel:false} });
      } else if (name === 'sessions/default.json') {
        writePrivateJsonAtomic(to,{conversationId:'default', ...pick(await json(from),sessionKeys)});
      } else {
        await fs.mkdir(path.dirname(to),{recursive:true});
        await fs.copyFile(from,to,fsFlags.COPYFILE_EXCL);
        if ((await fs.stat(to)).size!==bytes) throw new Error('复制文件不完整，请检查磁盘空间。');
      }
      progress?.(++done,entries.length);
    }
    if (JSON.stringify(entries)!==JSON.stringify(await inventory(source))) {
      throw new Error('复制时旧版进度发生了变化。请等本轮保存完再导入。');
    }
    const created = new Date().toISOString();
    const info: LibraryInfo = {library:'Libraries/'+id,created,files:done,
      name:'旧档副本 · '+new Date(created).toLocaleString('zh-CN',{hour12:false})};
    writePrivateJsonAtomic(path.join(dest,metadata),info);
    return info;
  } catch (e) {
    // Remove only our own randomly named partial copy, never a source or an active library.
    if (path.dirname(dest)===parent && path.basename(dest)===id && (await fs.realpath(dest).catch(()=>''))===dest) {
      await fs.rm(dest,{recursive:true,force:true}).catch(()=>{});
    }
    if (e instanceof SyntaxError) throw new Error('旧档的设置或进度无法读取，原档未改动。');
    throw e;
  }
}

export async function listLibraries(pod:PodEnvironment): Promise<LibraryInfo[]> {
  const list: LibraryInfo[] = [{library:defaultLibrary,name:'初始资料库'}];
  const dir = path.join(pod.home,'Libraries');
  try { await safeDirectory(dir); } catch { return list; }
  for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
    const library = 'Libraries/'+entry.name;
    if (!imported.test(library) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
    try {
      const details = await json(path.join(dir,entry.name,metadata));
      if (details?.library===library && typeof details.name==='string') list.push(details);
    } catch { /* Incomplete copies are never offered. */ }
  }
  return [list[0],...list.slice(1).sort((a,b)=>String(b.created).localeCompare(String(a.created)))];
}

// The desktop first requests a clean stop from the shared core. A relaunch
// failure can be rolled back simply by selecting the previous library.
export async function selectLibrary(pod:PodEnvironment, library:string) {
  if (!(await listLibraries(pod)).some(row=>row.library===library)) throw new Error('找不到这个资料库。');
  const folder = await safeDirectory(path.join(pod.home,library),library===defaultLibrary);
  if (!within(await fs.realpath(pod.home),folder)) throw new Error('资料库目录无效。');
  writePrivateJsonAtomic(pod.selection,{library});
}
