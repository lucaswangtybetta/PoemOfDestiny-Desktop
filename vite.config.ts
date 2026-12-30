// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';
import fs from 'node:fs/promises';
import { build } from 'esbuild';
import { localEntries } from './scripts/local-entries.mjs';

async function mapNavigation() {
  const nav: Record<string,Record<string,string>> = {};
  for (const button of ['zoomIn','zoomOut','home','fullpage']) {
    nav[button] = {};
    for (const [state,suffix] of Object.entries({REST:'rest',GROUP:'grouphover',HOVER:'hover',DOWN:'pressed'})) {
      const file = button.toLowerCase() + '_' + suffix + '.png';
      const png = await fs.readFile(path.join('node_modules/openseadragon/build/openseadragon/images',file));
      nav[button][state] = 'data:image/png;base64,' + png.toString('base64');
    }
  }
  return nav;
}

// An Antigravity panel can give every srcdoc a different opaque origin.
// Build the small entry points it needs in those documents from the same
// modules as the reader, without a second server or CDN script loader.
async function frameSources() {
  const result = await build({
    entryPoints: ['helper', 'card', 'opening', 'vendor'].map(name => 'src/ui/compat/embedded/' + name + '.ts'),
    outdir: 'embedded', write: false, bundle: true, minify: true, format: 'iife',
    target: 'es2022', loader: { '.css': 'empty' }, legalComments: 'inline',
    plugins: [{ name: 'frame-text', setup(builder) {
      builder.onResolve({filter: /\?raw$/}, args => ({
        path: path.resolve(args.resolveDir, args.path.slice(0,-4)), namespace: 'frame-text',
      }));
      builder.onLoad({filter: /.*/, namespace: 'frame-text'}, async args => ({
        contents: await fs.readFile(args.path,'utf8'), loader: 'text',
      }));
    }}],
  });
  return Object.fromEntries(result.outputFiles.map(file => [path.basename(file.path,'.js'), file.text]));
}

export default defineConfig(async () => ({
  root: path.resolve(__dirname, 'src/ui'),
  define: { __POD_FRAMES__: JSON.stringify(await frameSources()), __POD_ENTRIES__: JSON.stringify(localEntries()),
    __POD_MAP_NAV__: JSON.stringify(await mapNavigation()) },
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: path.resolve(__dirname, 'dist/ui'),
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
  },
}));
