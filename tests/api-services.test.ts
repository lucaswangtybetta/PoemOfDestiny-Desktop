import { afterEach, describe, expect, it, vi } from 'vitest';
import { modelName, serviceOf, services } from '../src/core/api-services.js';
import { writerApiEndpoint } from '../src/core/reader-writer.js';
import { artPrompt, type ArtSettings } from '../src/core/floor-art.js';
import { modelIds, providerHeaders } from '../src/agy/api-services.js';
import { modelEndpoint } from '../src/agy/illustration/planner.js';
import { artModels, publishedModels } from '../src/agy/illustration/model-catalog.js';
import { novelRequest } from '../src/agy/illustration/novelai.js';
import { discoverComfy } from '../src/agy/illustration/comfy/discover.js';
import { v5Medium } from '../src/core/novelai.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('API presets and model discovery', () => {
  it.each(services)('$name uses the same models and chat routes for both writers and the planner', service => {
    expect(serviceOf(service.url)).toBe(service.id);
    for (const action of ['models', 'chat/completions'] as const) {
      expect(writerApiEndpoint(service.url, action)).toBe(modelEndpoint(service.url, action));
      expect(serviceOf(writerApiEndpoint(service.url, action))).toBe(service.id);
    }
  });
  it('retains private gateway model names and rejects anything that echoes a credential', () => {
    expect(serviceOf('https://api.openai.com.example.org/v1')).toBe('custom');
    expect(modelName('models/posted', services[1].url)).toBe('posted');
    expect(modelName('models/posted', 'https://gateway.invalid')).toBe('models/posted');
    expect(modelIds({models:[null,{},'m', {name:'m'}, {id:'m2'}, 'prefix-test-secret', 'line\nbreak']},'test-secret'))
      .toEqual(['m','m2']);
    expect(providerHeaders('https://example.org', 'Bearer key')).toEqual({Authorization:'Bearer key'});
  });
  it('queries Claude models with native headers and leaves compatible chat authorization unchanged', async () => {
    const base = 'https://api.anthropic.com/v1';
    const fetch = vi.fn().mockResolvedValue(Response.json({data:[{id:'claude-example'}]}));
    vi.stubGlobal('fetch',fetch);
    expect((await artModels('planner',base,'secret')).models).toEqual(['claude-example']);
    expect(fetch).toHaveBeenCalledWith(base+'/models', expect.objectContaining({
      headers:{'x-api-key':'secret','anthropic-version':'2023-06-01'}, redirect:'error',
    }));
    expect(providerHeaders(base,'secret')).toEqual({Authorization:'Bearer secret'});
  });
  it('reads only current image models, with an explicit built-in fallback and no credential sent to the documentation site', async () => {
    const base = 'https://image.novelai.net';
    const html = '<h2>Current</h2><h3><a>NovelAI Diffusion V5 Full</a></h3>' +
      '<h3>NovelAI Diffusion V4.5 Curated</h3><h2>Retired</h2><h3>NovelAI Diffusion Anime V3</h3>';
    expect(publishedModels(html)).toEqual(['nai-diffusion-5-full',v5Medium,'nai-diffusion-4-5-curated']);
    const fetch = vi.fn().mockResolvedValueOnce(new Response(html)).mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch',fetch);
    expect((await artModels('novelai',base,'secret')).source).toBe('official');
    const fallback = await artModels('novelai',base,'secret');
    expect(fallback.source).toBe('builtin');
    expect(fallback.models).toContain('nai-diffusion-5-curated');
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('secret');
    expect(fetch.mock.calls.every(([url]) => url === 'https://docs.novelai.net/en/image/models/')).toBe(true);
  });
  it('checks the custom launch port, ignores unrelated servers and never sends a prompt', async () => {
    vi.stubEnv('COMFYUI_URL','https://unrelated.invalid/');
    const fetch = vi.fn(async (url:string) => Response.json({
      system: url.includes(':19731/') ? {comfyui_version:'demo'} : {version:1},
    }));
    vi.stubGlobal('fetch',fetch);
    const result = await discoverComfy(undefined,['19731','19731','abc','70000']);
    expect(result.urls).toEqual(['http://127.0.0.1:19731']);
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [url] of fetch.mock.calls) expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/system_stats$/);
    expect((await discoverComfy(undefined,[])).urls).toEqual([]);
  });
});

describe('NovelAI text to image', () => {
  function settings(model: string) {
    return { novelai: { model, prefix:'',suffix:'',negative:'logo', width:832,height:1216,seed:0,
      steps:24, promptGuidance:6, promptGuidanceRescale:0.3, sampler:'DPM++ 2M',noiseSchedule:'exponential',
      addQualityTags:true, lightQuality:true, decrisper:true, furry:true } } as ArtSettings;
  }
  it('uses structured V5 prompts and honors the selected sampler and fixed seed, including zero', () => {
    const s=settings('nai-diffusion-5-curated');
    const style=artPrompt(s,'novelai','empty station');
    expect(style.prompt).toMatch(/^fur dataset, empty station, very aesthetic, amazing quality, no text$/);
    expect(novelRequest(s.novelai,style)).toMatchObject({model:s.novelai.model,input:style.prompt,parameters:{
      params_version:4,seed:0,steps:24,sampler:'k_dpmpp_2m',noise_schedule:'exponential',
      qualityPresetId:'light',v4_prompt:{caption:{base_caption:style.prompt}},v4_negative_prompt:{caption:{base_caption:'logo'}},
    }});
  });
  it('enforces Medium restrictions in the actual job without losing High preferences', () => {
    const s=settings(v5Medium);
    const style=artPrompt(s,'novelai','empty station');
    const medium=novelRequest(s.novelai,{...style, negative:'keep this private'});
    expect(medium.parameters).toMatchObject({params_version:4,steps:14,cfg_rescale:0,sampler:'k_euler_ancestral',negative_prompt:''});
    expect(JSON.stringify(medium)).not.toContain('keep this private');
    expect(s.novelai).toMatchObject({steps:24,negative:'logo',promptGuidanceRescale:0.3});
  });
  it('preserves V4 prompt structure and never injects a V3 quality preset for custom models', () => {
    const v4=settings('nai-diffusion-4-5-full');
    const style=artPrompt(v4,'novelai','empty station');
    expect(style.prompt).toMatch(/^empty station, location/);
    expect(novelRequest(v4.novelai,style).parameters).toMatchObject({params_version:3,v4_prompt:{caption:{base_caption:style.prompt}}});
    expect(artPrompt(settings('demo-gateway-model'),'novelai','empty station').prompt).toBe('empty station');
  });
});
