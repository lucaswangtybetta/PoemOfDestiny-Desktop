import { collectExtensionFrameEdits } from './extension-frame';
import { collectUmdLoaderEdits } from './extension-umd';
import { scanModuleImportExportStatements, collectDeclaredExportBindings } from './extension-parser';
import type { createExtensionSources } from './extension-sources';
import {
  collectSourceMapStripEdits, convertCyclicImportClause, convertImportClauseToTargetExpr,
  collectImportMetaEdits, replaceRanges, ST_MODULE_STUB_PREAMBLE,
} from './extension-rewrite';

export interface InlineModPending {
  modRel: string;
  resolve: (ns: Record<string, unknown>) => void;
  reject: (err: unknown) => void;
  markStarted: () => void;
  cleanup: () => void;
}

export interface CompiledInlineModule {
  modRel: string;
  code: string;
  runToken: string;
  sourceUrl: string;
}

// 所有图共用一条编译队列和同一序列号。编译异常经 window 事件回传，不能把它误认成其他模块的失败。
let inlineRunCounter = 0;
let inlineCompileGate: Promise<void> = Promise.resolve();

export function nextInlineRunId(): number {
  return ++inlineRunCounter;
}

function acquireInlineCompileSlot(): Promise<() => void> {
  const prev = inlineCompileGate;
  let releaseFn!: () => void;
  const next = new Promise<void>((resolve) => {
    releaseFn = resolve;
  });
  inlineCompileGate = prev.then(() => next);
  return prev.then(() => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseFn();
    };
  });
}

function buildInlineSourceUrl(extId: string, modRel: string, runToken: string): string {
  const safeExt = encodeURIComponent(extId);
  const safeRel = modRel
    .replace(/[\r\n]/g, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `tavern-ext://${safeExt}/${safeRel}?run=${encodeURIComponent(runToken)}`;
}

export async function executeInlineModuleScript(
  compiled: CompiledInlineModule,
  graphEntry: { pendingInlineRuns: Map<string, InlineModPending> },
): Promise<Record<string, unknown>> {
  if (typeof document === 'undefined') {
    throw new Error('inline-script 托管扩展执行模式需要浏览器 DOM 环境');
  }
  const mountTarget = document.head || document.documentElement || document.body;
  if (!mountTarget) {
    throw new Error('文档缺少可挂载节点，无法执行托管扩展模块');
  }

  const releaseCompileSlot = await acquireInlineCompileSlot();

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    let settled = false;
    let started = false;
    let scriptEl: HTMLScriptElement | null = null;
    let unstartedTimer: ReturnType<typeof setTimeout> | null = null;

    const detachCompileListeners = () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('error', onWindowError, true);
      }
      document.removeEventListener('securitypolicyviolation', onCspViolation, true);
      if (unstartedTimer !== null) {
        clearTimeout(unstartedTimer);
        unstartedTimer = null;
      }
      releaseCompileSlot();
    };

    const cleanup = () => {
      detachCompileListeners();
      if (scriptEl) {
        try {
          scriptEl.remove();
        } catch {
          // ignore DOM removal failure
        }
        scriptEl = null;
      }
    };

    const settleResolve = (ns: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      graphEntry.pendingInlineRuns.delete(compiled.runToken);
      cleanup();
      resolve(ns);
    };

    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      graphEntry.pendingInlineRuns.delete(compiled.runToken);
      cleanup();
      reject(err);
    };

    const onWindowError = (ev: Event) => {
      if (settled || started) return;
      const errEv = ev as ErrorEvent;
      const filename = typeof errEv.filename === 'string' ? errEv.filename : '';
      const message = typeof errEv.message === 'string' ? errEv.message : '';
      const errObj = errEv.error;
      const stack = errObj instanceof Error && typeof errObj.stack === 'string' ? errObj.stack : '';

      const matchesSourceUrl =
        filename === compiled.sourceUrl ||
        (stack.length > 0 && stack.includes(compiled.sourceUrl));
      const isSyntaxLike =
        (typeof SyntaxError !== 'undefined' && errObj instanceof SyntaxError) ||
        /\bSyntaxError\b/i.test(message);
      const docUrl = typeof window !== 'undefined' ? window.location?.href ?? '' : '';
      const baseUri = document.baseURI ?? '';
      const matchesInlineDoc =
        !filename || filename === docUrl || filename === baseUri;

      if (matchesSourceUrl || (isSyntaxLike && matchesInlineDoc)) {
        if (typeof errEv.preventDefault === 'function') {
          errEv.preventDefault();
        }
        const err =
          errObj instanceof Error
            ? errObj
            : new SyntaxError(message || `模块编译失败: ${compiled.modRel}`);
        settleReject(err);
      }
    };

    const onCspViolation = (ev: Event) => {
      if (settled || started) return;
      const cspEv = ev as SecurityPolicyViolationEvent;
      const directive = String(cspEv.effectiveDirective || cspEv.violatedDirective || '').toLowerCase();
      const blocked = String(cspEv.blockedURI || '').toLowerCase();
      if (
        (directive.startsWith('script-src') || directive.startsWith('default-src')) &&
        (blocked === 'inline' || blocked === '' || blocked === 'eval')
      ) {
        settleReject(
          new Error(
            `CSP 拦截了内联模块脚本 (${compiled.modRel}): ${directive} blocked ${blocked || 'inline'}`,
          ),
        );
      }
    };

    graphEntry.pendingInlineRuns.set(compiled.runToken, {
      modRel: compiled.modRel,
      resolve: settleResolve,
      reject: settleReject,
      markStarted: () => {
        if (started || settled) return;
        started = true;
        detachCompileListeners();
      },
      cleanup,
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('error', onWindowError, true);
    }
    document.addEventListener('securitypolicyviolation', onCspViolation, true);

    unstartedTimer = setTimeout(() => {
      if (!started && !settled) {
        settleReject(
          new Error(`托管扩展模块 ${compiled.modRel} 编译或启动超时（可能存在语法错误或被宿主拦截）`),
        );
      }
    }, 15_000);

    try {
      scriptEl = document.createElement('script');
      scriptEl.type = 'module';
      scriptEl.dataset.tavernManagedExtModule = '1';
      scriptEl.textContent = compiled.code;
      mountTarget.appendChild(scriptEl);
    } catch (domErr) {
      settleReject(domErr);
    }
  });
}

// 只生成代码。运行与销毁时序由 extension-graph 管理，脚本实际挂载走 executeInlineModuleScript。
export function createInlineCompiler(graphId: string, sources: ReturnType<typeof createExtensionSources>) {
  const { ext, classify, getParsed } = sources;
  return (
    modRel: string,
    src: string,
    syntheticMetaUrl: string,
    cyclicBackEdges: Set<string>,
    parsedInput?: ReturnType<typeof scanModuleImportExportStatements>,
    isSyntheticBlobModule = false,
  ): CompiledInlineModule => {
    const { analysis, statements, exports: parsedExports } =
      parsedInput ?? scanModuleImportExportStatements(src);

    const edits: Array<{ start: number; end: number; replacement: string }> = [
      ...collectSourceMapStripEdits(src, analysis.nonCodeSpans),
      ...collectExtensionFrameEdits(src, sources.origin),
      ...(!isSyntheticBlobModule ? collectUmdLoaderEdits(src) : []),
    ];

    let needsStStub = false;
    let needsDynamicExprHelper = false;
    let needsCycleHelpers = false;
    let needsExportStarHelper = false;
    let extImpCounter = 0;

    const hoistedFunctionGetters: string[] = [];
    const deferredExportGetters: string[] = [];
    const hoistedImportStmts: string[] = [];
    const starExportStmts: string[] = [];
    const ownExplicitExportNames = new Set<string>();
    const seenGetterNames = new Set<string>();

    const pushGetter = (targetList: string[], exported: string, getterExpr: string) => {
      ownExplicitExportNames.add(exported);
      if (seenGetterNames.has(exported)) return;
      seenGetterNames.add(exported);
      targetList.push(
        `__TAVERN_EXPORT_GET__(${JSON.stringify(exported)}, ${getterExpr});`,
      );
    };

    edits.push(...collectImportMetaEdits(analysis));

    const isInlineSyntheticSpec = (spec: string): boolean =>
      /^(?:blob:|data:)/i.test(spec.trim());

    // 1. Rewrite import statements & dynamic imports
    for (const stmt of statements) {
      if (stmt.kind === 'export-from') continue;

      if (stmt.kind === 'dynamic-import-expr') {
        needsStStub = true;
        needsDynamicExprHelper = true;
        edits.push({
          start: stmt.start,
          end: stmt.end,
          replacement: `__TAVERN_DYN_IMPORT__(${JSON.stringify(modRel)})`,
        });
        continue;
      }

      const classified = classify(modRel, stmt.spec);

      if (classified.kind === 'external') {
        const useInlineSynthetic = isInlineSyntheticSpec(stmt.spec);
        if (useInlineSynthetic) {
          needsStStub = true;
          needsDynamicExprHelper = true;
        }
        const loadExpr = useInlineSynthetic
          ? `__TAVERN_DYN_IMPORT__(${JSON.stringify(modRel)})(${JSON.stringify(stmt.spec)})`
          : `import(${JSON.stringify(stmt.spec)})`;
        if (stmt.kind === 'static-import') {
          const tmp = `__tavern_ext_imp_${extImpCounter++}__`;
          hoistedImportStmts.push(
            `const ${tmp} = await ${loadExpr};`,
            convertImportClauseToTargetExpr(stmt.clause ?? '', tmp, true),
          );
          edits.push({ start: stmt.start, end: stmt.end, replacement: ';' });
        } else if (stmt.kind === 'side-effect-import') {
          hoistedImportStmts.push(`await ${loadExpr};`);
          edits.push({ start: stmt.start, end: stmt.end, replacement: ';' });
        } else if (stmt.kind === 'dynamic-import' && useInlineSynthetic) {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: loadExpr,
          });
        }
        continue;
      }

      if (classified.kind === 'st-host') {
        needsStStub = true;
        if (stmt.kind === 'static-import') {
          hoistedImportStmts.push(
            convertImportClauseToTargetExpr(stmt.clause ?? '', '__TAVERN_ST_MODULE_STUB__', false),
          );
          edits.push({ start: stmt.start, end: stmt.end, replacement: ';' });
        } else if (stmt.kind === 'side-effect-import') {
          hoistedImportStmts.push('void __TAVERN_ST_MODULE_STUB__;');
          edits.push({ start: stmt.start, end: stmt.end, replacement: ';' });
        } else if (stmt.kind === 'dynamic-import') {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: 'Promise.resolve(__TAVERN_ST_MODULE_STUB__)',
          });
        }
        continue;
      }

      // Internal extension module
      const targetRel = classified.resolvedRelPath;
      if (!targetRel) {
        if (stmt.kind === 'dynamic-import') {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: `Promise.reject(new Error(${JSON.stringify(
              `托管扩展 ${ext.id} 子模块不存在: ${classified.candidateRelPath}`,
            )}))`,
          });
        } else {
          throw new Error(
            `托管扩展 ${ext.id} 模块 ${modRel} 引用的子模块不存在: ${stmt.spec}`,
          );
        }
        continue;
      }

      if (stmt.kind === 'dynamic-import') {
        edits.push({
          start: stmt.start,
          end: stmt.end,
          replacement: `__TAVERN_GRAPH_REG__.import(${JSON.stringify(targetRel)}, ${JSON.stringify(modRel)})`,
        });
        continue;
      }

      const targetJson = JSON.stringify(targetRel);
      const isCycleEdge = !isSyntheticBlobModule && cyclicBackEdges.has(`${modRel}=>${targetRel}`);
      if (!isCycleEdge) {
        if (isSyntheticBlobModule) {
          // A dynamically created Blob module statically importing an extension submodule loads it via graph.import
          const tmp = `__tavern_ext_imp_${extImpCounter++}__`;
          hoistedImportStmts.push(
            `const ${tmp} = await __TAVERN_GRAPH_REG__.import(${targetJson}, ${JSON.stringify(modRel)});`,
          );
          if (stmt.kind === 'static-import') {
            hoistedImportStmts.push(convertImportClauseToTargetExpr(stmt.clause ?? '', tmp, true));
          }
        } else {
          const targetExpr = `__TAVERN_GRAPH_REG__.ns[${targetJson}]`;
          if (stmt.kind === 'static-import') {
            hoistedImportStmts.push(
              convertImportClauseToTargetExpr(stmt.clause ?? '', targetExpr, true),
            );
          } else if (stmt.kind === 'side-effect-import') {
            hoistedImportStmts.push(`void ${targetExpr};`);
          }
        }
        edits.push({ start: stmt.start, end: stmt.end, replacement: ';' });
      } else {
        needsCycleHelpers = true;
        if (stmt.kind === 'static-import') {
          hoistedImportStmts.push(convertCyclicImportClause(stmt.clause ?? '', targetJson));
        } else if (stmt.kind === 'side-effect-import') {
          hoistedImportStmts.push(`void __TAVERN_CYCLE_NS__(${targetJson});`);
        }
        edits.push({ start: stmt.start, end: stmt.end, replacement: ';' });
      }
    }

    // 2. Rewrite ALL ES2024 top-level `export` forms into live getter namespace bindings
    for (const exp of parsedExports) {
      switch (exp.kind) {
        case 'export-function': {
          edits.push({ start: exp.start, end: exp.declStart, replacement: '' });
          pushGetter(hoistedFunctionGetters, exp.name, `() => ${exp.name}`);
          break;
        }
        case 'export-default-function': {
          edits.push({ start: exp.start, end: exp.declStart, replacement: '' });
          if (exp.name) {
            pushGetter(hoistedFunctionGetters, 'default', `() => ${exp.name}`);
          } else {
            if (exp.insertNameAt !== undefined) {
              edits.push({
                start: exp.insertNameAt,
                end: exp.insertNameAt,
                replacement: ' __tavern_default_export__',
              });
            }
            pushGetter(hoistedFunctionGetters, 'default', '() => __tavern_default_export__');
          }
          break;
        }
        case 'export-class': {
          edits.push({ start: exp.start, end: exp.declStart, replacement: '' });
          pushGetter(deferredExportGetters, exp.name, `() => ${exp.name}`);
          break;
        }
        case 'export-default-class': {
          edits.push({ start: exp.start, end: exp.declStart, replacement: '' });
          if (exp.name) {
            pushGetter(deferredExportGetters, 'default', `() => ${exp.name}`);
          } else {
            if (exp.insertNameAt !== undefined) {
              edits.push({
                start: exp.insertNameAt,
                end: exp.insertNameAt,
                replacement: ' __tavern_default_export__',
              });
            }
            pushGetter(deferredExportGetters, 'default', '() => __tavern_default_export__');
          }
          break;
        }
        case 'export-var': {
          edits.push({ start: exp.start, end: exp.declStart, replacement: '' });
          for (const name of exp.names) {
            pushGetter(deferredExportGetters, name, `() => ${name}`);
          }
          break;
        }
        case 'export-default-expr': {
          edits.push({
            start: exp.start,
            end: exp.defaultEnd,
            replacement: 'const __tavern_default_export__ = ',
          });
          pushGetter(deferredExportGetters, 'default', '() => __tavern_default_export__');
          break;
        }
        case 'export-named-local': {
          edits.push({ start: exp.start, end: exp.end, replacement: ';' });
          for (const item of exp.items) {
            pushGetter(deferredExportGetters, item.exported, `() => ${item.local}`);
          }
          break;
        }
        case 'export-star-as-from':
        case 'export-named-from':
        case 'export-star-from': {
          edits.push({ start: exp.start, end: exp.end, replacement: ';' });
          const classified = classify(modRel, exp.spec);
          let targetExpr: string;
          let cycleTargetRel: string | null = null;

          if (classified.kind === 'st-host') {
            needsStStub = true;
            targetExpr = '__TAVERN_ST_MODULE_STUB__';
          } else if (classified.kind === 'external') {
            const tmp = `__tavern_ext_imp_${extImpCounter++}__`;
            const useInlineSynthetic = isInlineSyntheticSpec(exp.spec);
            if (useInlineSynthetic) {
              needsStStub = true;
              needsDynamicExprHelper = true;
            }
            const loadExpr = useInlineSynthetic
              ? `__TAVERN_DYN_IMPORT__(${JSON.stringify(modRel)})(${JSON.stringify(exp.spec)})`
              : `import(${JSON.stringify(exp.spec)})`;
            hoistedImportStmts.push(`const ${tmp} = await ${loadExpr};`);
            targetExpr = tmp;
          } else {
            const targetRel = classified.resolvedRelPath;
            if (!targetRel) {
              throw new Error(
                `托管扩展 ${ext.id} 模块 ${modRel} 重导出的子模块不存在: ${exp.spec}`,
              );
            }
            const targetJson = JSON.stringify(targetRel);
            if (isSyntheticBlobModule) {
              const tmp = `__tavern_ext_imp_${extImpCounter++}__`;
              hoistedImportStmts.push(
                `const ${tmp} = await __TAVERN_GRAPH_REG__.import(${targetJson}, ${JSON.stringify(modRel)});`,
              );
              targetExpr = tmp;
            } else if (cyclicBackEdges.has(`${modRel}=>${targetRel}`)) {
              needsCycleHelpers = true;
              cycleTargetRel = targetRel;
              targetExpr = `__TAVERN_CYCLE_NS__(${targetJson})`;
            } else {
              targetExpr = `__TAVERN_GRAPH_REG__.ns[${targetJson}]`;
            }
          }

          if (exp.kind === 'export-star-as-from') {
            pushGetter(deferredExportGetters, exp.exported, `() => ${targetExpr}`);
          } else if (exp.kind === 'export-named-from') {
            for (const item of exp.items) {
              pushGetter(
                deferredExportGetters,
                item.exported,
                `() => ${targetExpr}[${JSON.stringify(item.imported)}]`,
              );
            }
          } else {
            // `export * from '...'`
            needsExportStarHelper = true;
            if (cycleTargetRel) {
              const targetParsed = getParsed(cycleTargetRel);
              const targetBindings = collectDeclaredExportBindings(targetParsed.exports);
              const targetJson = JSON.stringify(cycleTargetRel);
              for (const b of [
                ...targetBindings.hoistedFunctions,
                ...targetBindings.deferredBindings,
              ]) {
                if (b.exported === 'default' || ownExplicitExportNames.has(b.exported)) continue;
                starExportStmts.push(
                  `if (!Object.prototype.hasOwnProperty.call(__TAVERN_SELF_NS__, ${JSON.stringify(b.exported)})) __TAVERN_EXPORT_GET__(${JSON.stringify(b.exported)}, () => __TAVERN_GRAPH_REG__.ns[${targetJson}][${JSON.stringify(b.exported)}]);`,
                );
              }
              starExportStmts.push(
                `__TAVERN_GRAPH_REG__.onModuleResolved(${targetJson}, __TAVERN_EXPORT_STAR__);`,
              );
            } else {
              starExportStmts.push(`__TAVERN_EXPORT_STAR__(${targetExpr});`);
            }
          }
          break;
        }
      }
    }

    const rewrittenBody = replaceRanges(src, edits);
    const runToken = `${graphId}::${modRel}::${nextInlineRunId()}`;
    const sourceUrl = buildInlineSourceUrl(ext.id, modRel, runToken);
    const graphJson = JSON.stringify(graphId);
    const modRelJson = JSON.stringify(modRel);
    const runTokenJson = JSON.stringify(runToken);

    const outerPreamble: string[] = [
      `const __TAVERN_GRAPH_REG__ = globalThis.__TAVERN_EXT_GRAPHS__?.[${graphJson}];`,
      'if (__TAVERN_GRAPH_REG__) {',
      `const __TAVERN_EXT_META_URL__ = ${JSON.stringify(syntheticMetaUrl)};`,
      `const __TAVERN_SELF_NS__ = (__TAVERN_GRAPH_REG__.ns[${modRelJson}] ||= Object.create(null));`,
      'const __TAVERN_EXPORT_GET__ = (k, fn) => { Object.defineProperty(__TAVERN_SELF_NS__, k, { enumerable: true, configurable: true, get: fn }); };',
    ];
    if (needsExportStarHelper) {
      outerPreamble.push(
        [
          'const __TAVERN_EXPORT_STAR__ = (sourceNs) => {',
          "  if (!sourceNs || typeof sourceNs !== 'object') return;",
          '  for (const key of Object.keys(sourceNs)) {',
          "    if (key === 'default' || Object.prototype.hasOwnProperty.call(__TAVERN_SELF_NS__, key)) continue;",
          '    __TAVERN_EXPORT_GET__(key, () => sourceNs[key]);',
          '  }',
          '};',
        ].join('\n'),
      );
    }
    if (needsStStub) {
      outerPreamble.push(ST_MODULE_STUB_PREAMBLE);
    }
    if (needsDynamicExprHelper) {
      outerPreamble.push(
        'const __TAVERN_DYN_IMPORT__ = (fromRel) => (spec) => __TAVERN_GRAPH_REG__.dynamicImport(fromRel, spec, __TAVERN_ST_MODULE_STUB__);',
      );
    }
    if (needsCycleHelpers) {
      outerPreamble.push(
        [
          'const __TAVERN_CYCLE_NS__ = (rel) => {',
          '  const bag = (__TAVERN_GRAPH_REG__.ns[rel] ||= Object.create(null));',
          '  return new Proxy(bag, { get(t, p) { return t[p]; } });',
          '};',
          'const __TAVERN_CYCLE_BIND__ = (rel, key) => {',
          '  const bag = (__TAVERN_GRAPH_REG__.ns[rel] ||= Object.create(null));',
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

    const tryBodyParts: string[] = [
      `__TAVERN_GRAPH_REG__.markStarted(${runTokenJson});`,
      ...hoistedFunctionGetters,
      ...deferredExportGetters,
      ...hoistedImportStmts,
      ...starExportStmts,
      rewrittenBody,
      ';',
      `__TAVERN_GRAPH_REG__.resolveMod(${runTokenJson}, __TAVERN_SELF_NS__);`,
    ];

    const finalCode = [
      ...outerPreamble,
      'try {',
      ...tryBodyParts,
      '} catch (__tavern_mod_err__) {',
      `__TAVERN_GRAPH_REG__.rejectMod(${runTokenJson}, __tavern_mod_err__);`,
      '}',
      '}',
      `//# sourceURL=${sourceUrl}`,
      '',
    ].join('\n');

    return { modRel, code: finalCode, runToken, sourceUrl };
  };
}
