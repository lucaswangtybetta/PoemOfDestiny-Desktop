// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { v5Medium, type schedules } from './novelai.js';

// Only these settings reach the reader. Saved credentials stay with the server.
export const painters = {
  comfyui: 'ComfyUI',
  novelai: 'NovelAI',
} as const;
export type Painter = keyof typeof painters;
export interface ArtStyle { prefix: string; suffix: string; negative: string }
// The original prompt is independent of the user's choice of workflow. Keep a
// complete copy for installations that don't have the parent app's settings.
export const defaultComfyStyle: ArtStyle = {
  prefix: 'komorebeams, A finely detailed Japanese anime character illustration combining expressive black ink drawing, restrained cool-slate and midnight-blue watercolor washes, and intricate modern-gothic vampire fashion design.',
  suffix: 'no text',
  negative: '3D, realistic, realistic meca, photorealistic, photorealistic background, glossy body, glistening, worst quality, bad anatomy, bad hands, deformed hands and fingers, extra digits, missing fingers, fused fingers, distorted hands, poorly drawn hands, watermark, jpeg artifact',
};

// Only the first workflow-picker build shipped this exact placeholder trio.
// Never replace a field in an edited set or a later intentional save.
export function hasPlaceholderStyle(value: ArtStyle) {
  return value.prefix === 'high quality illustration' && value.suffix === 'no text' &&
    value.negative === 'low quality, watermark, text, deformed hands';
}

export type ComfyUse = 'illustration' | 'avatar';
// A reference to the user's saved file. Never store the graph or its prompt in the reader profile.
export interface ComfySelection {
  path: string;
  revision: string;
  output: string;
  positive: string;
  negative?: string;
  merge: 'replace' | 'append' | 'prepend';
  seed: 'workflow' | 'random' | 'fixed';
}
export interface ComfyLibrary {
  url: string;
  total: number;
  skipped: number;
  files: { path: string; outputs: number; revision: string }[];
}
export interface ComfyInspection {
  path: string;
  revision: string;
  format: 'editor' | 'api';
  outputs: { id: string; label: string }[];
  output: string;
  texts: { id: string; label: string; role?: 'positive' | 'negative' }[];
  seeds: number;
  models: number;
  issues: string[];
}
export interface ArtSettings {
  painter: Painter;
  planner: { baseUrl: string; model: string; source: 'default' | 'custom'; instruction: string; builderInstruction: string; count: number };
  comfyUrl: string;
  comfyui: ArtStyle & Partial<Record<ComfyUse, ComfySelection>>;
  novelai: ArtStyle & {
    baseUrl: string; model: string; width: number; height: number; seed: number | null;
    steps: number; promptGuidance: number; promptGuidanceRescale: number; sampler: string;
    addQualityTags: boolean; decrisper: boolean;
    lightQuality?: boolean; noiseSchedule?: typeof schedules[number]; furry?: boolean;
  };
}
export type KeyOrigin = 'default' | 'tavern' | 'none';
export type ScriptMode = 'prompt' | 'builder';
export interface ScriptEntry { role: 'system' | 'user' | 'assistant'; title: string; content: string }
export interface ArtProfile {
  sequences: Record<ScriptMode, number>;
  settings: ArtSettings;
  comfyDefaults: ArtStyle;
  keys: { planner: KeyOrigin; novelai: KeyOrigin };
  inherited: boolean;
}
export interface ArtScope { cardId: string; chatSlot: string }
export interface ArtPlan {
  title: string;
  tags: string;
  id?: string;
  anchor?: string;
  paragraph?: number;
  excerpt?: string;
}
export interface ArtSlot {
  id: string;
  title: string;
  anchor: string;
  paragraph: number;
  excerpt: string;
  latest?: string;
  state?: 'queued' | 'painting';
  error?: string;
}
export type ArchiveNote = { characters: number; outfits: number; names: string[] };
export interface Illustration extends ArtPlan {
  planId?: string;
  id: string; created: string; painter: Painter; model: string; seed: string;
  width: number; height: number; prompt: string; negative: string;
}
export interface ArtRecord {
  plans: ArtPlan[];
  images: Illustration[];
  direction: string;
  paragraph?: number;
  selected?: number;
  sourceHash?: string;
  archived?: ArchiveNote;
}
export interface FloorArtDetail {
  story: string;
  scene: string;
  sourceHash: string;
  record: ArtRecord;
  profile: ArtProfile;
  summary?: ArtSummary;
}
export interface ArtSummary {
  batchRender?: boolean;
  plans: number;
  images: number;
  latest?: string;
  job?: 'planning' | 'painting' | 'building';
  slots?: ArtSlot[];
  archived?: ArchiveNote;
  notice?: string;
  error?: string;
  version: number;
}
export type ArtList = Record<string, ArtSummary>;
export interface ArtAsset { url: string; name: string }

export const defaultBuilderInstruction = '为正文中有明确姓名、实际出场的角色建立可跨楼层复用的绘图档案。区分稳定外观和服饰，记录发型、发色、瞳色、轮廓、服装颜色、材质和饰物。没有依据的特征留空，不把当下动作、表情、光线或背景写入档案。已有角色只补充明确的新细节或新服装。';
export const defaultInstruction = '选取正文中最有画面感的不同瞬间。用英文绘图标签和简短视觉短语描述主体、景别、机位、位置、动作、神情、场景、材质与光线。人物造型与本楼描述一致，明确多人位置，尊重原文视角。画面不要文字、水印或对白。';
const quality: Record<string, string> = {
  'nai-diffusion-3': 'best quality, amazing quality, very aesthetic, absurdres',
  'nai-diffusion-furry-3': '{best quality}, {amazing quality}',
  'nai-diffusion-4-full': 'no text, best quality, very aesthetic, absurdres',
  'nai-diffusion-4-curated-preview': 'rating:general, amazing quality, very aesthetic, absurdres',
  'nai-diffusion-4-5-full': 'location, very aesthetic, masterpiece, no text',
  'nai-diffusion-4-5-curated': 'location, masterpiece, no text, -0.8::feet::, rating:general',
};
export { novelModelIds as naiModels } from './novelai.js';
// Keep the planner's middle independent of channel-specific styling.
export function artPrompt(settings: ArtSettings, painter: Painter, tags: string) {
  const style = settings[painter];
  if (painter === 'novelai') {
    const { model, addQualityTags, lightQuality, furry } = settings.novelai;
    const v5 = model.startsWith('nai-diffusion-5-');
    const extras = !addQualityTags ? '' : v5
      ? (lightQuality ? 'very aesthetic, amazing quality, no text' : 'very aesthetic, masterpiece, no text')
      : (quality[model] ?? '');
    const seen = new Set<string>();
    const prompt = [v5 && furry ? 'fur dataset' : '', style.prefix, tags, style.suffix, extras].join(', ').split(/[,，\n]/)
      .map(t => t.trim()).filter(t => {
        const id = t.toLowerCase();
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).join(', ');
    return { prompt, negative: model === v5Medium ? '' : style.negative.trim() };
  }
  const withoutLora = (value: string) => !/<\s*lora\s*:[^>]*>/i.test(value) ? value :
    value.replace(/<\s*lora\s*:[^>]*>/gi, '').replace(/[,，][ \t]*[,，]+/g, ',')
      .replace(/[ \t]{2,}/g, ' ').replace(/^[\s,，]+|[\s,，]+$/g, '');
  const head = (value: string) => value ? value + (/[,!.?;:，。！？；：]$/.test(value) ? ' ' : ', ') : '';
  const prefix = style.prefix.trim();
  const suffix = style.suffix.trim();
  let text = tags.trim();
  for (const candidate of [head(prefix), head(withoutLora(prefix))]) {
    if (candidate && text.startsWith(candidate)) { text = text.slice(candidate.length); break; }
  }
  for (const candidate of [suffix, withoutLora(suffix)]) {
    if (candidate && text.endsWith('\n' + candidate)) { text = text.slice(0, -candidate.length - 1); break; }
  }
  const middle = text.replace(/<\s*lora\s*:[^>]*>/gi, '')
    .replace(/\s+/g, ' ').replace(/^[ ,]+|[ ,]+$/g, '');
  const tail = withoutLora(suffix);
  return { prompt: head(withoutLora(prefix)) + middle + (tail ? '\n' + tail : ''), negative: style.negative.trim() };
}
