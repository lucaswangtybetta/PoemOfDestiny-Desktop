import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deliveryDirectory, inspectRelease, zipName } from './windows-release.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Use Windows x64');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const release = path.join(root, 'release');
const source = path.join(release, 'PoemOfDestiny-win32-x64');
const name = 'PoemOfDestiny.exe';
const final = path.join(release, name);
const data = JSON.parse(fs.readFileSync(path.join(source, 'pod-release.json'), 'utf8'));
if(data.product !== 'poem-of-destiny' || data.platform !== 'win32-x64' || fs.realpathSync(source) !== source)
  throw Error('Build the Windows folder first');
const stage = fs.mkdtempSync(path.join(root,'packaging/cache/launcher-'));
const archive = path.join(stage,'pod.zip');
const binary = path.join(stage,name);
const payload = path.join(stage,'Payload.cs');
const compiler = path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const shell = path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
async function hash(file) {
  const digest = createHash('sha256');
  for await(const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

console.log('Building one-file Windows x64 package',data.version);
inspectRelease(source);
execFileSync(shell,['-NoProfile','-NonInteractive','-Command',[
  "$ErrorActionPreference = 'Stop'",
  "[AppContext]::SetSwitch('Switch.System.IO.Compression.ZipFile.UseBackslash',$false)",
  'Add-Type -AssemblyName System.IO.Compression.FileSystem',
  '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:POD_INPUT_DIR,$env:POD_ARCHIVE,[System.IO.Compression.CompressionLevel]::Optimal,$false)',
].join(';')],{windowsHide:true,stdio:'inherit',env:{...process.env,POD_INPUT_DIR:source,POD_ARCHIVE:archive}});
const id = await hash(archive);
fs.writeFileSync(payload,'internal static class Payload { public const string Id = "' + id + '"; }\n','utf8');
execFileSync(compiler,['/target:winexe','/platform:x64','/optimize+','/nologo','/codepage:65001',
  '/win32icon:'+path.resolve('plugin/assets/pod/pod.ico'),'/reference:System.IO.Compression.dll',
  '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/resource:'+archive+',pod.zip',
  '/out:'+binary,path.resolve('packaging/Launcher.cs'),payload],{windowsHide:true,stdio:'inherit'});
if(fs.statSync(binary).size < fs.statSync(archive).size) throw Error('Missing application payload');
const checksum = await hash(binary);
if(fs.existsSync(final)) {
  const old = fs.readFileSync(final+'.sha256','utf8').trim().split(/\s+/)[0];
  if(await hash(final) !== old || fs.realpathSync(final) !== final)
    throw Error('The previous EXE was changed. Keep a copy before rebuilding.');
  fs.renameSync(final, path.join(stage,'previous-'+randomUUID()+'.exe'));
}
fs.renameSync(binary,final);
fs.writeFileSync(final+'.sha256',checksum+'  '+name+'\n');
fs.copyFileSync(path.join(source,'使用说明.txt'),path.join(release,'使用说明.txt'));
// Ship the actual SFX payload as the unzip-and-run edition. Both formats
// contain exactly the same application files and no profile directories.
const delivery=deliveryDirectory(release,data.version,checksum);
const publish=path.join(stage,'delivery');
fs.mkdirSync(publish);
fs.copyFileSync(final,path.join(publish,name),fs.constants.COPYFILE_EXCL);
fs.renameSync(archive,path.join(publish,zipName));
fs.writeFileSync(path.join(publish,'SHA256SUMS.txt'),checksum+'  '+name+'\n'+id+'  '+zipName+'\n');
fs.renameSync(publish,delivery);
console.log('Distribution',delivery);
console.log('Ready',final,Math.round(fs.statSync(final).size / 1e6)+' MB',id.slice(0,16));
console.log(checksum);
