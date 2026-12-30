import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPlugin, maintenancePaths } from '../lib/lifecycle.mjs';
import { decodePackage } from '../lib/package.mjs';
import { reconcileUpdateStateAfterInstall } from '../lib/update-manager.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(here, '..');

function parseArgs(argv) {
  const opts = { home: undefined, bundlePath: undefined, sourceDir: defaultRoot, json: false, buildUi: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--home' && i + 1 < argv.length) opts.home = path.resolve(argv[++i]);
    else if (arg.startsWith('--home=')) opts.home = path.resolve(arg.slice(7));
    else if (arg === '--bundle' && i + 1 < argv.length) opts.bundlePath = path.resolve(argv[++i]);
    else if (arg.startsWith('--bundle=')) opts.bundlePath = path.resolve(arg.slice(9));
    else if (arg === '--source' && i + 1 < argv.length) opts.sourceDir = path.resolve(argv[++i]);
    else if (arg === '--skip-ui-build' || arg === '--skip-build') opts.buildUi = false;
  }
  return opts;
}

function isSourceCheckout(dir) {
  return fs.existsSync(path.join(dir, 'src', 'agy', 'mcp-server.ts')) &&
    fs.existsSync(path.join(dir, 'scripts', 'build-release.mjs'));
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20) {
  console.error(`安装失败：需要 Node.js 20 或更高版本（当前 v${major}.${minor}）。`);
  process.exit(1);
}

const opts = parseArgs(process.argv.slice(2));
try {
  // A prior worker may have temporarily disabled the plugin before it was interrupted.
  const installOptions = { home: opts.home, recoverOnInterrupt: true };
  let result;
  if (opts.bundlePath) {
    const bundle = decodePackage(fs.readFileSync(opts.bundlePath));
    result = await installPlugin({ ...installOptions, bundle });
  } else if (isSourceCheckout(opts.sourceDir)) {
    // Source checkout: produce the SAME self-contained esbuild bundle used by GitHub Releases.
    // Never relies on node_modules junctions inside the installed plugin directory.
    const { buildReleaseBundle } = await import('./build-release.mjs');
    const bundle = await buildReleaseBundle({ projectRoot: opts.sourceDir, buildUi: opts.buildUi });
    result = await installPlugin({ ...installOptions, bundle });
  } else {
    // Extracted release ZIP (or an already-prebuilt package directory).
    result = await installPlugin({ ...installOptions, source: opts.sourceDir });
  }

  // Clear stale background-update state/lock/cache superseded by this manual/local install.
  try {
    const paths = maintenancePaths(opts.home);
    reconcileUpdateStateAfterInstall({
      dataDir: paths.data,
      installedVersion: result.version,
      installedAt: Date.now(),
    });
  } catch {
    // reconciliation is best-effort and must not fail a completed install
  }

  if (opts.json) {
    console.log(JSON.stringify(result));
  } else {
    console.log(`TavernInAGY v${result.version} 安装完成，请重启 Antigravity。`);
  }
} catch (error) {
  console.error(`安装失败：${error.message}`);
  if (error.rolledBack) console.error('已自动回滚到旧版本插件。');
  else if (error.rollbackError) console.error(`自动回滚时遇到问题：${error.rollbackError}`);
  process.exitCode = 1;
}
