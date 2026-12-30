import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { schedules } from '../../core/novelai.js';
import { defaultBuilderInstruction, defaultComfyStyle, defaultInstruction, hasPlaceholderStyle, type ArtProfile, type ArtSettings, type ArtStyle, type KeyOrigin } from '../../core/floor-art.js';

export const project = fileURLToPath(new URL('../../../', import.meta.url));
export const artRoot = () => path.resolve(process.env.TAVERN_ART_ROOT || path.join(project, '..'));

const local = (url: URL) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
const url = z.string().trim().max(600).refine(text => {
  try {
    const u = new URL(text);
    return !u.username && !u.password && !u.hash && !u.search &&
      (u.protocol === 'https:' || (u.protocol === 'http:' && local(u)));
  } catch { return false; }
}, '请使用 HTTPS 地址或本机 HTTP 地址，密钥请填入单独的密钥栏。');
const style = {
  prefix: z.string().trim().max(2000), suffix: z.string().trim().max(2000), negative: z.string().trim().max(4000),
};
const side = z.number().int().min(64).max(2048).multipleOf(64);
export const painterSchema = z.enum(['comfyui', 'novelai']);
export const comfyUrl = url.refine(text => {
  try { const u = new URL(text); return local(u) && u.pathname === '/' && !/[?#\\]/.test(text); } catch { return false; }
}, 'ComfyUI 请使用本机地址。');
export const workflowPath = z.string().min(1).max(600).refine(value =>
  /\.json$/i.test(value) && !/[\x00-\x1f\\:?#]|%(?:2e|2f|5c|25)/i.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..'), '请从本机列表选择工作流。');
export const outputId = z.string().regex(/^[\w:-]{1,120}$/);
const textId = z.string().min(1).max(256);
const selection = z.object({
  path: workflowPath, revision: z.string().regex(/^[0-9a-f]{64}$/), output: outputId,
  positive: textId, negative: textId.optional(), merge: z.enum(['replace', 'append', 'prepend']),
  seed: z.enum(['workflow', 'random', 'fixed']),
}).refine(s => s.positive !== s.negative, '正向和负向提示词不能使用同一个输入。');
export const settingsSchema = z.object({
  painter: painterSchema,
  planner: z.object({ baseUrl: url, model: z.string().trim().min(1).max(160),
    source: z.enum(['default', 'custom']).default('default'),
    instruction: z.string().trim().min(1).max(8000),
    builderInstruction: z.string().trim().min(1).max(8000).default(defaultBuilderInstruction),
    count: z.number().int().min(0).max(4) }),
  comfyUrl: z.union([comfyUrl, z.literal('')]),
  comfyui: z.object({ ...style, illustration: selection.optional(), avatar: selection.optional() }),
  novelai: z.object({
    ...style, baseUrl: url, model: z.string().trim().min(1).max(120), width: side, height: side,
    steps: z.number().int().min(1).max(50), promptGuidance: z.number().min(0.1).max(30),
    promptGuidanceRescale: z.number().min(0).max(1), sampler: z.string().trim().min(1).max(64),
    lightQuality: z.boolean().optional(), noiseSchedule: z.enum(schedules).optional(), furry: z.boolean().optional(),
    addQualityTags: z.boolean(), decrisper: z.boolean(), seed: z.number().int().min(0).max(4294967295).nullable(),
  }),
});
const secret = z.string().trim().max(4096).regex(/^[\x20-\x7e]*$/);
export const keyInput = z.object({ planner: secret.optional(), novelai: secret.optional() });

export function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function readJson(file: string) {
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('生图配置读取失败，请检查 ' + path.basename(file) + '。'); }
}
type Keys = { planner: string; novelai: string };
interface SavedProfile { settings: ArtSettings; overrides: Partial<Keys>; comfyPromptVersion?: number }
export function readImageGen() {
  return readJson(path.join(artRoot(), 'data', 'app_meta.json'))?.settings?.imageGen ?? {};
}

function inheritedStyle(config: Partial<ArtStyle> & { workflow?: string; moss?: Partial<ArtStyle> } = {}): ArtStyle {
  const preset = config.workflow === 'krea' ? config : config.moss ?? config;
  return {
    prefix: preset.prefix ?? defaultComfyStyle.prefix,
    suffix: preset.suffix ?? defaultComfyStyle.suffix,
    negative: preset.negative ?? defaultComfyStyle.negative,
  };
}

function defaults() {
  // Keep the original message sequences server-side. Never copy their last
  // floor, saved character cards, keys or other private state into a profile.
  const source = readImageGen();
  const sequences = {
    builder: Array.isArray(source.builderPlanningEntries) ? source.builderPlanningEntries.length : 0,
    prompt: Array.isArray(source.planningEntries) ? source.planningEntries.length : 0,
  };
  const planner = source.plannerProvider ?? {};
  const n = source.novelai ?? {};
  const initial: ArtSettings = {
    painter: source.channel === 'novelai' ? 'novelai' : 'comfyui',
    planner: { baseUrl: planner.baseUrl || 'https://api.deepseek.com', model: planner.model || 'deepseek-flash',
      source: 'default',
      instruction: defaultInstruction, builderInstruction: defaultBuilderInstruction, count: 0 },
    comfyUrl: '',
    comfyui: inheritedStyle(source.comfyui ?? {}),
    novelai: {
      baseUrl: n.baseUrl || 'https://image.novelai.net', model: n.model || 'nai-diffusion-5-full',
      width: Number(n.width) || 832, height: Number(n.height) || 1216, steps: Number(n.steps) || 28,
      promptGuidance: Number(n.promptGuidance) || 5, promptGuidanceRescale: Number(n.promptGuidanceRescale) || 0,
      sampler: n.sampler || 'k_euler_ancestral', seed: n.seed == null || n.seed === '' ? null : Number(n.seed),
      addQualityTags: n.addQualityTags !== false, decrisper: Boolean(n.decrisper),
      prefix: n.positivePrefix ?? '', suffix: n.positiveSuffix ?? '', negative: n.negativePrompt ?? 'low quality, watermark',
    },
  };
  const settings = settingsSchema.safeParse(initial);
  if (!settings.success) throw new Error('默认生图参数无效，请检查 ' + settings.error.issues[0].path.join('.') + '。');
  return { settings: settings.data, sequences, keys: { planner: String(planner.apiKey || ''), novelai: String(n.apiKey || '') } };
}

export function artConfig(root: string, update?: 'reset' | { settings: ArtSettings; keys: Partial<Keys> }) {
  const file = path.join(root, 'floor-images', 'settings.json');
  const original = defaults();
  const saved = readJson(file) as Partial<SavedProfile>;
  // Earlier local profiles used the name of the default preset as its ID.
  // Only normalize stored profiles. New API inputs still use the strict enum.
  const storedPlan = saved.settings?.planner;
  if (storedPlan && typeof storedPlan.source === 'string' && storedPlan.source !== 'custom') {
    storedPlan.source = 'default';
  }
  // Legacy channel IDs were local presets, not file names. Preserve their active
  // style, but never guess which of the user's workflows should receive a job.
  const legacy = saved.settings as (ArtSettings & Record<string, unknown>) | undefined;
  const oldChannel = String(legacy?.painter);
  const oldStyle = legacy?.[oldChannel === 'krea' ? 'krea' : 'moss'];
  const current = !legacy ? original.settings : settingsSchema.parse(legacy.comfyui ? legacy : {
    ...legacy, painter: ['moss', 'krea'].includes(oldChannel) ? 'comfyui' : oldChannel,
    comfyui: oldStyle ?? original.settings.comfyui,
  });
  if (!saved.comfyPromptVersion && legacy?.comfyui && hasPlaceholderStyle(current.comfyui)) {
    Object.assign(current.comfyui, original.settings.comfyui);
  }
  if (saved.settings && !saved.settings.planner.source) {
    // Respect a customized pre-upgrade instruction; otherwise inherit the original sequences.
    current.planner.source = current.planner.instruction !== defaultInstruction ||
      current.planner.builderInstruction !== defaultBuilderInstruction ? 'custom' : original.settings.planner.source;
  }
  const settings = !update ? current : update === 'reset' ? original.settings : settingsSchema.parse(update.settings);
  const keys: Keys = { planner: '', novelai: '' };
  const origins: Record<keyof Keys, KeyOrigin> = { planner: 'none', novelai: 'none' };
  const overrides: Partial<Keys> = {};
  const endpoint = (s: string) => s.replace(/\/+$/, '');
  for (const name of ['planner', 'novelai'] as const) {
    const target = endpoint(settings[name].baseUrl);
    // Never forward a saved secret to a newly typed endpoint.
    const match = target === endpoint(current[name].baseUrl);
    const explicit = update === 'reset' ? undefined : update?.keys[name] ?? (match ? saved.overrides?.[name] : undefined);
    if (explicit !== undefined) {
      overrides[name] = explicit;
      keys[name] = explicit;
      origins[name] = explicit ? 'tavern' : 'none';
    } else if (target === endpoint(original.settings[name].baseUrl) && original.keys[name]) {
      keys[name] = original.keys[name];
      origins[name] = 'default';
    }
  }
  if (update === 'reset') {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } else if (update) writeJson(file, { settings, overrides, comfyPromptVersion: 1 });
  const profile: ArtProfile = { settings, comfyDefaults: { ...original.settings.comfyui },
    sequences: original.sequences, keys: origins, inherited: update === 'reset' || (!update && !saved.settings) };
  return { profile, keys };
}
