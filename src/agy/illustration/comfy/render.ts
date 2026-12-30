import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { ArtSettings, ComfyUse } from '../../../core/floor-art.js';
import { ComfyClient } from './client.js';
import { prepareWorkflow } from './workflow.js';

const folder = 'PoemOfDestiny';

export async function renderComfy(settings: ArtSettings, use: ComfyUse, style: { prompt: string; negative: string }) {
  const selection = settings.comfyui[use] ?? settings.comfyui.illustration;
  if (!selection) throw new Error('请先在「生图设置 → 出图渠道」检测并选择本机 ComfyUI 工作流，保存后再出图。');
  const client = new ComfyClient(settings.comfyUrl);
  const { graph, output, ...details } = await prepareWorkflow(client, selection, style);
  const job = randomUUID();
  const saving = graph[output].class_type === 'SaveImage';
  if (saving) graph[output].inputs.filename_prefix = folder + '/' + job;
  const id = await client.submit(graph);
  const deadline = Date.now() + 900000;
  while (Date.now() < deadline) {
    const row = await client.history(id);
    if (row?.status?.status_str === 'error') throw new Error('ComfyUI 运行失败，请检查节点、模型和显存。');
    const item = row?.outputs?.[output]?.images?.[0];
    if (item) {
      const { type, subfolder, filename } = item;
      const valid = typeof filename === 'string' && (saving
        ? type === 'output' && subfolder === folder && filename.startsWith(job + '_') && /^_[\d_]+\.png$/.test(filename.slice(job.length))
        : type === 'temp' && subfolder === '' && /^[\w-]+\.png$/i.test(filename));
      if (!valid) throw new Error('ComfyUI 返回的图片与本轮任务不匹配。');
      const image = await client.image({ filename, subfolder, type });
      if (!image.subarray(0, 16).equals(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')) ||
          !image.subarray(-8).equals(Buffer.from('49454e44ae426082', 'hex'))) throw new Error('ComfyUI 返回的 PNG 文件不完整。');
      return { image, ...details };
    }
    if (row?.status?.completed) throw new Error('所选输出没有生成图片，请检查工作流的输出节点。');
    await delay(1500);
  }
  throw new Error('ComfyUI 等待超过 15 分钟，请检查队列。');
}
