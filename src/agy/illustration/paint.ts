// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs/promises';
import { artPrompt, type ArtSettings, type ComfyUse, type Painter } from '../../core/floor-art.js';
import { extractZipBufferSafe } from '../../core/ext-installer.js';
import { novelRequest } from './novelai.js';
import { renderComfy } from './comfy/render.js';

const maxBytes = 48 * 1024 * 1024;
const maxPixels = 24_000_000;
class PaintError extends Error {}

async function requestImage(baseUrl: string, key: string, job: ReturnType<typeof novelRequest>) {
  const url = new URL(baseUrl);
  if (url.pathname === '/') url.pathname = '/ai/generate-image';
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(150_000),
      headers:{ Authorization:'Bearer ' + key.trim().replace(/^bearer\s+/i,''),
        Accept:'application/zip, image/*', 'Content-Type':'application/json' },
      body: JSON.stringify(job),
    });
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      const reasons:Record<number,string> = {401:'密钥无效',403:'账号无此模型权限',402:'账户额度不足',429:'请求过于频繁'};
      throw new PaintError('NovelAI 生成失败（' + response.status + '），' +
        (reasons[response.status] || '请检查接口地址、模型和生成参数') + '。');
    }
    const parts: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > maxBytes) throw new PaintError('图片响应超过 48 MB。');
      parts.push(chunk);
    }
    const raw = Buffer.concat(parts);
    if (raw[0] !== 0x50 || raw[1] !== 0x4b) return raw;
    // Keep images in memory. Ignore every archive path when writing to disk.
    try {
      const first = extractZipBufferSafe(raw,{ maxTotalBytes:maxBytes, maxFiles:32 })
        .find(item => /\.(?:jpe?g|webp|png)$/i.test(item.relPath));
      if (first) return first.data;
    } catch { /* Never forward arbitrary filenames or backend diagnostics. */ }
    throw new PaintError('NovelAI 返回的压缩包里没有可用图片。');
  } catch (error) {
    if (error instanceof PaintError) throw error;
    throw new PaintError('无法连接 NovelAI，请检查地址与网络。');
  }
}

// The desktop package includes its own image decoder. Preserve original bytes
// (including prompt metadata) and create only a small JPEG for the gallery.
export async function storeIllustration(raw: Buffer, output: string) {
  if (!raw.length || raw.length > maxBytes) throw new Error('图片为空或超过 48 MB。');
  const {default: sharp} = await import('sharp');
  let thumb: Buffer;
  let width: number, height: number, ext: 'jpg' | 'png' | 'webp';
  try {
    if (!(raw.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) ||
       raw[0]===0xff && raw[1]===0xd8 && raw[2]===0xff ||
       raw.toString('ascii',0,4)==='RIFF' && raw.toString('ascii',8,12)==='WEBP')) throw new Error();
    const image = sharp(raw,{limitInputPixels:maxPixels, failOn:'error'});
    const info = await image.metadata();
    if (info.format !== 'jpeg' && info.format !== 'webp' && info.format !== 'png') throw new Error();
    width = info.width; height = info.height;
    ext = info.format === 'jpeg' ? 'jpg' : info.format;
    thumb = await image.resize({ width:320, height:420, fit:'inside', withoutEnlargement:true })
      .jpeg({ quality:85, optimiseCoding:true }).toBuffer();
  } catch {
    throw new Error('不支持的图像格式或尺寸，请检查出图结果。');
  }
  const file = output + '.' + ext;
  await fs.writeFile(file,raw,{flag:'wx'});
  try { await fs.writeFile(output + '.thumb.jpg',thumb,{flag:'wx'}); }
  catch (error) { await fs.unlink(file).catch(()=>{}); throw error; }
  return {width,height,ext};
}

export async function paint(settings: ArtSettings, painter: Painter, key: string, tags: string, output: string,
    use: ComfyUse = 'illustration') {
  if (painter === 'novelai' && !key) throw new Error('请先在「生图设置」中配置 NovelAI 密钥。');
  if (!tags.trim() || /[<>]|\$\s*\{/.test(tags)) throw new Error('请输入画面 Tag，去掉未解析的角色占位符与模型标记。');
  const style = artPrompt(settings, painter, tags);
  if (painter === 'comfyui') {
    const {image, ...details} = await renderComfy(settings, use, style);
    return {...await storeIllustration(image,output), ...details};
  }
  const job = novelRequest(settings.novelai,style);
  const image = await requestImage(settings.novelai.baseUrl,key,job);
  return {...await storeIllustration(image,output), model: job.model, prompt:job.input,
    negative:job.parameters.negative_prompt, seed:String(job.parameters.seed)};
}
