import { collectExtensionFrameEdits } from './extension-frame';
import { createUmdImporter } from './extension-umd';
import { getCapturedBlobForUrl } from '../export-bridge';
import { base64ToUint8Array, encodeUtf8ToBase64 } from './binary';
import { createExtensionSources } from './extension-sources';
import { collectDeclaredExportBindings } from './extension-parser';
import { formatModuleExportNameForClause } from './extension-lexer';
import {
  collectImportMetaEdits, collectSourceMapStripEdits, convertCyclicImportClause, convertImportClauseToTargetExpr,
  replaceRanges, ST_MODULE_STUB_PREAMBLE, ST_KNOWN_EXPORT_NAMES, parseNamedClauseItemsFromText,
} from './extension-rewrite';
import {
  createInlineCompiler, executeInlineModuleScript, nextInlineRunId, type CompiledInlineModule, type InlineModPending,
} from './extension-inline';

export type ManagedExtensionUrlMode = 'inline-script' | 'blob' | 'data';

interface GraphOptions {
  urlMode?: ManagedExtensionUrlMode;
  libraries?: ReadonlyMap<string, string>;
}

interface GlobalExtGraphRegistryEntry {
  urlMode: ManagedExtensionUrlMode;
  urls: Record<string, string>;
  ns: Record<string, Record<string, unknown>>;
  modulePromises: Map<string, Promise<Record<string, unknown>>>;
  blobImportPromises: Map<string, Promise<Record<string, unknown>>>;
  pendingInlineRuns: Map<string, InlineModPending>;
  starExportListeners: Map<string, Array<(ns: Record<string, unknown>) => void>>;
  resolvedModules: Set<string>;
  blobUrls: string[];
  import: (relPath: string, callerRel?: string) => Promise<Record<string, unknown>>;
  importUmd: ReturnType<typeof createUmdImporter>;
  dynamicImport: (
    fromRel: string,
    rawSpec: unknown,
    stStub?: unknown,
  ) => Promise<unknown>;
  markStarted: (runToken: string) => void;
  resolveMod: (runToken: string, ns: Record<string, unknown>) => void;
  rejectMod: (runToken: string, err: unknown) => void;
  onModuleResolved: (relPath: string, cb: (ns: Record<string, unknown>) => void) => void;
  dispose: () => void;
}

let extGraphCounter = 0;

function decodeDataUrlJsSource(dataUrl: string): string | null {
  const match = /^data:([^;,]*)(?:;charset=[^;,]+)?(;base64)?,([\s\S]*)$/i.exec(dataUrl);
  if (!match) return null;
  const mime = (match[1] || '').trim().toLowerCase();
  if (
    mime &&
    mime !== 'text/javascript' &&
    mime !== 'application/javascript' &&
    mime !== 'text/ecmascript' &&
    mime !== 'application/ecmascript'
  ) {
    return null;
  }
  const isBase64 = Boolean(match[2]);
  const raw = match[3] || '';
  if (isBase64) {
    let cleaned = raw;
    try {
      cleaned = decodeURIComponent(raw);
    } catch {
      cleaned = raw;
    }
    try {
      const bytes = base64ToUint8Array(cleaned.replace(/\s+/g, ''));
      return new TextDecoder('utf-8').decode(bytes);
    } catch {
      return null;
    }
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function disposeManagedExtensionGraph(graphId: string): void {
  const g = globalThis as unknown as {
    __TAVERN_EXT_GRAPHS__?: Record<string, GlobalExtGraphRegistryEntry>;
  };
  const entry = g.__TAVERN_EXT_GRAPHS__?.[graphId];
  if (entry) {
    entry.dispose();
    delete g.__TAVERN_EXT_GRAPHS__![graphId];
  }
}

export interface LinkedManagedExtensionGraph {
  graphId: string;
  entryRelPath: string;
  entryUrl: string;
  blobUrls: string[];
  entryMetaUrl: string;
  moduleUrls: Record<string, string>;
  rewrittenModules: Record<string, string>;
  eagerPostOrder: string[];
  urlMode: ManagedExtensionUrlMode;
  dispose: () => void;
}

export interface ExecutedManagedExtensionGraph {
  graphId: string;
  entryRelPath: string;
  entryMetaUrl: string;
  namespace: Record<string, unknown>;
  urlMode: ManagedExtensionUrlMode;
  blobUrls: string[];
  dispose: () => void;
}

interface InternalLinkedGraphBundle {
  linked: LinkedManagedExtensionGraph;
  graphEntry: GlobalExtGraphRegistryEntry;
  precompiledInlineModules: Map<string, CompiledInlineModule>;
}

// 每张图拥有独立的依赖、Promise 缓存和清理函数。静态依赖按后序处理，动态导入要等扩展真正调用。
// 调整加载顺序时检查 managed-extensions.test.ts 中的循环引用、延迟导入和释放用例。

function buildManagedExtensionModuleGraphInternal(
  ext: { id: string; jsFile: string },
  modules: Record<string, string>,
  rawOrigin?: string,
  opts?: GraphOptions,
): InternalLinkedGraphBundle {
  const origin =
    rawOrigin && rawOrigin !== 'null' && /^https?:\/\//i.test(rawOrigin)
      ? rawOrigin
      : 'https://tavern.local';
  const sources = createExtensionSources(ext, modules, origin);
  const { normalizedModules, entryRel, getParsed, discoverStaticSubgraph } = sources;

  const isNodeWithoutDom =
    typeof document === 'undefined' &&
    typeof process !== 'undefined' &&
    Boolean((process as { versions?: { node?: string } }).versions?.node);
  const urlMode: ManagedExtensionUrlMode =
    opts?.urlMode ?? (isNodeWithoutDom ? 'data' : 'inline-script');

  const graphId = `${ext.id}-${Date.now()}-${++extGraphCounter}`;
  const moduleUrls: Record<string, string> = {};
  const rewrittenModules: Record<string, string> = {};
  const blobUrls: string[] = [];
  const linkedUrlModules = new Set<string>();
  const precompiledInlineModules = new Map<string, CompiledInlineModule>();
  const compileInlineModuleSource = createInlineCompiler(graphId, sources);

  // Helper to rewrite & mint URLs for legacy `blob` / `data` modes (also used lazily on dynamic import!)
  const linkSubgraphUrlMode = (
    postOrder: string[],
    cyclicBackEdges: Set<string>,
    cycleTargetModules: Set<string>,
  ) => {
    for (const modRel of postOrder) {
      if (linkedUrlModules.has(modRel)) continue;
      const src = normalizedModules[modRel];
      const { analysis, statements, exports: parsedExports } = getParsed(modRel);
      const ownBindings = collectDeclaredExportBindings(parsedExports);
      const ownExportedNames = new Set<string>([
        ...ownBindings.hoistedFunctions.map((b) => b.exported),
        ...ownBindings.deferredBindings.map((b) => b.exported),
        ...(ownBindings.anonymousDefaultFnParenOffset !== undefined ? ['default'] : []),
      ]);
      const syntheticMetaUrl = new URL(
        `/scripts/extensions/third-party/${ext.id}/${modRel}`,
        origin,
      ).href;

      const edits: Array<{ start: number; end: number; replacement: string }> = [
        ...collectSourceMapStripEdits(src, analysis.nonCodeSpans),
        ...collectExtensionFrameEdits(src, origin),
      ];
      let needsStStub = false;
      let needsGraphRuntime = cycleTargetModules.has(modRel);
      let needsDynamicExprHelper = false;
      let reexportCounter = 0;

      if (
        cycleTargetModules.has(modRel) &&
        ownBindings.anonymousDefaultFnParenOffset !== undefined
      ) {
        edits.push({
          start: ownBindings.anonymousDefaultFnParenOffset,
          end: ownBindings.anonymousDefaultFnParenOffset + 1,
          replacement: ' __tavern_cycle_default_fn__(',
        });
        ownBindings.hoistedFunctions.push({
          exported: 'default',
          local: '__tavern_cycle_default_fn__',
        });
      }

      edits.push(...collectImportMetaEdits(analysis));

      for (const stmt of statements) {
        if (stmt.kind === 'dynamic-import-expr') {
          needsStStub = true;
          needsGraphRuntime = true;
          needsDynamicExprHelper = true;
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: `__TAVERN_DYN_IMPORT__(${JSON.stringify(modRel)})`,
          });
          continue;
        }

        const classified = sources.classify(modRel, stmt.spec);
        if (classified.kind === 'external') continue;

        if (classified.kind === 'st-host') {
          needsStStub = true;
          if (stmt.kind === 'static-import') {
            edits.push({
              start: stmt.start,
              end: stmt.end,
              replacement: convertImportClauseToTargetExpr(
                stmt.clause ?? '',
                '__TAVERN_ST_MODULE_STUB__',
              ),
            });
          } else if (stmt.kind === 'side-effect-import') {
            edits.push({
              start: stmt.start,
              end: stmt.end,
              replacement: 'void __TAVERN_ST_MODULE_STUB__;',
            });
          } else if (stmt.kind === 'dynamic-import') {
            edits.push({
              start: stmt.start,
              end: stmt.end,
              replacement: 'Promise.resolve(__TAVERN_ST_MODULE_STUB__)',
            });
          } else if (stmt.kind === 'export-from') {
            const clause = (stmt.clause ?? '').trim();
            const starAs = /^\*\s*as\s+([\p{ID_Start}_$][\p{ID_Continue}$]*|"[^"]*"|'[^']*')$/u.exec(
              clause,
            );
            if (starAs) {
              const rawName = starAs[1];
              if (rawName.startsWith('"') || rawName.startsWith("'")) {
                const tmp = `__tavern_st_reexp_${reexportCounter++}__`;
                edits.push({
                  start: stmt.start,
                  end: stmt.end,
                  replacement: `const ${tmp} = __TAVERN_ST_MODULE_STUB__; export { ${tmp} as ${rawName} };`,
                });
              } else {
                edits.push({
                  start: stmt.start,
                  end: stmt.end,
                  replacement: `export const ${rawName} = __TAVERN_ST_MODULE_STUB__;`,
                });
              }
            } else if (clause === '*') {
              const destructureItems: string[] = [];
              const exportItems: string[] = [];
              for (const key of ST_KNOWN_EXPORT_NAMES) {
                if (ownExportedNames.has(key)) continue;
                ownExportedNames.add(key);
                const tmp = `__tavern_st_reexp_${reexportCounter++}__`;
                destructureItems.push(`${key}: ${tmp}`);
                exportItems.push(`${tmp} as ${key}`);
              }
              edits.push({
                start: stmt.start,
                end: stmt.end,
                replacement:
                  destructureItems.length > 0
                    ? `const { ${destructureItems.join(', ')} } = __TAVERN_ST_MODULE_STUB__; export { ${exportItems.join(', ')} };`
                    : 'void __TAVERN_ST_MODULE_STUB__;',
              });
            } else if (clause.startsWith('{') && clause.endsWith('}')) {
              const items = parseNamedClauseItemsFromText(clause);
              const destructureItems: string[] = [];
              const exportItems: string[] = [];
              for (const { imported, local: exported } of items) {
                const tmp = `__tavern_st_reexp_${reexportCounter++}__`;
                const isSimple = /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(imported);
                destructureItems.push(`${isSimple ? imported : JSON.stringify(imported)}: ${tmp}`);
                const expKey = /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(exported)
                  ? exported
                  : JSON.stringify(exported);
                exportItems.push(`${tmp} as ${expKey}`);
              }
              edits.push({
                start: stmt.start,
                end: stmt.end,
                replacement:
                  destructureItems.length > 0
                    ? `const { ${destructureItems.join(', ')} } = __TAVERN_ST_MODULE_STUB__; export { ${exportItems.join(', ')} };`
                    : 'void __TAVERN_ST_MODULE_STUB__;',
              });
            }
          }
          continue;
        }

        // Internal extension module
        const targetRel = classified.resolvedRelPath;
        if (!targetRel) {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: `Promise.reject(new Error(${JSON.stringify(
              `托管扩展 ${ext.id} 子模块不存在: ${classified.candidateRelPath}`,
            )}))`,
          });
          continue;
        }

        if (stmt.kind === 'dynamic-import') {
          const readyUrl = moduleUrls[targetRel];
          if (readyUrl) {
            edits.push({
              start: stmt.specStart,
              end: stmt.specEnd,
              replacement: JSON.stringify(readyUrl),
            });
          } else {
            needsGraphRuntime = true;
            edits.push({
              start: stmt.start,
              end: stmt.end,
              replacement: `globalThis.__TAVERN_EXT_GRAPHS__[${JSON.stringify(graphId)}].import(${JSON.stringify(targetRel)})`,
            });
          }
          continue;
        }

        const isCycleEdge = cyclicBackEdges.has(`${modRel}=>${targetRel}`);
        if (!isCycleEdge) {
          const targetUrl = moduleUrls[targetRel];
          edits.push({
            start: stmt.specStart,
            end: stmt.specEnd,
            replacement: JSON.stringify(targetUrl),
          });
        } else {
          needsGraphRuntime = true;
          const targetJson = JSON.stringify(targetRel);
          if (stmt.kind === 'static-import') {
            edits.push({
              start: stmt.start,
              end: stmt.end,
              replacement: convertCyclicImportClause(stmt.clause ?? '', targetJson),
            });
          } else if (stmt.kind === 'side-effect-import') {
            edits.push({
              start: stmt.start,
              end: stmt.end,
              replacement: `void __TAVERN_CYCLE_NS__(${targetJson});`,
            });
          } else if (stmt.kind === 'export-from') {
            const clause = (stmt.clause ?? '').trim();
            const starAs = /^\*\s*as\s+([\p{ID_Start}_$][\p{ID_Continue}$]*|"[^"]*"|'[^']*')$/u.exec(
              clause,
            );
            if (starAs) {
              const rawName = starAs[1];
              if (rawName.startsWith('"') || rawName.startsWith("'")) {
                const tmp = `__tavern_cyc_reexp_${reexportCounter++}__`;
                edits.push({
                  start: stmt.start,
                  end: stmt.end,
                  replacement: `const ${tmp} = __TAVERN_CYCLE_NS__(${targetJson}); export { ${tmp} as ${rawName} };`,
                });
              } else {
                edits.push({
                  start: stmt.start,
                  end: stmt.end,
                  replacement: `export const ${rawName} = __TAVERN_CYCLE_NS__(${targetJson});`,
                });
              }
            } else if (clause === '*') {
              const targetParsed = getParsed(targetRel);
              const targetBindings = collectDeclaredExportBindings(targetParsed.exports);
              const targetNames = [
                ...targetBindings.hoistedFunctions.map((b) => b.exported),
                ...targetBindings.deferredBindings.map((b) => b.exported),
              ].filter((name) => name !== 'default' && !ownExportedNames.has(name));
              const bindStmts: string[] = [];
              const exportItems: string[] = [];
              for (const exportedName of new Set(targetNames)) {
                ownExportedNames.add(exportedName);
                const tmp = `__tavern_cyc_reexp_${reexportCounter++}__`;
                bindStmts.push(
                  `const ${tmp} = __TAVERN_CYCLE_BIND__(${targetJson}, ${JSON.stringify(exportedName)});`,
                );
                exportItems.push(`${tmp} as ${formatModuleExportNameForClause(exportedName)}`);
              }
              edits.push({
                start: stmt.start,
                end: stmt.end,
                replacement:
                  exportItems.length > 0
                    ? `${bindStmts.join(' ')} export { ${exportItems.join(', ')} };`
                    : `void __TAVERN_CYCLE_NS__(${targetJson});`,
              });
            } else if (clause.startsWith('{') && clause.endsWith('}')) {
              const items = parseNamedClauseItemsFromText(clause);
              const bindStmts: string[] = [];
              const exportItems: string[] = [];
              for (const { imported, local: exported } of items) {
                const tmp = `__tavern_cyc_reexp_${reexportCounter++}__`;
                bindStmts.push(
                  `const ${tmp} = __TAVERN_CYCLE_BIND__(${targetJson}, ${JSON.stringify(imported)});`,
                );
                exportItems.push(`${tmp} as ${formatModuleExportNameForClause(exported)}`);
              }
              edits.push({
                start: stmt.start,
                end: stmt.end,
                replacement: `${bindStmts.join(' ')} export { ${exportItems.join(', ')} };`,
              });
            }
          }
        }
      }

      const rewrittenBody = replaceRanges(src, edits);
      const preambleParts: string[] = [
        `const __TAVERN_EXT_META_URL__ = ${JSON.stringify(syntheticMetaUrl)};`,
      ];
      if (needsStStub) {
        preambleParts.push(ST_MODULE_STUB_PREAMBLE);
      }
      if (needsGraphRuntime) {
        const graphJson = JSON.stringify(graphId);
        preambleParts.push(
          [
            `const __TAVERN_GRAPH_REG__ = globalThis.__TAVERN_EXT_GRAPHS__[${graphJson}];`,
            ...(needsDynamicExprHelper
              ? [
                  'const __TAVERN_DYN_IMPORT__ = (fromRel) => (spec) => __TAVERN_GRAPH_REG__.dynamicImport(fromRel, spec, __TAVERN_ST_MODULE_STUB__);',
                ]
              : []),
            'const __TAVERN_CYCLE_NS__ = (rel) => {',
            '  const bag = (__TAVERN_GRAPH_REG__.ns[rel] ||= {});',
            '  return new Proxy(bag, { get(t, p) { return t[p]; } });',
            '};',
            'const __TAVERN_CYCLE_BIND__ = (rel, key) => {',
            '  const bag = (__TAVERN_GRAPH_REG__.ns[rel] ||= {});',
            '  return new Proxy(function () {}, {',
            '    apply(_t, thisArg, args) {',
            '      const fn = bag[key];',
            "      if (typeof fn !== 'function') throw new TypeError(`${rel}.${key} is not initialized yet`);",
            '      return Reflect.apply(fn, thisArg, args);',
            '    },',
            '    construct(_t, args, newTarget) {',
            '      const Ctor = bag[key];',
            "      if (typeof Ctor !== 'function') throw new TypeError(`${rel}.${key} is not initialized yet`);",
            '      return Reflect.construct(Ctor, args, newTarget);',
            '    },',
            '    get(_t, prop) {',
            '      const val = bag[key];',
            '      if (val == null) return undefined;',
            '      const member = val[prop];',
            "      return typeof member === 'function' && prop !== 'constructor' ? member.bind(val) : member;",
            '    },',
            '    set(_t, prop, value) {',
            '      const val = bag[key];',
            "      if (val == null || (typeof val !== 'object' && typeof val !== 'function')) return false;",
            '      return Reflect.set(val, prop, value);',
            '    },',
            '    has(_t, prop) {',
            '      const val = bag[key];',
            "      return val != null && (typeof val === 'object' || typeof val === 'function') ? prop in val : false;",
            '    },',
            '    ownKeys(_t) {',
            '      const val = bag[key];',
            "      const keys = val != null && (typeof val === 'object' || typeof val === 'function') ? Reflect.ownKeys(val) : [];",
            "      return keys.includes('prototype') ? keys : [...keys, 'prototype'];",
            '    },',
            '    getOwnPropertyDescriptor(_t, prop) {',
            "      if (prop === 'prototype') return Reflect.getOwnPropertyDescriptor(_t, prop);",
            '      const val = bag[key];',
            "      if (val == null || (typeof val !== 'object' && typeof val !== 'function')) return undefined;",
            '      const desc = Reflect.getOwnPropertyDescriptor(val, prop);',
            '      return desc ? { ...desc, configurable: true } : undefined;',
            '    },',
            '  });',
            '};',
          ].join('\n'),
        );
      }

      const epilogueParts: string[] = [];
      if (cycleTargetModules.has(modRel)) {
        const { hoistedFunctions, deferredBindings } = ownBindings;
        const modRelJson = JSON.stringify(modRel);
        preambleParts.push(
          `const __TAVERN_SELF_CYCLE_BAG__ = (__TAVERN_GRAPH_REG__.ns[${modRelJson}] ||= {});`,
        );
        if (hoistedFunctions.length > 0) {
          preambleParts.push(
            `Object.assign(__TAVERN_SELF_CYCLE_BAG__, { ${hoistedFunctions
              .map((b) => `${JSON.stringify(b.exported)}: ${b.local}`)
              .join(', ')} });`,
          );
        }
        if (deferredBindings.length > 0) {
          epilogueParts.push(
            `\nObject.assign(__TAVERN_SELF_CYCLE_BAG__, { ${deferredBindings
              .map((b) => `${JSON.stringify(b.exported)}: ${b.local}`)
              .join(', ')} });`,
          );
        }
        epilogueParts.push(
          `\nPromise.resolve().then(() => __TAVERN_GRAPH_REG__.import(${modRelJson})).catch(() => {});`,
        );
      }

      const finalCode = `${preambleParts.join('\n')}\n${rewrittenBody}${epilogueParts.join('\n')}`;
      rewrittenModules[modRel] = finalCode;

      let mintedUrl: string;
      if (urlMode === 'blob') {
        const blob = new Blob([finalCode], { type: 'text/javascript' });
        mintedUrl = URL.createObjectURL(blob);
        blobUrls.push(mintedUrl);
      } else {
        mintedUrl = `data:text/javascript;charset=utf-8;base64,${encodeUtf8ToBase64(finalCode)}`;
      }
      moduleUrls[modRel] = mintedUrl;
      graphEntry.urls[modRel] = mintedUrl;
      linkedUrlModules.add(modRel);
    }
  };

  // Register graph entry in global registry (used by lazy dynamic imports, cycles, and inline execution)
  const g = globalThis as unknown as {
    __TAVERN_EXT_GRAPHS__?: Record<string, GlobalExtGraphRegistryEntry>;
  };
  if (!g.__TAVERN_EXT_GRAPHS__) {
    g.__TAVERN_EXT_GRAPHS__ = {};
  }

  const ns: Record<string, Record<string, unknown>> = Object.create(null);
  const modulePromises = new Map<string, Promise<Record<string, unknown>>>();
  const blobImportPromises = new Map<string, Promise<Record<string, unknown>>>();
  const pendingInlineRuns = new Map<string, InlineModPending>();
  const starExportListeners = new Map<string, Array<(ns: Record<string, unknown>) => void>>();
  const resolvedModules = new Set<string>();
  const waitingEdges = new Map<string, Set<string>>();

  const addWaitEdge = (waiter: string, waitee: string) => {
    if (!waiter || !waitee || waiter === waitee) return;
    let set = waitingEdges.get(waiter);
    if (!set) {
      set = new Set<string>();
      waitingEdges.set(waiter, set);
    }
    set.add(waitee);
  };

  const removeWaitEdge = (waiter: string, waitee: string) => {
    const set = waitingEdges.get(waiter);
    if (!set) return;
    set.delete(waitee);
    if (set.size === 0) waitingEdges.delete(waiter);
  };

  const canReachWaitTarget = (fromRel: string, targetRel: string): boolean => {
    if (!fromRel || !targetRel) return false;
    if (fromRel === targetRel) return true;
    const seen = new Set<string>([fromRel]);
    const queue: string[] = [fromRel];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const nexts = waitingEdges.get(cur);
      if (!nexts) continue;
      for (const nxt of nexts) {
        if (nxt === targetRel) return true;
        if (!seen.has(nxt)) {
          seen.add(nxt);
          queue.push(nxt);
        }
      }
    }
    return false;
  };

  const notifyModuleResolved = (modRel: string, modNs: Record<string, unknown>) => {
    resolvedModules.add(modRel);
    const listeners = starExportListeners.get(modRel);
    if (listeners && listeners.length > 0) {
      starExportListeners.delete(modRel);
      for (const cb of listeners) {
        try {
          cb(modNs);
        } catch {
          // ignore listener errors
        }
      }
    }
  };

  const loadInternalInline = (
    rootRel: string,
    callerRel?: string,
  ): Promise<Record<string, unknown>> => {
    const existing = modulePromises.get(rootRel);
    if (existing) {
      // If the caller is dynamically importing an in-flight ancestor that is already waiting on the caller,
      // return its live namespace bag immediately rather than deadlocking the Promise chain.
      if (
        callerRel &&
        !resolvedModules.has(rootRel) &&
        canReachWaitTarget(rootRel, callerRel)
      ) {
        const liveBag = (ns[rootRel] ||= Object.create(null));
        return Promise.resolve(liveBag);
      }
      if (callerRel && !resolvedModules.has(rootRel)) {
        addWaitEdge(callerRel, rootRel);
        existing.finally(() => removeWaitEdge(callerRel, rootRel)).catch(() => {});
      }
      return existing;
    }
    if (!Object.prototype.hasOwnProperty.call(normalizedModules, rootRel)) {
      return Promise.reject(new Error(`托管扩展 ${ext.id} 子模块不存在: ${rootRel}`));
    }

    if (callerRel) {
      addWaitEdge(callerRel, rootRel);
    }

    let discovered: ReturnType<typeof discoverStaticSubgraph>;
    try {
      const queued = new Set<string>(modulePromises.keys());
      discovered = discoverStaticSubgraph(rootRel, queued, false, (targetRel) => {
        if (resolvedModules.has(targetRel)) return false;
        if (callerRel && (targetRel === callerRel || canReachWaitTarget(targetRel, callerRel))) {
          return true;
        }
        return canReachWaitTarget(targetRel, rootRel);
      });
    } catch (err) {
      if (callerRel) removeWaitEdge(callerRel, rootRel);
      return Promise.reject(err);
    }

    const prereqPromises: Array<Promise<unknown>> = [];
    const activePrereqRels: string[] = [];
    for (const depRel of discovered.prereqReadyDeps) {
      const p = modulePromises.get(depRel);
      if (p) {
        prereqPromises.push(p);
        if (!resolvedModules.has(depRel)) {
          activePrereqRels.push(depRel);
          for (const mRel of discovered.postOrder) {
            addWaitEdge(mRel, depRel);
          }
        }
      }
    }

    let chain: Promise<unknown> =
      prereqPromises.length > 0 ? Promise.all(prereqPromises) : Promise.resolve();

    for (const mRel of discovered.postOrder) {
      if (modulePromises.has(mRel)) continue;
      const modPromise = chain.then(() => {
        const precompiled = precompiledInlineModules.get(mRel);
        if (precompiled) {
          precompiledInlineModules.delete(mRel);
          return executeInlineModuleScript(precompiled, graphEntry);
        }
        const syntheticMetaUrl = new URL(
          `/scripts/extensions/third-party/${ext.id}/${mRel}`,
          origin,
        ).href;
        const compiled = compileInlineModuleSource(
          mRel,
          normalizedModules[mRel],
          syntheticMetaUrl,
          discovered.cyclicBackEdges,
          getParsed(mRel),
        );
        rewrittenModules[mRel] = compiled.code;
        return executeInlineModuleScript(compiled, graphEntry);
      });
      modPromise.catch(() => {});
      modPromise
        .finally(() => {
          for (const depRel of activePrereqRels) {
            removeWaitEdge(mRel, depRel);
          }
        })
        .catch(() => {});
      modulePromises.set(mRel, modPromise);
      chain = modPromise;
    }

    const rootPromise =
      modulePromises.get(rootRel) ??
      Promise.reject(new Error(`托管扩展 ${ext.id} 模块调度失败: ${rootRel}`));
    if (callerRel) {
      rootPromise.finally(() => removeWaitEdge(callerRel, rootRel)).catch(() => {});
    }
    return rootPromise;
  };

  const loadInternalUrlMode = (rootRel: string): Promise<Record<string, unknown>> => {
    const existing = modulePromises.get(rootRel);
    if (existing) return existing;
    if (!Object.prototype.hasOwnProperty.call(normalizedModules, rootRel)) {
      return Promise.reject(new Error(`托管扩展 ${ext.id} 子模块不存在: ${rootRel}`));
    }

    const p = (async () => {
      if (!linkedUrlModules.has(rootRel)) {
        const discovered = discoverStaticSubgraph(rootRel, linkedUrlModules, false);
        linkSubgraphUrlMode(
          discovered.postOrder,
          discovered.cyclicBackEdges,
          discovered.cycleTargetModules,
        );
      }
      const targetUrl = graphEntry.urls[rootRel];
      if (!targetUrl) {
        throw new Error(`未找到托管扩展子模块 URL: ${rootRel}`);
      }
      const loaded = (await import(/* @vite-ignore */ targetUrl)) as Record<string, unknown>;
      ns[rootRel] = Object.assign(ns[rootRel] ?? {}, loaded);
      notifyModuleResolved(rootRel, ns[rootRel]);
      return loaded;
    })();
    p.catch(() => {});
    modulePromises.set(rootRel, p);
    return p;
  };

  const executeInlineSyntheticSource = (
    cacheKey: string,
    virtualRel: string,
    sourceText: string,
    metaUrl: string,
    callerRel?: string,
  ): Promise<Record<string, unknown>> => {
    const existing = blobImportPromises.get(cacheKey);
    if (existing) return existing;
    if (callerRel) addWaitEdge(callerRel, virtualRel);
    const p = (async () => {
      const cleanSrc = String(sourceText ?? '').replace(/^\uFEFF/, '');
      const compiled = compileInlineModuleSource(
        virtualRel,
        cleanSrc,
        metaUrl,
        new Set<string>(),
        undefined,
        true,
      );
      return executeInlineModuleScript(compiled, graphEntry);
    })();
    p.catch(() => {
      blobImportPromises.delete(cacheKey);
    });
    if (callerRel) {
      p.finally(() => removeWaitEdge(callerRel, virtualRel)).catch(() => {});
    }
    blobImportPromises.set(cacheKey, p);
    return p;
  };

  const graphEntry: GlobalExtGraphRegistryEntry = {
    urlMode,
    urls: moduleUrls,
    ns,
    modulePromises,
    blobImportPromises,
    pendingInlineRuns,
    starExportListeners,
    resolvedModules,
    blobUrls,
    import: urlMode === 'inline-script' ? loadInternalInline : loadInternalUrlMode,
    importUmd: createUmdImporter(normalizedModules, (path, factory) => {
      if (g.__TAVERN_EXT_GRAPHS__?.[graphId] !== graphEntry) throw new Error('扩展已卸载');
      const url = new URL('/scripts/extensions/third-party/' + ext.id + '/' + path, origin).href;
      return executeInlineSyntheticSource('umd:' + path, '__umd__/' + path, factory, url);
    }, opts?.libraries),
    dynamicImport: async (fromRel: string, rawSpec: unknown, stStub?: unknown) => {
      const specStr = String(rawSpec ?? '').trim();
      if (!specStr) {
        throw new Error(`托管扩展 ${ext.id} 动态导入路径为空`);
      }

      if (urlMode === 'inline-script') {
        if (/^blob:/i.test(specStr)) {
          const cached = blobImportPromises.get(specStr);
          if (cached) return cached;
          const capturedBlob = getCapturedBlobForUrl(specStr);
          if (capturedBlob) {
            const blobSource = await capturedBlob.text();
            const virtualRel = `__blob__/${nextInlineRunId()}.mjs`;
            return executeInlineSyntheticSource(specStr, virtualRel, blobSource, specStr, fromRel);
          }
        }
        if (/^data:/i.test(specStr)) {
          const cached = blobImportPromises.get(specStr);
          if (cached) return cached;
          const decoded = decodeDataUrlJsSource(specStr);
          if (decoded !== null) {
            const virtualRel = `__data__/${nextInlineRunId()}.mjs`;
            return executeInlineSyntheticSource(specStr, virtualRel, decoded, specStr, fromRel);
          }
        }
      }

      const classified = sources.classify(fromRel, specStr);
      if (classified.kind === 'st-host') {
        return stStub ?? {};
      }
      if (classified.kind === 'internal') {
        if (!classified.resolvedRelPath) {
          throw new Error(`托管扩展 ${ext.id} 动态导入子模块不存在: ${specStr}`);
        }
        return graphEntry.import(classified.resolvedRelPath, fromRel);
      }
      return import(/* @vite-ignore */ specStr);
    },
    markStarted: (runToken: string) => {
      pendingInlineRuns.get(runToken)?.markStarted();
    },
    resolveMod: (runToken: string, modNs: Record<string, unknown>) => {
      const pending = pendingInlineRuns.get(runToken);
      if (!pending) return;
      notifyModuleResolved(pending.modRel, modNs);
      pending.resolve(modNs);
    },
    rejectMod: (runToken: string, err: unknown) => {
      const pending = pendingInlineRuns.get(runToken);
      if (!pending) return;
      pending.reject(err);
    },
    onModuleResolved: (relPath: string, cb: (modNs: Record<string, unknown>) => void) => {
      if (resolvedModules.has(relPath) && ns[relPath]) {
        cb(ns[relPath]);
        return;
      }
      const list = starExportListeners.get(relPath);
      if (list) list.push(cb);
      else starExportListeners.set(relPath, [cb]);
    },
    dispose: () => {
      for (const pending of Array.from(pendingInlineRuns.values())) {
        pending.reject(new Error(`托管扩展 ${ext.id} 运行图谱已释放`));
      }
      pendingInlineRuns.clear();
      for (const u of blobUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
      blobUrls.length = 0;
      starExportListeners.clear();
      waitingEdges.clear();
      blobImportPromises.clear();
      resolvedModules.clear();
      modulePromises.clear();
      for (const k of Object.keys(ns)) delete ns[k];
      for (const k of Object.keys(moduleUrls)) delete moduleUrls[k];
    },
  };

  g.__TAVERN_EXT_GRAPHS__[graphId] = graphEntry;

  // Pass 1: Static-only DFS from entry module (strictly lazy for dynamic imports in `inline-script` and `data` modes)
  const initialDiscovery = discoverStaticSubgraph(
    entryRel,
    new Set<string>(),
    urlMode === 'blob',
  );

  // Pass 2: Compile / link initial static post-order modules
  if (urlMode === 'inline-script') {
    for (const modRel of initialDiscovery.postOrder) {
      const syntheticMetaUrl = new URL(
        `/scripts/extensions/third-party/${ext.id}/${modRel}`,
        origin,
      ).href;
      const compiled = compileInlineModuleSource(
        modRel,
        normalizedModules[modRel],
        syntheticMetaUrl,
        initialDiscovery.cyclicBackEdges,
        getParsed(modRel),
      );
      rewrittenModules[modRel] = compiled.code;
      moduleUrls[modRel] = `tavern-ext://${ext.id}/${modRel}`;
      precompiledInlineModules.set(modRel, compiled);
    }
  } else {
    linkSubgraphUrlMode(
      initialDiscovery.postOrder,
      initialDiscovery.cyclicBackEdges,
      initialDiscovery.cycleTargetModules,
    );
  }

  const entryMetaUrl = new URL(
    `/scripts/extensions/third-party/${ext.id}/${entryRel}`,
    origin,
  ).href;

  const dispose = () => {
    disposeManagedExtensionGraph(graphId);
  };

  const linked: LinkedManagedExtensionGraph = {
    graphId,
    entryRelPath: entryRel,
    entryUrl: moduleUrls[entryRel],
    blobUrls,
    entryMetaUrl,
    moduleUrls,
    rewrittenModules,
    eagerPostOrder: initialDiscovery.postOrder,
    urlMode,
    dispose,
  };

  return { linked, graphEntry, precompiledInlineModules };
}

export function linkManagedExtensionModuleGraph(
  ext: { id: string; jsFile: string },
  modules: Record<string, string>,
  rawOrigin?: string,
  opts?: GraphOptions,
): LinkedManagedExtensionGraph {
  return buildManagedExtensionModuleGraphInternal(ext, modules, rawOrigin, opts).linked;
}

/**
 * Executes a managed SillyTavern extension module graph in a CSP-safe way:
 * - In browser/WebView environments (`urlMode: 'inline-script'`), compiles static dependencies
 *   in topological post-order and executes them via inline `<script type="module">` tags
 *   (zero `blob:` import, zero `data:` import, zero `eval`/`new Function`), while keeping
 *   dynamic `import(...)` strictly lazy & memoized and supporting `blob:`/`data:` dynamic
 *   module fallbacks via `getCapturedBlobForUrl`.
 * - In Node/Vitest environments without a DOM (`urlMode: 'data'`), executes via data URLs.
 */
export async function executeManagedExtensionModuleGraph(
  ext: { id: string; jsFile: string },
  modules: Record<string, string>,
  rawOrigin?: string,
  opts?: GraphOptions,
): Promise<ExecutedManagedExtensionGraph> {
  const { linked, graphEntry } = buildManagedExtensionModuleGraphInternal(
    ext,
    modules,
    rawOrigin,
    opts,
  );

  try {
    let entryNs: Record<string, unknown>;
    if (linked.urlMode === 'inline-script') {
      if (typeof document === 'undefined') {
        throw new Error('inline-script 模式需要浏览器 DOM 环境');
      }
      entryNs = await graphEntry.import(linked.entryRelPath);
    } else {
      entryNs = await graphEntry.import(linked.entryRelPath);
    }
    return {
      graphId: linked.graphId,
      entryRelPath: linked.entryRelPath,
      entryMetaUrl: linked.entryMetaUrl,
      namespace: entryNs,
      urlMode: linked.urlMode,
      blobUrls: linked.blobUrls,
      dispose: linked.dispose,
    };
  } catch (err) {
    linked.dispose();
    throw err;
  }
}
