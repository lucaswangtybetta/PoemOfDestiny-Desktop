import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

// Like the source PNG and preset, these versioned dependencies stay in the
// owner's private build folder. Regular source builds keep their online loaders.
const files = {
  atlasData: ['atlas-data-1.2.2.gz','8fca24bd7038cbe10729a2f7340d357446b62e7ab7feb22117f2757d540f3fba'],
  atlasPortraits: ['atlas-portraits-1.2.2.gz','fce9523ed91a59bc384a535f11f467b207133fc61f0aad26aa40e3d43d8040d2'],
  assistant: ['assistant-3.24.1.gz', '99720d85e12350bbb782e7cabeda5588dda681653b48ef46b2fd42a28284e39b'],
  automation: ['automation-1.2.2.gz', 'dfa489933a27e57a6857d5fd4f89eec37300670c9657c3a85a0675aeff8fe4fd'],
  creator: ['creator-1.2.2.gz', 'cf6153d2c7022cc4096e78c01afbf993c0c87ef12ef871a7d1cd9adda9b9ca4a'],
  creatorData: ['creator-data-1.2.2.gz', '22d3e26f2d78b18fd772f1cf40284a86e647454241e0f1fdb68a7a4421872f44'],
  geography: ['geography-1.2.2.gz', 'cf1c8a5f7ea42dbdaae44b69cfa1a5459d313712ab8dadaa1f1e1edbfe7f021d'],
  home: ['home-1.2.2.gz', '98cd94adf354d2452cf04b6806c8f7a0a1942a72c2bad98db5ce226fd40bdfcf'],
  homeData: ['home-data-1.2.2.gz', '8c523d85a627e6252647b6c798ccbd8c78d08f0fa34995717464aacc543ae924'],
  schema: ['schema-1.2.2.gz', '604199b9eaa245bec13d1a060cd9743b35ab7ffb55aa3e48a60343ad306a16c6'],
};

export function localEntries(required = false) {
  const entries = {};
  for (const [key, [name, hash]] of Object.entries(files)) {
    const file = new URL('../packaging/private/embedded/' + name, import.meta.url);
    if (!required && !fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file);
    if (createHash('sha256').update(gunzipSync(bytes)).digest('hex') !== hash)
      throw Error('本地资源版本不匹配 ' + name);
    entries[key] = bytes.toString('base64');
  }
  // The public build works without any of the optional content files.
  const atlas = new URL('../src/ui/reader/status-atlas/panel.gz', import.meta.url);
  if (fs.existsSync(atlas)) entries.statusPanel = fs.readFileSync(atlas).toString('base64');
  const cover = new URL('../src/ui/reader/welcome/astalia-cover.webp', import.meta.url);
  if (fs.existsSync(cover) && ['mp4', 'vtt'].every(ext =>
    fs.existsSync(new URL('../plugin/assets/welcome/astalia.' + ext, import.meta.url)))) {
    entries.movieCover = fs.readFileSync(cover).toString('base64');
  }
  return entries;
}
