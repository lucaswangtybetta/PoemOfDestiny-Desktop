// A local ComfyUI stand-in with an editor graph and a separate API graph.
// Both use node numbers unrelated to any development machine's workflows.
import http from 'node:http';
import { once } from 'node:events';

const types = {
  CheckpointLoaderSimple: { ckpt_name: ['COMBO', { options: ['test.safetensors'] }] },
  CLIPTextEncode: { text: ['STRING'], clip: ['CLIP'] },
  KSampler: { model: ['MODEL'], seed: ['INT', { control_after_generate: true }], steps: ['INT'],
    cfg: ['FLOAT'], sampler_name: [['euler']], scheduler: [['simple']], positive: ['CONDITIONING'],
    negative: ['CONDITIONING'], latent_image: ['LATENT'], denoise: ['FLOAT'] },
  EmptyLatentImage: { width: ['INT'], height: ['INT'], batch_size: ['INT'] },
  VAEDecode: { samples: ['LATENT'], vae: ['VAE'] },
  SaveImage: { images: ['IMAGE'], filename_prefix: ['STRING'] },
  PreviewImage: { images: ['IMAGE'] },
  ConditioningZeroOut: { conditioning: ['CONDITIONING'] },
  ImageScaleBy: { image: ['IMAGE'], upscale_method: [['lanczos']], scale_by: ['FLOAT'] },
};
const socket = (name, link) => ({ name, link });
function editor() {
  return {
    nodes: [
      { id: 26, type: 'CheckpointLoaderSimple', widgets_values: ['test.safetensors'] },
      { id: 28, type: 'CLIPTextEncode', inputs: [socket('clip', 3)], widgets_values: ['private-negative'] },
      { id: 31, type: 'CLIPTextEncode', inputs: [socket('clip', 4)], widgets_values: ['private-original'] },
      { id: 46, type: 'EmptyLatentImage', widgets_values: [704, 448, 1] },
      { id: 55, type: 'KSampler', inputs: [socket('model', 1), socket('negative', 7), socket('positive', 6),
        socket('latent_image', 2)], widgets_values: [186, 'fixed', 22, 6, 'euler', 'simple', 0.9] },
      { id: 78, type: 'VAEDecode', inputs: [socket('samples', 8), socket('vae', 9)] },
      { id: 83, type: 'SaveImage', title: '原图', inputs: [socket('images', 10)], widgets_values: ['my-pictures'] },
      { id: 92, type: 'ImageScaleBy', inputs: [socket('image', 11)], widgets_values: ['lanczos', 2] },
      { id: 99, type: 'SaveImage', title: '放大图', inputs: [socket('images', 12)], widgets_values: ['my-upscaled'] },
    ],
    links: [[1, 26, 0, 55, 0], [2, 46, 0, 55, 3], [3, 26, 1, 28, 0], [4, 26, 1, 31, 0],
      [6, 31, 0, 55, 2], [7, 28, 0, 55, 1], [8, 55, 0, 78, 0], [9, 26, 2, 78, 1],
      [10, 78, 0, 83, 0], [11, 78, 0, 92, 0], [12, 92, 0, 99, 0]],
  };
}

function portrait() {
  return {
    108: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'test.safetensors' } },
    112: { class_type: 'CLIPTextEncode', inputs: { clip: ['108', 1], text: 'private-portrait' } },
    115: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['112', 0] } },
    116: { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
    141: { class_type: 'KSampler', inputs: { positive: ['112', 0], negative: ['115', 0], model: ['108', 0],
      seed: 324, steps: 12, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1, latent_image: ['116', 0] } },
    144: { class_type: 'VAEDecode', inputs: { samples: ['141', 0], vae: ['108', 2] } },
    170: { class_type: 'PreviewImage', inputs: { images: ['144', 0] } },
  };
}

export async function fakeComfy() {
  const files = {
    '插图/海风.json': editor(),
    '人物小像.json': portrait(),
    '短片.json': { nodes: [{ id: 1, type: 'SaveVideo' }], links: [] },
    '无法识别.json': { invalid: true },
  };
  const requests = [];
  const prompts = [];
  const config = { useV2: false, wrongFile: false, wrongOutput: false, jobError: false };
  const server = http.createServer(async (req, res) => {
    requests.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const url = new URL(req.url, 'http://localhost');
    const route = decodeURIComponent(url.pathname);
    function json(data, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    if (route === '/system_stats') return json({ system: { comfyui_version: 'fixture' } });
    if (route === '/userdata') return config.useV2 ? json({}, 404) : json(Object.keys(files).map(path => ({ path })));
    if (route === '/v2/userdata') return json(Object.keys(files).map(name => ({ path: 'workflows/' + name, type: 'file' })));
    if (route.startsWith('/userdata/workflows/')) {
      const doc = files[route.slice('/userdata/workflows/'.length)];
      return doc ? json(doc) : json({}, 404);
    }
    if (route.startsWith('/object_info/')) {
      const type = route.slice(13);
      return json(types[type] ? { [type]: { input: { required: types[type] } } } : {});
    }
    if (route === '/prompt' && req.method === 'POST') {
      const parts = [];
      for await (const part of req) parts.push(part);
      prompts.push(JSON.parse(Buffer.concat(parts).toString('utf8')).prompt);
      return json({ prompt_id: 'fake-' + prompts.length });
    }
    if (route.startsWith('/history/')) {
      const id = route.slice('/history/'.length);
      const graph = prompts[Number(id.split('-').at(-1)) - 1];
      const outputs = {};
      for (const [key, node] of Object.entries(graph)) {
        if (!['SaveImage', 'PreviewImage'].includes(node.class_type)) continue;
        const preview = node.class_type === 'PreviewImage';
        const prefix = node.inputs.filename_prefix?.split('/').pop();
        outputs[config.wrongOutput ? 'other' : key] = { images: [{
          type: preview ? 'temp' : 'output', subfolder: preview ? '' : 'PoemOfDestiny',
          filename: config.wrongFile ? '../another.png' : (preview ? 'test_temp' : prefix) + '_00001_.png',
        }] };
      }
      return json({ [id]: { outputs, status: { completed: true, status_str: config.jobError ? 'error' : 'success' } } });
    }
    if (route === '/view') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    }
    json({}, 404);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    files, prompts, requests, config,
    close: () => { server.close(); server.closeAllConnections(); },
  };
}
