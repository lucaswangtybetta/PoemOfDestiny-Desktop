import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeComfy } from './fixtures/comfy-server.mjs';
import type { ArtSettings, ComfySelection } from '../src/core/floor-art.js';
import { artConfig, settingsSchema, workflowPath } from '../src/agy/illustration/settings.js';
import { ComfyClient, listWorkflows } from '../src/agy/illustration/comfy/client.js';
import { inspectWorkflow, prepareWorkflow } from '../src/agy/illustration/comfy/workflow.js';
import { renderComfy } from '../src/agy/illustration/comfy/render.js';
import { compile, dependencies, parseWorkflow } from '../src/agy/illustration/comfy/graph.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

let server: Awaited<ReturnType<typeof fakeComfy>>;
let settings: ArtSettings;
let root: string;
const floor = '插图/海风.json';
const avatar = '人物小像.json';
const style = { prompt: 'a lighthouse', negative: 'bad drawing' };
const tmp = fs.realpathSync(os.tmpdir());

async function selection(file = floor, output?: string): Promise<ComfySelection> {
  const info = await inspectWorkflow(server.url, file, output);
  expect(info.issues).toEqual([]);
  return { path: file, revision: info.revision, positive: info.texts.find(t => t.role === 'positive')!.id,
    output: info.output, merge: 'replace', seed: 'workflow' };
}

beforeEach(async () => {
  server = await fakeComfy();
  root = fs.mkdtempSync(path.join(tmp, 'comfy-reader-'));
  vi.stubEnv('TAVERN_ART_ROOT', root);
  settings = artConfig(root).profile.settings;
  settings.comfyUrl = server.url;
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (path.dirname(fs.realpathSync(root)) === tmp) fs.rmSync(root, { recursive: true, force: true });
});

describe('local workflow discovery', () => {
  it.each([true, false])('filters video, invalid files and preserves nested names with v2 = %s', async useV2 => {
    server.config.useV2 = useV2;
    const list = await listWorkflows(server.url, false);
    expect(list).toMatchObject({ total: 4, skipped: 1, url: server.url });
    expect(list.files.map(f => f.path)).toEqual(expect.arrayContaining([floor, avatar]));
    expect(list.files).toHaveLength(2);
    expect(list.files.find(f => f.path === floor)?.outputs).toBe(2);
    const editor = await inspectWorkflow(server.url, floor);
    expect(editor).toMatchObject({ format: 'editor', models: 1, seeds: 1, output: '83', issues: [] });
    expect(editor.texts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: '31.text', role: 'positive' }),
      expect.objectContaining({ id: '28.text', role: 'negative' }),
    ]));
    const api = await inspectWorkflow(server.url, avatar);
    expect(api).toMatchObject({ format: 'api', output: '170', issues: [] });
    expect(api.texts).toMatchObject([{ id: '112.text', role: 'positive' }]);
    expect(JSON.stringify({ list, editor, api })).not.toMatch(/private-|widgets_values|filename_prefix|test\.safetensors/);
    expect(server.requests.every(r => r.method === 'GET' && !r.auth)).toBe(true);
  });

  it('accepts only local endpoints and relative JSON library paths', () => {
    for (const url of ['https://external.org', 'http://localhost:8000/path', 'http://a:b@127.0.0.1', 'http://localhost?key=1'])
      expect(() => new ComfyClient(url)).toThrow(/本机/);
    for (const file of ['../photo.json', 'C:/photo.json', 'x/../secret.json', '%2e%2e/a.json', 'x\\y.json', '/a.json', 'x.json#p', 'x.js'])
      expect(workflowPath.safeParse(file).success).toBe(false);
    expect(workflowPath.safeParse('插图/人物 01.json').success).toBe(true);
    expect(settingsSchema.safeParse({ ...settings, painter: 'krea' }).success).toBe(false);
  });

  it('only tries the desktop fallback during initial discovery, never at render time', async () => {
    const request = vi.fn(async (url: string) => {
      if (url.startsWith('http://127.0.0.1:8188/')) throw new Error('offline');
      if (url.endsWith('system_stats')) return Response.json({ system: {} });
      return Response.json([]);
    });
    vi.stubGlobal('fetch', request);
    const url = 'http://127.0.0.1:8188';
    await expect(listWorkflows(url, false)).rejects.toThrow(/无法连接/);
    expect(request).toHaveBeenCalledTimes(1);
    expect((await listWorkflows(url, true)).url).toBe('http://127.0.0.1:8000');
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('reports missing models and missing nodes before submitting', async () => {
    server.files[floor].nodes[0].widgets_values = ['missing.safetensors'];
    server.files[floor].nodes[5].type = 'MissingDecoder';
    const result = await inspectWorkflow(server.url, floor);
    expect(result.issues.join(' ')).toMatch(/missing\.safetensors/);
    expect(result.issues.join(' ')).toMatch(/MissingDecoder/);
    expect(server.prompts).toHaveLength(0);
  });
});

describe('selected output, prompt and image', () => {
  it('sends the selected branch, keeps the workflow file intact and delegates avatar to the floor by default', async () => {
    const original = JSON.stringify(server.files);
    const target = await selection();
    settings.comfyui.illustration = target;
    const image = await renderComfy(settings, 'avatar', style);
    expect(image).toMatchObject({ seed: '186', prompt: style.prompt, negative: '', model: '插图/海风 · #83' });
    expect(image.image[0]).toBe(137);
    const [graph] = server.prompts;
    expect(graph[31].inputs.text).toBe(style.prompt);
    expect(graph[28].inputs.text).toBe('private-negative');
    expect(graph[55].inputs).toMatchObject({ seed: 186, steps: 22, cfg: 6, scheduler: 'simple', sampler_name: 'euler', denoise: 0.9 });
    expect(graph[83].inputs.filename_prefix).toMatch(/^PoemOfDestiny\/[\da-f-]{36}$/);
    expect(graph[99]).toBeUndefined();
    expect(graph[92]).toBeUndefined();
    expect(JSON.stringify(server.files)).toBe(original);
  });

  it('honors independent portrait, negative input, two merge modes, preview output and a saved profile', async () => {
    settings.comfyui.illustration = { ...await selection(floor, '99'), negative: '28.text', merge: 'append' };
    settings.comfyui.avatar = { ...await selection(avatar), merge: 'prepend' };
    artConfig(root, { settings, keys: { planner: 'not-for-comfy', novelai: 'separate' } });
    const saved = artConfig(root).profile.settings;
    expect(saved).toEqual(settings);
    expect(JSON.stringify(saved)).not.toMatch(/private-|not-for-comfy|separate/);
    await renderComfy(saved, 'illustration', style);
    await renderComfy(saved, 'avatar', style);
    const [picture, portrait] = server.prompts;
    expect(picture[31].inputs.text).toBe('private-original\na lighthouse');
    expect(picture[28].inputs.text).toBe('bad drawing');
    expect(picture[99].inputs.images).toEqual(['92', 0]);
    expect(picture[83]).toBeUndefined();
    expect(portrait[112].inputs.text).toBe('a lighthouse\nprivate-portrait');
    expect(portrait[170].class_type).toBe('PreviewImage');
    expect(portrait[99]).toBeUndefined();
    expect(server.requests.some(req => req.auth)).toBe(false);
    expect(server.requests.at(-1).url).toContain('type=temp');
  });

  it('does not guess or fall back after a missing selection, changed file or changed input', async () => {
    await expect(renderComfy(settings, 'illustration', style)).rejects.toThrow(/选择本机/);
    expect(server.requests).toHaveLength(0);
    const target = await selection();
    settings.comfyui.illustration = { ...target, positive: '55.steps' };
    await expect(renderComfy(settings, 'illustration', style)).rejects.toThrow(/提示词节点/);
    settings.comfyui.illustration = { ...target, output: '46' };
    await expect(renderComfy(settings, 'illustration', style)).rejects.toThrow(/输出已变化/);
    settings.comfyui.illustration = target;
    server.files[floor].nodes[0].widgets_values = ['changed.safetensors'];
    await expect(renderComfy(settings, 'illustration', style)).rejects.toThrow(/重新检测/);
    delete server.files[floor];
    await expect(renderComfy(settings, 'illustration', style)).rejects.toThrow(/重新检测/);
    expect(server.prompts).toHaveLength(0);
  });

  it.each(['wrongFile', 'wrongOutput', 'jobError'] as const)('rejects %s without downloading other assets', async issue => {
    settings.comfyui.illustration = await selection();
    server.config[issue] = true;
    await expect(renderComfy(settings, 'illustration', style)).rejects.toThrow(/不匹配|没有生成|运行失败/);
    expect(server.requests.some(r => r.url.startsWith('/view'))).toBe(false);
  });

  it('leaves a connected seed untouched and skips its serialized control in editor JSON', async () => {
    const doc = server.files[floor];
    doc.nodes.push({ id: 450, type: 'SeedInput', widgets_values: [13] });
    doc.nodes[4].inputs.push({ name: 'seed', widget: { name: 'seed' }, link: 200 });
    doc.links.push([200, 450, 0, 55, 0]);
    const nodes = dependencies({ ...parseWorkflow(doc), revision: '', path: floor }, '83');
    const info = await new ComfyClient(server.url).metadata([...nodes.values()].map(n => n.type));
    info.set('SeedInput', { input: { required: { number: ['INT'] } } });
    const result = compile(nodes, info);
    expect(result.issues).toEqual([]);
    expect(result.seeds).toEqual([]);
    expect(result.prompt[55].inputs).toMatchObject({ seed: ['450', 0], steps: 22, denoise: 0.9 });
  });

  it('applies numeric seed controls without writing the original graph', async () => {
    server.files[floor].nodes[4].widgets_values[1] = 'increment';
    const target = await selection();
    const client = new ComfyClient(server.url);
    expect((await prepareWorkflow(client, target, style)).seed).toBe('186');
    expect((await prepareWorkflow(client, target, style)).seed).toBe('187');
    expect((await prepareWorkflow(client, { ...target, seed: 'fixed' }, style)).seed).toBe('186');
    expect(server.files[floor].nodes[4].widgets_values[0]).toBe(186);
  });
});
