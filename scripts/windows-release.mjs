import fs from 'node:fs';
import path from 'node:path';

export const zipName='PoemOfDestiny-Windows-x64.zip';
export function deliveryDirectory(release,version,exeHash) {
  if (!/^[0-9a-z.-]+$/i.test(version) || !/^[a-f0-9]{64}$/.test(exeHash)) throw Error('Invalid release identity');
  return path.join(release,'POD-'+version+'-Windows-x64-'+exeHash.slice(0,8));
}

// The desktop creates these after first launch. A previously run staging
// directory must never become a source of player data for a new distribution.
const privateNames=new Set([
  '.git','.tavern-data','.codex','.gemini','library','libraries','backups','desktop','versions','connections',
  'cards','presets','lorebooks','stories','sessions','snapshots','chat-lorebooks','table-db','user-media','floor-images',
  'user data','cookies','local storage','history','active-library.json','pod-library.json','config.json','host.json',
  'app_meta.json','credentials.json','auth.json','settings.json','global-regex.json','global-helper-scripts.json',
]);
const privatePattern=/^(?:\.env(?:\..*)?|\.pod-builtin-.*|(?:.*-)?secrets?\.json|.*\.local\.json|.*\.(?:jsonl|log|bak|db|sqlite3?|pem|key))$/i;
const credential=/\bsk-(?:proj-|ant-)?[a-zA-Z0-9_-]{24,}|\bAIza[A-Za-z0-9_-]{33,}|\bgh[pousr]_[A-Za-z0-9]{32,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|["']?(?:api[_-]?key|access[_-]?token|api[_-]?secret|bearer[_-]?token)["']?\s*[:=]\s*["'][\w.=/+-]{15,}["']/i;
export function assertNoCredential(text,source) {
  if (credential.test(text)) throw Error('Possible embedded credential in '+source);
}
export function inspectRelease(directory) {
  const files=fs.readdirSync(directory,{recursive:true,withFileTypes:true});
  for (const entry of files) {
    const file=path.join(entry.parentPath,entry.name);
    const relative=path.relative(directory,file).split(path.sep).join('/');
    const userData=privateNames.has(entry.name.toLowerCase()) || privatePattern.test(entry.name);
    if (entry.isSymbolicLink() || (userData && relative!=='resources/app/desktop'))
      throw Error('Unexpected release entry '+relative);
    if (entry.isFile() && !relative.includes('/node_modules/') && /\.(?:[cm]?js|html|json|md|txt)$/i.test(entry.name))
      assertNoCredential(fs.readFileSync(file,'utf8'),relative);
  }
  return files;
}
