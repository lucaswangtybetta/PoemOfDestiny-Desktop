import { randomInt } from 'node:crypto';
import { type ArtSettings } from '../../core/floor-art.js';
import { novelSamplers, v5Medium } from '../../core/novelai.js';

// The old external renderer only recognizes V3 and V4. Build the structured
// V5 request here, including model-specific restrictions on Full Medium.
export function novelRequest(config: ArtSettings['novelai'], style: { prompt: string; negative: string }) {
  const { model, width, height } = config;
  const v5 = model.startsWith('nai-diffusion-5-');
  const medium = model === v5Medium;
  const sampler = medium ? 'k_euler_ancestral' :
    novelSamplers.find(([, name]) => name.toLowerCase() === config.sampler.toLowerCase())?.[0] ?? config.sampler;
  const negative = medium ? '' : style.negative;
  const seed = config.seed ?? randomInt(0x1_0000_0000);
  const quality = !config.addQualityTags ? 'none' : v5 && config.lightQuality ? 'light' : 'standard';
  const parameters = {
    params_version: v5 ? 4 : 3, width, height, n_samples: 1, seed, sampler,
    steps: medium ? 14 : config.steps, scale: config.promptGuidance,
    cfg_rescale: medium ? 0 : config.promptGuidanceRescale, dynamic_thresholding: config.decrisper,
    noise_schedule: medium ? 'karras' : config.noiseSchedule ?? 'karras',
    negative_prompt: negative, qualityToggle: false, ucPreset: 0,
    legacy: false, legacy_v3_extend: false, add_original_image: false,
    ...(sampler === 'k_euler_ancestral' && { deliberate_euler_ancestral_bug: false, prefer_brownian: true }),
    ...(v5 && {
      qualityPresetId: quality, ucPresetId: medium ? 'heavy' : 'none',
      tag_hint_qt: quality === 'standard' ? 1 : quality === 'light' ? 3 : 0,
      tag_hint_uc_preset: medium ? 2 : 0,
    }),
    ...((v5 || model.startsWith('nai-diffusion-4')) && {
      use_coords: false, legacy_uc: false, characterPrompts: [],
      v4_prompt: { caption: { base_caption: style.prompt, char_captions: [] }, use_coords: false, use_order: true },
      v4_negative_prompt: { caption: { base_caption: negative, char_captions: [] }, legacy_uc: false },
    }),
  };
  return { input: style.prompt, model, action: 'generate', parameters };
}
