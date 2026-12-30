import { z } from 'zod';
import { withHelperScriptIds } from '../../core/helper-scripts.js';
import { parseHelperScriptImportJson } from '../../core/tavern-helper-compat.js';
import type { TavernHelperScript } from '../../core/types.js';
import { getCachedHelperOrigins } from './asset-metadata.js';
import type { ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';
import { parseJsonText, type ConsumeUpload } from './uploads.js';

type Dependencies = Pick<
  ActionContext,
  'registerAppAction' | 'storage' | 'buildBootstrapPayload' | 'importBootstrapPayload' | 'syncAppResourceMetadata'
>;

export function registerHelperActions(deps: Dependencies, consumeUploadPayload: ConsumeUpload) {
  const {
    registerAppAction,
    storage,
    buildBootstrapPayload,
    importBootstrapPayload,
    syncAppResourceMetadata,
  } = deps;

  registerAppAction(
    'story_app_import_helper_script',
    {
      title: 'Import Standalone TavernHelper Script',
      description: 'Import a standalone TavernHelper script JSON (type: script / folder / array) into global helper scripts.',
      inputSchema: {
        filename: z.string(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        mode: z.enum(['append', 'replace']).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ filename, jsonText, uploadId, mode }) => {
      const resolvedJson = uploadId ? consumeUploadPayload(uploadId) : jsonText;
      if (!resolvedJson) throw new Error('Missing helper script payload');
      const raw = parseJsonText(resolvedJson);
      const fallbackName = filename.replace(/\.json$/i, '');
      const imported = parseHelperScriptImportJson(raw, fallbackName, { preserveMissingId: true });
      const existing = mode === 'replace' ? [] : storage.getGlobalHelperScripts();
      const merged = [...existing];
      const preExistingCount = existing.length;
      const replacedIndices = new Set<number>();
      const addedIndices = new Set<number>();
      const updatedPreExisting = new Set<number>();
      const batchTs = Date.now();
      let batchSeq = 0;
      for (const script of imported) {
        const seq = batchSeq++;
        const hasExplicitId = Boolean(script.id);
        // When the imported script carries an explicit id, deduplicate strictly by id (never overwrite a differently-ID'd script by name).
        // Only scripts without an explicit id fall back to matching pre-existing entries by name.
        let idx = hasExplicitId ? merged.findIndex((cur) => cur.id && cur.id === script.id) : -1;
        if (!hasExplicitId && script.name) {
          idx = merged.findIndex(
            (cur, i) => i < preExistingCount && !replacedIndices.has(i) && cur.name === script.name,
          );
        }
        const resolvedScript: TavernHelperScript = hasExplicitId
          ? script
          : {
              ...script,
              id: (idx >= 0 && merged[idx].id) ? merged[idx].id : `global-script-${batchTs}-${seq}`,
            };
        if (idx >= 0) {
          merged[idx] = resolvedScript;
          replacedIndices.add(idx);
          if (idx < preExistingCount) updatedPreExisting.add(idx);
        } else {
          const newIdx = merged.length;
          merged.push(resolvedScript);
          addedIndices.add(newIdx);
        }
      }
      const origins = new Set<string>();
      for (const idx of [...addedIndices, ...updatedPreExisting]) {
        const sc = merged[idx];
        if (sc) {
          for (const o of getCachedHelperOrigins(sc)) origins.add(o);
        }
      }
      const effectiveCount = addedIndices.size + updatedPreExisting.size;
      storage.saveGlobalHelperScripts(merged);
      return {
        content: [{ type: 'text', text: `Imported ${effectiveCount} global helper script(s)` }],
        structuredContent: {
          ...importBootstrapPayload({ resourceOrigins: Array.from(origins) }),
          importedCount: effectiveCount,
          addedCount: addedIndices.size,
          updatedCount: updatedPreExisting.size,
        },
      };
    },
  );

  function resolveGlobalHelperScriptIndex(
    scripts: TavernHelperScript[],
    id: string | undefined,
    index: number | undefined,
  ): number {
    if (id !== undefined) {
      const directIdx = scripts.findIndex((s) => s.id === id);
      if (directIdx >= 0) return directIdx;
      const config = storage.getConfig();
      const activePreset = config.activePresetId ? storage.getPreset(config.activePresetId) : null;
      const activeCard = config.activeCardId ? storage.getCard(config.activeCardId) : null;
      const globalWithIds = withHelperScriptIds([
        ...scripts,
        ...(activePreset?.tavernHelperScripts ?? []),
        ...(activeCard?.tavernHelperScripts ?? []),
      ]).slice(0, scripts.length);
      if (index !== undefined && index >= 0 && index < scripts.length) {
        if (globalWithIds[index]?.id === id || (!scripts[index].id && /^script-\d+(?:#\d+)?$/.test(id))) {
          return index;
        }
      }
      const synthIdx = globalWithIds.findIndex((s) => s.id === id);
      if (synthIdx >= 0) return synthIdx;
      throw new Error(`Global helper script not found: ${id}`);
    }
    if (index !== undefined) {
      if (index < 0 || index >= scripts.length) {
        throw new Error(`Global helper script index out of range: ${index}`);
      }
      return index;
    }
    throw new Error('Missing global helper script id or index');
  }

  registerAppAction(
    'story_app_toggle_global_helper',
    {
      title: 'Toggle Global Helper Script',
      description: 'Enable or disable a global TavernHelper script.',
      inputSchema: {
        index: z.number().int().nonnegative().optional(),
        id: z.string().optional(),
        enabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ index, id, enabled }) => {
      const scripts = storage.getGlobalHelperScripts();
      const targetIdx = resolveGlobalHelperScriptIndex(scripts, id, index);
      const next = scripts.map((s, i) => (i === targetIdx ? { ...s, enabled } : s));
      storage.saveGlobalHelperScripts(next);
      syncAppResourceMetadata();
      return {
        content: [{ type: 'text', text: 'global helper script toggled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_delete_global_helper',
    {
      title: 'Delete Global Helper Script',
      description: 'Delete a global TavernHelper script by id or index.',
      inputSchema: {
        index: z.number().int().nonnegative().optional(),
        id: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ index, id }) => {
      const scripts = storage.getGlobalHelperScripts();
      const targetIdx = resolveGlobalHelperScriptIndex(scripts, id, index);
      const next = scripts.filter((_, i) => i !== targetIdx);
      storage.saveGlobalHelperScripts(next);
      syncAppResourceMetadata();
      return {
        content: [{ type: 'text', text: 'global helper script deleted' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );
}
