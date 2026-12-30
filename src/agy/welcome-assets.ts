import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Release bundles put shared modules one level deeper in dist/agy/chunks.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, path.basename(here) === 'chunks' ? '../../..' : '../..');
const assets = path.join(root, fs.existsSync(path.join(root, 'plugin/assets/welcome')) ? 'plugin/assets/welcome' : 'assets/welcome');

export const assetFile = (movie:boolean)=>path.join(assets, movie ? 'astalia.mp4' : 'astalia.vtt');
