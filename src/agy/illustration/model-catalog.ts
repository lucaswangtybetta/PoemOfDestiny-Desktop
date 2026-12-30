import { modelName } from '../../core/api-services.js';
import { isNovelOfficial, novelModels, novelModelIds, type ArtModels } from '../../core/novelai.js';
import { modelIds, providerHeaders } from '../api-services.js';
import { modelEndpoint } from './planner.js';

// The public /oa/v1/models catalog is for text. Read the Current section
// of NovelAI's image model page instead. Never send the account key there.
export function publishedModels(html: string) {
  const headings = [...html.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)]
    .map(([, s]) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  const start = headings.indexOf('Current');
  const end = headings.indexOf('Retired');
  if (start < 0 || end <= start) return [];
  const titles = headings.slice(start + 1, end);
  return novelModels.filter(([, name]) => titles.includes('NovelAI Diffusion ' + name)).map(([id]) => id);
}

async function limitedText(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('读取模型失败（HTTP ' + response.status + '），请核对地址和密钥。');
  }
  const stream = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    if ((size += value.length) > 4 * 1024 * 1024) {
      await stream.cancel();
      throw new Error('返回的模型目录过大，请手动填写模型。');
    }
    chunks.push(value);
  }
}

export async function artModels(name: 'planner' | 'novelai', base: string, key: string): Promise<ArtModels> {
  if (name === 'novelai' && isNovelOfficial(base)) {
    try {
      const page = await fetch('https://docs.novelai.net/en/image/models/', {
        redirect: 'error', signal: AbortSignal.timeout(9000),
      });
      const models = publishedModels(await limitedText(page));
      if (models.length) return { models, source: 'official' };
    } catch { /* Offline, or upstream changed the catalog format. */ }
    return { models: [...novelModelIds], source: 'builtin' };
  }
  const root = name === 'novelai' ? base.replace(/\/ai\/generate-image\/?$/, '') : base;
  const response = await fetch(modelEndpoint(root, 'models'), {
    redirect: 'error', headers: providerHeaders(root, key, true), signal: AbortSignal.timeout(18000),
  }).catch(() => { throw new Error('无法连接模型接口，请检查地址或手动填写模型。'); });
  const text = await limitedText(response);
  let body: unknown;
  try { body = JSON.parse(text); }
  catch { throw new Error('接口没有返回模型目录，请检查地址或手动填写模型。'); }
  const ids = modelIds(body, key, name === 'planner' ? 160 : 120);
  const models = name === 'planner' ? [...new Set(ids.map(s => modelName(s, root)).filter(Boolean))]
    : ids.filter(id => !/inpainting/i.test(id));
  if (!models.length) throw new Error('没有读取到可用模型，请手动填写。');
  return { models, source: 'service' };
}
