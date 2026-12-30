export const v5Medium = 'nai-diffusion-5-full-medium';
export const novelModels = [
  ['nai-diffusion-5-full', 'V5 Full', 'V5 Full · 高'],
  [v5Medium, 'V5 Full', 'V5 Full · 中'],
  ['nai-diffusion-5-curated', 'V5 Curated', 'V5 Curated'],
  ['nai-diffusion-4-5-full', 'V4.5 Full', 'V4.5 Full'],
  ['nai-diffusion-4-5-curated', 'V4.5 Curated', 'V4.5 Curated'],
  ['nai-diffusion-4-full', 'V4 Full', 'V4 Full'],
  ['nai-diffusion-4-curated-preview', 'V4 Curated', 'V4 Curated'],
  ['nai-diffusion-3', 'Anime V3', 'Anime V3'],
  ['nai-diffusion-furry-3', 'Furry V3', 'Furry V3'],
] as const;
export const novelModelIds: string[] = novelModels.map(([id]) => id);
export const modelTitle = (model: string) => novelModels.find(([id]) => id === model)?.[2] ?? model;

export const novelSamplers = [
  ['k_euler_ancestral', 'Euler Ancestral'], ['k_euler', 'Euler'],
  ['k_dpmpp_2s_ancestral', 'DPM++ 2S Ancestral'], ['k_dpmpp_2m', 'DPM++ 2M'],
  ['k_dpmpp_sde', 'DPM++ SDE'], ['k_dpmpp_2m_sde', 'DPM++ 2M SDE'],
  ['ddim_v3', 'DDIM V3'],
] as const;
export const schedules = ['karras','native','exponential','polyexponential'] as const;

export interface ArtModels {
  models: string[];
  source: 'service' | 'official' | 'builtin';
}

export function isNovelOfficial(base: string) {
  try {
    const url = new URL(base);
    return ['https://image.novelai.net','https://api.novelai.net'].includes(url.origin);
  } catch { return false; }
}
