import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash,randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { rcedit } from 'rcedit';
import { packReaderAssets } from './pack-reader-assets.mjs';
import { assertNoCredential, inspectRelease } from './windows-release.mjs';
import { gunzipSync } from 'node:zlib';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
if(process.platform!=='win32'||process.arch!=='x64')throw Error('Use 64-bit Node on Windows');
process.chdir(root);
const {POD_RELEASE:version}=await import('../dist/core/pod-release.js');
const lock=fs.readFileSync('package-lock.json');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const modules=path.resolve('packaging/cache',hash(lock).slice(0,18));
const release=path.resolve('release');
const dest=path.join(release,'PoemOfDestiny-win32-x64');
// Licensed card and preset files are never required for a source checkout.
const includeContent = process.env.POD_WITH_LICENSED_CONTENT === '1';
const inputs = includeContent ? [
  ['card.png','7380f6dce4ded07cd9d64231825d5d5dad2bdbe5d3c1d57d324869098797df10'],
  ['Prime-2.4.2.json','04f414962652ad39bc6109a47e6bf4badd48add148e4afa8e281273cb312a91d'],
  ['maps/Map-2774-P.webp','12e44dcd6e049225b55ecdbab07a3163f87337cd1bf071dc3d115a96f88bb573'],
  ['maps/Map-4161-P.webp','7d49a66c81b4330576ce25cd815d648d00f087bf73d6506cec1aef7cbadb7033'],
  ['maps/Map-8322-P.webp','f502b33363ef2d2ac063065f01414ce171ddeb5bbbf9ae35bc4867881ddadc62'],
  ['maps/Map-2774-P.avif','6e5dd81f3a622f60965a0c7ad25e3749bed88bdf2c447b26b972a331a446e078'],
  ['maps/Map-4161-P.avif','9d90e459fae16e9560267672e2d19c538ef414a666cee9f73c6f19c1a37521e5'],
  ['maps/Map-8322-P.avif','283a90a23be709ec86efeb6319bd2f31d46deb1c1ccfa0dca1ee97cc3cf7360d'],
  ['maps/avatar.png','5fb9e3273ad3a3ac9b8f74e4712449c1189223e4477d4fec99e6e8e9613dc5f4'],
]: [];
for (const [name,expected] of inputs) {
  const src = path.resolve('packaging/private',name);
  if (!fs.existsSync(src) || !fs.lstatSync(src).isFile() || hash(fs.readFileSync(src)) !== expected)
    throw Error('请提供指定的原始文件，再重新打包 '+src);
}
const productName='POEM OF DESTINY';
const icon=path.resolve('plugin/assets/pod/pod.ico');
const license='packaging/node-'+process.version+'-LICENSE.txt';
if(!fs.existsSync(license))throw Error('Include the license for the bundled Node runtime: '+license);
const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
const copy=(src,dst,filter)=>{
  fs.mkdirSync(path.dirname(dst),{recursive:true});
  fs.cpSync(src,dst,{recursive:true,force:false,errorOnExist:true,filter});
};
const write=(file,obj)=>fs.writeFileSync(file,JSON.stringify(obj,null,2)+'\n','utf8');
fs.mkdirSync(release,{recursive:true});
const stage=fs.mkdtempSync(path.join(release,'stage-'));
const app=path.join(stage,'resources','app');
const node=path.join(app,'runtime','node.exe');
const executable=path.join(stage,'PoemOfDestiny.exe');
const marker='pod-release.json';
if(!fs.existsSync(path.join(modules,'ready.json'))){
  fs.mkdirSync(modules,{recursive:true});
  for(const file of ['package.json','package-lock.json'])fs.copyFileSync(file,path.join(modules,file));
  const cli=process.env.npm_execpath||path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
  const args=[cli,'ci','--omit=dev','--include=optional','--ignore-scripts','--no-audit','--no-fund','--bin-links=false'];
  try {execFileSync(process.execPath,[...args,'--offline'],{cwd:modules,stdio:'inherit',windowsHide:true});}
  catch {execFileSync(process.execPath,args,{cwd:modules,stdio:'inherit',windowsHide:true});}
  write(path.join(modules,'ready.json'),{lock:hash(lock)});
}
console.log('Staging desktop, Node, dependencies and', includeContent ? 'licensed content' : 'the example story');
const engine=path.resolve('node_modules/electron/dist');
for(const name of fs.readdirSync(engine)){
  if (name==='resources'||name==='electron.exe') continue;
  copy(path.join(engine,name),path.join(stage,name));
}
copy(path.join(engine,'electron.exe'),executable);
await rcedit(executable,{
  icon,'version-string':{ProductName:productName,FileDescription:'命定之诗 · '+productName,
    InternalName:'PoemOfDestiny',OriginalFilename:'PoemOfDestiny.exe',CompanyName:'Poem of Destiny'},
  'file-version':version.replace('-preview.','.'),'product-version':version.replace('-preview.','.'),
});
copy(process.execPath,node);
copy(license,path.join(app,'runtime','LICENSE.txt'));
packReaderAssets({app,engine,license,copy});
copy(path.join(modules,'node_modules'),path.join(app,'node_modules'));
for(const folder of ['agy','core','pod'])copy('dist/'+folder,path.join(app,'dist',folder),
  file=>fs.statSync(file).isDirectory()||/\.(js|json)$/.test(file));
const html=fs.readFileSync('dist/ui/index.html','utf8');
const { localEntries } = await import('./local-entries.mjs');
const entries = localEntries(includeContent);
for (const [key, data] of Object.entries(entries)) {
  if (!html.includes(data)) throw Error('缺少打包资源 ' + key + '，请重新构建界面。');
}
const embedded = 'packaging/private/embedded';
for (const file of (fs.existsSync(embedded) ? fs.readdirSync(embedded) : []).filter(name => name.endsWith('.gz'))) {
  assertNoCredential(gunzipSync(fs.readFileSync(path.join('packaging/private/embedded',file))).toString('utf8'),file);
}
const atlas = entries.statusPanel;
if (!html.includes('story_app_get_writer_trace') || !html.includes('pod-trace-open') ||
    !fs.readFileSync('dist/pod/antigravity-cli.js','utf8').includes('openWriterContext'))
  throw Error('缺少反重力分段收发组件，请重新构建桌面版。');
if(!html.includes('pod_panel_status') || !html.includes('antigravityOnline') || !html.includes('status-phone-tools') || !html.includes('status-floor-toggle') ||
    (atlas && (!html.includes('STAR_ATLAS_V2') || !html.includes(atlas))) || !html.includes('art-draw-all'))
  throw Error('缺少星轨秘典、手机楼层选择或生图操作。请重新构建阅读器。');
copy('dist/ui/index.html',path.join(app,'dist/ui/index.html'));
for (const [name, license] of [['openseadragon','LICENSE.txt'],['json5','LICENSE.md'],['klona','license']])
  copy(path.join('node_modules',name,license),path.join(app,'licenses',name+'.txt'));
for (const [name] of inputs) copy(path.join('packaging/private',name),path.join(app,'builtin',name));
for(const file of ['desktop/main.cjs','desktop/codex.cjs','desktop/antigravity.cjs','desktop/plugin-request.cjs',
    'desktop/preload.cjs','LICENSE','使用说明.txt',
    'connectors/antigravity/plugin.json','connectors/antigravity/skills/pod/SKILL.md',
    'connectors/codex/plugin.json','connectors/codex/marketplace.json','connectors/codex/skills/pod/SKILL.md',
    'lib/proxy-fetch.mjs','lib/proxy-detect.mjs','lib/pod-writer-hook.mjs'])copy(file,path.join(app,file));
for(const file of ['pod/pod.svg','pod/pod.ico','pod/pod-32.png','pod/pod-180.png','pod/pod-192.png','pod/pod-512.png',
  ...(entries.movieCover ? ['welcome/astalia.mp4','welcome/astalia.vtt'] : [])])copy(path.join('plugin/assets',file),path.join(app,'plugin/assets',file));
copy('plugin/assets/pod/pod.svg',path.join(app,'plugin/assets/logo.svg'));
copy('使用说明.txt',path.join(stage,'使用说明.txt'));
write(path.join(app,'package.json'),{name:pkg.name,productName,description:pkg.description,version,type:'module',
  private:true,main:'desktop/main.cjs',license:pkg.license,dependencies:pkg.dependencies});
const detail={product:'poem-of-destiny',version,platform:'win32-x64',runtime:process.version,
  electron:pkg.devDependencies.electron,created:new Date().toISOString(),sourceLock:hash(lock)};
write(path.join(stage,marker),detail);
const emptyPath=[process.env.SystemRoot,path.join(process.env.SystemRoot,'System32')].join(';');
execFileSync(node,['--input-type=module','-e',
  "import sharp from 'sharp';import './dist/pod/client.js';import './dist/agy/illustration/paint.js';"+
  (includeContent ? "import {readBuiltin} from './dist/pod/builtin.js';const {card,preset}=readBuiltin();"+
  "if(card.embeddedLorebook.entries.length!==559||preset.prompts.length!==112||!card.regexScripts.length||!preset.regexScripts.length)throw Error('Incomplete game resources');"+
  "console.log('Built-in',card.name,card.embeddedLorebook.entries.length,preset.name,preset.prompts.length);" : "import './dist/pod/starter.js';")+
  "import './dist/pod/library.js';const info=await sharp('plugin/assets/pod/pod-512.png').metadata();if(info.width!==512)throw Error('image');"
],{cwd:app,windowsHide:true,stdio:'inherit',env:{...process.env,Path:emptyPath,NODE_PATH:'',NODE_OPTIONS:''}});
if (includeContent) {
  const {readBuiltin}=await import('../dist/pod/builtin.js');
  assertNoCredential(JSON.stringify(readBuiltin(path.join(app,'builtin'))),'built-in card and preset');
}
const files=inspectRelease(stage);
const bytes=files.filter(i=>i.isFile()).reduce((sum,i)=>sum+fs.statSync(path.join(i.parentPath,i.name)).size,0);
if(fs.existsSync(dest)){
  const previous=JSON.parse(fs.readFileSync(path.join(dest,marker),'utf8'));
  if(previous.product!=='poem-of-destiny'||fs.realpathSync(dest)!==dest||path.dirname(dest)!==release)throw Error('Unexpected prior build folder');
  fs.renameSync(dest,path.join(release,'previous-'+randomUUID()));
}
if(path.dirname(stage)!==release || fs.realpathSync(stage)!==stage)throw Error('Unexpected build folder');
fs.renameSync(stage,dest);
console.log('Windows portable:',path.join(dest,path.basename(executable)),Math.round(bytes/1e6)+' MB');
