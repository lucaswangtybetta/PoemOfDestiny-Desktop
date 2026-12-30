import { createHash } from 'node:crypto';
import type { ComfyLibrary } from '../../../core/floor-art.js';
import { comfyUrl, workflowPath } from '../settings.js';
import { parseWorkflow, type NodeInfo } from './graph.js';

const MB = 1024 * 1024;
const workflowLimit = 8 * MB;
const unreadable = '无法读取工作流，请确认已在 ComfyUI 中保存，并重新检测。';

export async function mapLimited<T, R>(entries: T[], run: (item: T) => Promise<R>) {
  const results: R[] = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(5, entries.length) }, async () => {
    while (index < entries.length) {
      const i = index++;
      results[i] = await run(entries[i]);
    }
  }));
  return results;
}

async function bytes(response: Response, limit: number) {
  const tooLarge = new Error('ComfyUI 返回的文件超出大小限制。');
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw tooLarge;
  }
  if (!response.body) throw new Error('ComfyUI 未返回数据。');
  const chunks: Buffer[] = [];
  const stream = response.body.getReader();
  let size = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.length;
    if (size > limit) { await stream.cancel(); throw tooLarge; }
    chunks.push(Buffer.from(value));
  }
}

function decode(raw: Buffer) {
  try { return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('ComfyUI 未返回有效的 JSON。'); }
}

// Read only the workflow library of a local instance. Never follow redirects,
// send provider credentials or use a path from an untrusted graph as a URL.
export class ComfyClient {
  readonly url: string;
  constructor(url: string) {
    if (!comfyUrl.safeParse(url).success) throw new Error('请填写本机 ComfyUI 地址，例如 http://127.0.0.1:8188。');
    this.url = new URL(url).origin;
  }

  private async request(route: string, limit: number, timeout: number, body?: string) {
    const response = await fetch(this.url + route, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(timeout),
      ...(body ? { body, headers: { 'Content-Type': 'application/json' } } : {}),
    }).catch(() => { throw new Error('无法连接本机 ComfyUI，请启动服务并检查地址和端口。'); });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('ComfyUI 请求失败（HTTP ' + response.status + '）。');
    }
    return bytes(response, limit);
  }

  async connect(discover = false) {
    const info = decode(await this.request('/system_stats', MB, discover ? 1800 : 3000));
    if (!info?.system || (discover && !info.system.comfyui_version &&
        !(info.system.python_version && Array.isArray(info.devices)))) {
      throw new Error('此地址未检测到 ComfyUI 服务，请检查端口。');
    }
  }

  async paths() {
    let entries: unknown[];
    let v2 = false;
    try {
      entries = decode(await this.request('/userdata?dir=workflows&recurse=true&full_info=true', 4 * MB, 7000));
      if (!Array.isArray(entries)) throw Error();
    } catch {
      try {
        entries = decode(await this.request('/v2/userdata?path=workflows', 4 * MB, 7000));
        if (!Array.isArray(entries)) throw Error();
        v2 = true;
      } catch { throw new Error('无法读取工作流目录。请先在 ComfyUI 中保存工作流，并检查用户目录访问权限。'); }
    }
    const files = new Set<string>();
    for (const entry of entries) {
      const raw = typeof entry === 'string' ? entry : (entry as { path?: unknown })?.path;
      if (typeof raw !== 'string') continue;
      let path = raw.replaceAll('\\', '/');
      if (v2) path = path.replace(/^workflows\//, '');
      if (workflowPath.safeParse(path).success) files.add(path);
    }
    return [...files].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  }

  async load(path: string) {
    if (!workflowPath.safeParse(path).success) throw new Error(unreadable);
    const raw = await this.request('/userdata/' + encodeURIComponent('workflows/' + path), workflowLimit, 8000)
      .catch(() => { throw new Error(unreadable); });
    const revision = createHash('sha256').update(raw).digest('hex');
    return { ...parseWorkflow(decode(raw)), path, revision };
  }

  async metadata(types: string[]) {
    const info = new Map<string, NodeInfo>();
    await mapLimited([...new Set(types)], async type => {
      if (!type || type.length > 256 || type === '.' || type === '..') return;
      const result = decode(await this.request('/object_info/' + encodeURIComponent(type), 8 * MB, 12000)
        .catch(() => { throw new Error('节点信息读取失败，请检查本机 ComfyUI 是否已就绪。'); }));
      if (result?.[type]?.input) info.set(type, result[type]);
    });
    return info;
  }

  async submit(prompt: object) {
    const result = decode(await this.request('/prompt', MB, 30000, JSON.stringify({ prompt }))
      .catch(() => { throw new Error('ComfyUI 未确认任务，请检查本机队列、节点参数和模型。'); }));
    if (typeof result?.prompt_id !== 'string' || !/^[\w-]{1,100}$/.test(result.prompt_id))
      throw new Error('ComfyUI 未返回有效的任务编号。');
    return result.prompt_id as string;
  }

  async history(id: string) {
    return decode(await this.request('/history/' + id, 16 * MB, 15000))?.[id];
  }

  image(params: { filename: string; subfolder: string; type: string }) {
    return this.request('/view?' + new URLSearchParams(params), 48 * MB, 30000);
  }
}

export async function listWorkflows(url: string, discover: boolean): Promise<ComfyLibrary> {
  let client = new ComfyClient(url);
  try { await client.connect(); }
  catch (error) {
    // ComfyUI Desktop commonly uses 8000. Only try it during explicit discovery.
    if (!discover || client.url !== 'http://127.0.0.1:8188') throw error;
    client = new ComfyClient('http://127.0.0.1:8000');
    await client.connect().catch(() => { throw error; });
  }
  const paths = await client.paths();
  let skipped = 0;
  const items = await mapLimited(paths, async path => {
    try {
      const { outputs, revision } = await client.load(path);
      return outputs.length ? [{ path, revision, outputs: outputs.length }] : [];
    } catch { skipped++; return []; }
  });
  return { url: client.url, files: items.flat(), total: paths.length, skipped };
}
