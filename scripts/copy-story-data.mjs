// One-way import into an empty directory. Do not inherit AGY credentials, pairing or live jobs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = process.argv[2] && path.resolve(process.argv[2]);
const dest = path.resolve(process.argv[3] || process.env.TAVERN_DATA_DIR || path.join(root, '.tavern-data'));
if (!source || !fs.existsSync(path.join(source, 'config.json'))) {
  throw new Error('Usage: node scripts/copy-story-data.mjs <source-data-dir> [new-empty-dir]');
}
if (fs.existsSync(dest) && fs.readdirSync(dest).length) throw new Error('Target is not empty. Existing data was not changed.');
if (!path.relative(source, dest).startsWith('..') && !path.isAbsolute(path.relative(source, dest))) {
  throw new Error('Use a separate data directory outside the original.');
}
const load = name => JSON.parse(fs.readFileSync(path.join(source, name), 'utf8'));
const write = (file, data) => fs.writeFileSync(path.join(dest, file), JSON.stringify(data, null, 2), {flag: 'wx'});
const config = load('config.json');
fs.mkdirSync(dest, {recursive: true});
for (const name of ['cards', 'presets', 'stories', 'lorebooks', 'snapshots', 'global-regex.json',
  'global-helper-scripts.json', 'extension-settings.json']) {
  const file = path.join(source, name);
  if (fs.existsSync(file)) fs.cpSync(file, path.join(dest, name), {
    recursive: true, force: false, errorOnExist: true,
    filter: p => !fs.lstatSync(p).isSymbolicLink(),
  });
}
for (const key of ['imBridge', 'companionWeb', 'periodicAnalyzer', 'plotPlanner', 'tableDatabase']) delete config[key];
write('config.json', {
  ...config, enabled: true, autoCheckUpdates: false, directorMode: false,
  writerCommitMode: 'mcp_tool', allowExternalApiProxy: false,
  companionWeb: {enabled: false, bindMode: 'loopback', publicTunnel: false},
});
if (fs.existsSync(path.join(source, 'sessions/default.json'))) {
  const old = load('sessions/default.json');
  const session = {conversationId: 'default'};
  for (const key of ['turnCount', 'injectedLorebookTurns', 'recentMessages', 'variables', 'statData', 'state',
    'latestOptions', 'storyContextEpoch', 'scopedVariables', 'lastCommittedMvuSignature']) session[key] = old[key];
  fs.mkdirSync(path.join(dest, 'sessions'), {recursive: true});
  write('sessions/default.json', session);
}
console.log('Imported into', dest);
