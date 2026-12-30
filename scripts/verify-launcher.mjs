// Runs the distributed EXE or ZIP with empty, isolated profile folders.
// It never reads the user's Windows game data or connects to the active reader.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync,spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { TavernStorage } from '../dist/core/storage.js';
import { connectCore } from '../dist/pod/client.js';
import { coreGeneration } from '../dist/pod/environment.js';
import { POD_RELEASE } from '../dist/core/pod-release.js';
import { readerWriterSettings } from '../dist/agy/reader-writer-settings.js';
import { deliveryDirectory, inspectRelease, zipName } from './windows-release.mjs';
const zip=process.argv.includes('--zip');
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
fs.mkdirSync(path.join(project,'data'), {recursive:true});
const temp=fs.mkdtempSync(path.join(project,'data',zip?'pod-zip-':'pod-sfx-'));
const home=path.join(temp,'无开发工具的 Windows');
const versions=path.join(home,'Versions');
const port=String(45100+Math.floor(Math.random()*1950));
Object.assign(process.env,{POD_HOME:home,POD_PORT:port});
const env={...process.env,APPDATA:path.join(temp,'profile'),LOCALAPPDATA:path.join(temp,'local')};
for(const key of Object.keys(env))if(/^(PATH|NODE_.*|CODEX_.*|ELECTRON_.*|TAVERN_.*|POD_AGY_BIN|GEMINI_.*|.*API_?KEY)$/i.test(key))delete env[key];
env.USERPROFILE=env.HOME=env.GEMINI_CLI_HOME=path.join(temp,'user');
fs.mkdirSync(env.USERPROFILE);
env.Path=env.SystemRoot+';'+env.SystemRoot+'\\System32';
const release=path.join(project,'release');
const source=path.join(release,'PoemOfDestiny-win32-x64');
const exeHash=fs.readFileSync(path.join(release,'PoemOfDestiny.exe.sha256'),'utf8').split(/\s+/)[0];
const delivery=deliveryDirectory(release,POD_RELEASE,exeHash);
const launch=path.join(delivery,'PoemOfDestiny.exe');
const archive=path.join(delivery,zipName);
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run=async arg=>{
  const child=spawn(launch,[arg],{env,cwd:temp,windowsHide:true,stdio:'inherit'});
  const [exit]=await once(child,'exit');
  assert.equal(exit,0,'Single-file launcher returned '+exit);
};
const getCore=async()=>{
  for(let i=0;i<200;i++){
    const link=await connectCore('inspect');
    if(link?.state.desktop){link.channel.close();return link.state;}
    link?.channel.close();
    await delay(150);
  }
  throw Error('Desktop service not detected');
};
console.log('Windows launch test',path.basename(temp),port);
const zipHash=hash(archive);
assert.equal(hash(launch),exeHash);
assert.equal(fs.readFileSync(path.join(delivery,'SHA256SUMS.txt'),'utf8'),exeHash+'  PoemOfDestiny.exe\n'+zipHash+'  '+zipName+'\n');
assert.deepEqual(fs.readdirSync(delivery).sort(),['PoemOfDestiny.exe',zipName,'SHA256SUMS.txt'].sort());
const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
const target=zip?path.join(temp,'解压即用 版'):path.join(versions,zipHash.slice(0,16));
if (zip) {
  execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:POD_ARCHIVE,$env:POD_EXTRACT)"],
    {windowsHide:true,env:{...env,POD_ARCHIVE:archive,POD_EXTRACT:target}});
} else {
  await Promise.all([run('--start-minimized'),run('--extract-only')]);
  assert.deepEqual(fs.readdirSync(versions),[zipHash.slice(0,16)]);
  assert.equal(fs.readFileSync(path.join(target,'.pod-complete'),'utf8'),zipHash);
}
const application=path.join(target,'PoemOfDestiny.exe');
assert(fs.realpathSync(application)===application && application.startsWith(fs.realpathSync(temp)+path.sep));
if (zip) spawn(application,['--start-minimized'],{env,cwd:temp,windowsHide:true,stdio:'ignore'});
const children=()=>execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
  "Get-Process -Name PoemOfDestiny -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:POD_TEST_BINARY } | ForEach-Object { $_.Id }; exit 0"],
  {encoding:'utf8',windowsHide:true,env:{...env,POD_TEST_BINARY:application}}).trim().split(/\s+/).map(Number).filter(Boolean);
try{
  const state=await getCore();
  assert.equal(state.url,'http://127.0.0.1:'+port+'/');
  assert.equal(state.library,'Library');
  assert.equal(state.codex,false);
  const storage=new TavernStorage(path.join(home,'Library'));
  const cfg=storage.getConfig();
  assert.equal(cfg.writerLeaseMaxContextTokens,200000);
  for(const role of ['primary','breakline']){
    const writer=readerWriterSettings(storage.rootDir,role,true);
    assert.equal(writer.hasApiKey,false);
    assert.equal(writer.api,undefined);
    assert.equal(writer.revision,'');
  }
  assert.equal(cfg.readerIllustrationEnabled,false);
  assert.equal(cfg.readerBreaklineEnabled,false);
  assert(!fs.readdirSync(storage.rootDir,{recursive:true}).some(n=>/(?:\.jsonl|\.local\.json|secrets?\.json|floor-images[\\/]settings\.json)$/i.test(n)));
  console.log('PASS empty story history and API profiles, 200k writer default');
  const card=storage.getCard(cfg.activeCardId);
  assert.equal(storage.listLorebooks().length,0);
  const bundled=path.join(target,'resources/app/builtin');
  assert.equal(state.generation,coreGeneration);
  assert.equal(hash(path.join(target,'resources/app/lib/pod-writer-hook.mjs')),hash(path.join(project,'lib/pod-writer-hook.mjs')));
  if (process.env.POD_WITH_LICENSED_CONTENT === '1') {
    const preset=storage.getPreset(cfg.activePresetId);
    assert.equal(card.name,'命定之诗与黄昏之歌v4.3');
    assert.equal(card.embeddedLorebook.entries.length,559);
    assert.equal(card.alternateGreetings.length,2);
    assert.equal(card.tavernHelperScripts.length,7);
    assert.equal(preset.name,'Prime-2.4.2');
    assert.equal(preset.prompts.length,112);
    assert.equal(preset.tavernHelperScripts.length,3);
    assert(preset.prompts.some(p=>p.enabled && p.name.includes('行动选项')));
    assert(preset.tavernHelperScripts.some(s=>s.enabled && s.data?.managed_values?.narration_person==='third'));
    assert.equal(fs.readdirSync(path.join(bundled,'maps')).filter(name=>name.startsWith('Map-')).length,6);
    assert.equal(hash(path.join(bundled,'maps/avatar.png')),hash(path.join(project,'packaging/private/maps/avatar.png')));
    for(const [file,original] of [['card.png','card.png'],['Prime-2.4.2.json','Prime-2.4.2.json']])
      assert.equal(hash(path.join(bundled,file)),hash(path.join(project,'packaging/private',original)));
    console.log('PASS original resources, active card with 559 entries and 2 alternate openings, active Prime with 112 prompts');
  } else {
    assert(!fs.existsSync(bundled));
    assert.equal(card.id,'pod-starlight-port');
    assert.equal(card.name,'星灯港的夜航信');
    assert(card.firstMessage.includes('潮汐钟'));
    assert.equal(storage.listPresets().length,0);
    console.log('PASS example story in a new library, no licensed game files');
  }
  const page=await fetch(state.url);
  assert.equal(page.status,200);
  const reader = await page.text();
  assert(reader.includes('一键生图') && reader.includes('story_app_get_writer_trace'));
  assert(reader.includes('Rhys_z_瑞') && reader.includes('AlbusKen/shujuku') && reader.includes('xm212617-code/RUBY'));
  assert(reader.includes('感谢 Tavern-In-AGY 的开发者与贡献者。'));
  assert.doesNotMatch(reader,/Tavern-In-Codex\s*分支/i);
  console.log('PASS cold launch, desktop connected, served About and built-in defaults');
  const before=fs.statSync(application).mtimeMs;
  if (!zip) {
    await run('--extract-only');
    await run('--start-minimized');
  } else assert(!fs.existsSync(versions));
  await delay(1600);
  assert.equal(fs.statSync(application).mtimeMs,before);
  assert.equal((await getCore()).pid,state.pid);
  const files=inspectRelease(source).filter(f=>f.isFile());
  assert.equal(inspectRelease(target).filter(f=>f.isFile() && f.name!=='.pod-complete').length,files.length);
  for(const f of files){
    const file=path.join(f.parentPath,f.name);
    const copy=path.join(target,path.relative(source,file));
    assert.equal(hash(copy),hash(file),f.name);
  }
  console.log('PASS',zip?'portable ZIP':'repeatable single-file launcher','all',files.length,'files identical');
} finally {
  // Limit cleanup to the processes from this freshly created app directory.
  execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
    "Get-Process -Name PoemOfDestiny -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:POD_TEST_BINARY -and $_.MainWindowHandle -ne 0 } | ForEach-Object { $null=$_.CloseMainWindow() }; exit 0"],
    {windowsHide:true,env:{...env,POD_TEST_BINARY:application}});
  await delay(1400);
  const own=children();
  if(own.length){
    console.log('Hidden test window has no main window handle. Closing this test desktop.');
    execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
      "Get-Process -Name PoemOfDestiny -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:POD_TEST_BINARY } | Stop-Process -Force; exit 0"],
      {windowsHide:true,env:{...env,POD_TEST_BINARY:application}});
    await delay(300);
  }
  const core=await connectCore('desktop');
  if(core){
    if(!core.state.writing && !core.state.phone && !core.state.codex)await core.channel.call('shutdown').catch(()=>{});
    core.channel.close();
  }
}
execFileSync(process.execPath,['scripts/verify-windows.mjs'],{cwd:project,env:{...process.env,POD_WINDOWS_APP:application},stdio:'inherit',windowsHide:true});
