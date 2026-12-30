import { scanModuleImportExportStatements } from './extension-parser';

function normalizePosixExtPath(rawPath: string): string {
  const clean = String(rawPath || '')
    .split(/[?#]/, 1)[0]
    .replace(/\\/g, '/');
  const out: string[] = [];
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

type ClassifiedModuleSpec =
  | { kind: 'external' }
  | { kind: 'st-host' }
  | { kind: 'internal'; candidateRelPath: string; resolvedRelPath: string | null };

export function classifyManagedExtSpecifier(
  extId: string,
  fromRelPath: string,
  rawSpec: string,
  moduleMap: Record<string, string>,
  origin = 'https://tavern.local',
): ClassifiedModuleSpec {
  let path = rawSpec.trim().split(/[?#]/, 1)[0];
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (url.origin !== 'https://tavern.local' && url.origin !== new URL(origin).origin) return { kind: 'external' };
      path = url.pathname;
    } catch { return { kind: 'external' }; }
  }

  // 与浏览器一样从当前模块目录解析。越出本包不等于导入宿主，尤其是同级扩展。
  const root = '/scripts/extensions/third-party/' + extId + '/';
  const short = '/scripts/extensions/' + extId + '/';
  if (/^\.\.?(?:\/|$)/.test(path)) {
    path = root + fromRelPath.slice(0, fromRelPath.lastIndexOf('/') + 1) + path;
  }
  if (!path.startsWith('/') || path.startsWith('//')) return { kind: 'external' };
  const absolute = '/' + normalizePosixExtPath(path);
  const prefix = absolute.startsWith(root) ? root : absolute.startsWith(short) ? short : undefined;
  if (!prefix) {
    return /^\/(?:script\.js$|scripts\/(?!extensions\/third-party\/)|lib\/)/i.test(absolute)
      ? { kind: 'st-host' } : { kind: 'external' };
  }
  const candidateRelPath = absolute.slice(prefix.length);
  const resolvedRelPath = ['', '.js', '.mjs', '/index.js', '/index.mjs']
    .map(suffix => candidateRelPath + suffix)
    .find(name => Object.hasOwn(moduleMap, name)) ?? null;
  return { kind: 'internal', candidateRelPath, resolvedRelPath };
}

// 同一扩展的静态依赖和后续动态导入共用一次解析缓存。每张图独立持有，重新加载扩展时自然失效。
export function createExtensionSources(ext: { id: string; jsFile: string }, modules: Record<string, string>, origin?: string) {
  const normalizedModules: Record<string, string> = {};
  for (const [rawKey, code] of Object.entries(modules)) {
    const cleanKey = normalizePosixExtPath(rawKey);
    if (cleanKey) {
      normalizedModules[cleanKey] = String(code ?? '').replace(/^\uFEFF/, '');
    }
  }

  const entryRel = normalizePosixExtPath(ext.jsFile);
  if (!entryRel || !Object.prototype.hasOwnProperty.call(normalizedModules, entryRel)) {
    throw new Error(`托管扩展 ${ext.id} 缺少入口模块: ${entryRel || ext.jsFile}`);
  }

  const classify = (from: string, spec: string) => classifyManagedExtSpecifier(ext.id, from, spec, normalizedModules, origin);
  const parsedCache = new Map<string, ReturnType<typeof scanModuleImportExportStatements>>();
  const getParsed = (relPath: string) => {
    let cached = parsedCache.get(relPath);
    if (!cached) {
      cached = scanModuleImportExportStatements(normalizedModules[relPath]);
      parsedCache.set(relPath, cached);
    }
    return cached;
  };

  const discoverStaticSubgraph = (
    rootRel: string,
    alreadyReady: Set<string>,
    includeLiteralDynamicForBlob: boolean,
    isWaitCycleTarget?: (targetRel: string) => boolean,
  ): {
    postOrder: string[];
    cyclicBackEdges: Set<string>;
    cycleTargetModules: Set<string>;
    prereqReadyDeps: Set<string>;
  } => {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const postOrder: string[] = [];
    const cyclicBackEdges = new Set<string>();
    const cycleTargetModules = new Set<string>();
    const prereqReadyDeps = new Set<string>();
    const literalDynamicCandidates: string[] = [];

    const dfs = (modRel: string) => {
      visiting.add(modRel);
      const { statements } = getParsed(modRel);
      for (const stmt of statements) {
        if (stmt.kind === 'dynamic-import-expr') continue;
        const classified = classify(modRel, stmt.spec);
        if (classified.kind !== 'internal') continue;
        if (!classified.resolvedRelPath) {
          if (stmt.kind === 'dynamic-import') {
            continue;
          }
          throw new Error(
            `托管扩展 ${ext.id} 模块 ${modRel} 引用的子模块不存在: ${stmt.spec}`,
          );
        }
        const targetRel = classified.resolvedRelPath;
        if (stmt.kind === 'dynamic-import') {
          if (includeLiteralDynamicForBlob) {
            literalDynamicCandidates.push(targetRel);
          }
          continue;
        }
        if (alreadyReady.has(targetRel)) {
          if (isWaitCycleTarget?.(targetRel)) {
            cyclicBackEdges.add(`${modRel}=>${targetRel}`);
            cycleTargetModules.add(targetRel);
          } else {
            prereqReadyDeps.add(targetRel);
          }
          continue;
        }
        if (visiting.has(targetRel)) {
          cyclicBackEdges.add(`${modRel}=>${targetRel}`);
          cycleTargetModules.add(targetRel);
        } else if (!visited.has(targetRel)) {
          dfs(targetRel);
        }
      }
      visiting.delete(modRel);
      visited.add(modRel);
      postOrder.push(modRel);
    };

    dfs(rootRel);

    // Backwards-compatible legacy `blob` mode pre-links valid literal `import('./lazy.js')` targets
    // without executing them (and without failing boot if a lazy target has missing deps).
    if (includeLiteralDynamicForBlob && literalDynamicCandidates.length > 0) {
      for (const dynTarget of literalDynamicCandidates) {
        if (alreadyReady.has(dynTarget) || visited.has(dynTarget)) continue;
        const snapVisited = new Set(visited);
        const snapPostLen = postOrder.length;
        const snapBackEdges = new Set(cyclicBackEdges);
        const snapCycleTargets = new Set(cycleTargetModules);
        try {
          dfs(dynTarget);
        } catch {
          visiting.clear();
          visited.clear();
          for (const v of snapVisited) visited.add(v);
          postOrder.length = snapPostLen;
          cyclicBackEdges.clear();
          for (const e of snapBackEdges) cyclicBackEdges.add(e);
          cycleTargetModules.clear();
          for (const t of snapCycleTargets) cycleTargetModules.add(t);
        }
      }
    }

    return { postOrder, cyclicBackEdges, cycleTargetModules, prereqReadyDeps };
  };

  return { ext, origin: origin ?? 'https://tavern.local', entryRel, normalizedModules, classify, getParsed, discoverStaticSubgraph };
}
