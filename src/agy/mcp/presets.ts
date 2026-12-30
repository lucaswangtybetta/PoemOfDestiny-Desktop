import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { fromTavernPreset, toTavernPreset } from '../../core/tavern-helper-compat.js';
import type { Preset, TavernHelperScript } from '../../core/types.js';
import { findPresetByNameOrInUse, withRegexScripts } from './asset-metadata.js';
import type { ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';
import { parseJsonText, type ConsumeUpload } from './uploads.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage' | 'buildBootstrapPayload' | 'syncAppResourceMetadata'>;

export function registerPresetActions(deps: Dependencies, consumeUploadPayload: ConsumeUpload) {
  const { registerAppAction, storage, buildBootstrapPayload, syncAppResourceMetadata } = deps;

  registerAppAction(
    'story_app_toggle_preset_prompt',
    {
      title: 'Toggle Preset Prompt Item',
      description: 'Enable or disable a single prompt item inside a preset.',
      inputSchema: {
        presetId: z.string(),
        identifier: z.string(),
        enabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ presetId, identifier, enabled }) => {
      const preset = storage.getPreset(presetId);
      if (!preset) throw new Error(`Preset not found: ${presetId}`);
      const idx = preset.prompts.findIndex((p) => p.identifier === identifier);
      if (idx >= 0) {
        const nextItem = { ...preset.prompts[idx], enabled };
        if (enabled) delete nextItem.unused;
        const nextPrompts = [...preset.prompts];
        nextPrompts[idx] = nextItem;
        storage.savePreset({ ...preset, prompts: nextPrompts });
      }
      return {
        content: [{ type: 'text', text: 'updated' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_get_preset_prompt',
    {
      title: 'Get Preset Prompt Full Content',
      description: 'Fetch the full content and metadata of a single prompt item inside a preset for inline editing.',
      inputSchema: {
        presetId: z.string(),
        identifier: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ presetId, identifier }) => {
      const preset = storage.getPreset(presetId);
      if (!preset) throw new Error(`Preset not found: ${presetId}`);
      const item = preset.prompts.find((p) => p.identifier === identifier);
      if (!item) throw new Error(`Prompt item not found: ${identifier}`);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { presetId, item },
      };
    },
  );

  registerAppAction(
    'story_app_edit_preset_prompt',
    {
      title: 'Edit Preset Prompt Content',
      description: 'Update the content or role of a single prompt item inside a preset.',
      inputSchema: {
        presetId: z.string(),
        identifier: z.string(),
        content: z.string(),
        role: z.enum(['system', 'user', 'assistant']).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ presetId, identifier, content, role }) => {
      const preset = storage.getPreset(presetId);
      if (!preset) throw new Error(`Preset not found: ${presetId}`);
      const idx = preset.prompts.findIndex((p) => p.identifier === identifier);
      if (idx >= 0) {
        const current = preset.prompts[idx];
        const nextPrompts = [...preset.prompts];
        nextPrompts[idx] = {
          ...current,
          content,
          isSectionHeader: !current.marker && content.trim().length === 0,
          ...(role ? { role } : {}),
        };
        storage.savePreset({ ...preset, prompts: nextPrompts });
      }
      return {
        content: [{ type: 'text', text: 'prompt updated' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_toggle_preset_regex',
    {
      title: 'Toggle Preset Regex Script',
      description: 'Enable or disable a regex script inside a preset.',
      inputSchema: {
        presetId: z.string(),
        index: z.number().int().nonnegative(),
        disabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ presetId, index, disabled }) => {
      const preset = storage.getPreset(presetId);
      if (!preset) throw new Error(`Preset not found: ${presetId}`);
      if (index < 0 || index >= preset.regexScripts.length) {
        throw new Error(`Preset regex index out of range: ${index}`);
      }
      const nextRegexes = preset.regexScripts.map((r, i) => (i === index ? { ...r, disabled } : r));
      storage.savePreset({ ...preset, regexScripts: nextRegexes });
      return {
        content: [{ type: 'text', text: 'regex toggled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_toggle_preset_helper',
    {
      title: 'Toggle Preset Helper Script',
      description: 'Enable or disable a helper script inside a preset.',
      inputSchema: {
        presetId: z.string(),
        index: z.number().int().nonnegative(),
        enabled: z.boolean(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ presetId, index, enabled }) => {
      const preset = storage.getPreset(presetId);
      if (!preset) throw new Error(`Preset not found: ${presetId}`);
      if (!preset.tavernHelperScripts || index < 0 || index >= preset.tavernHelperScripts.length) {
        throw new Error(`Preset helper script index out of range: ${index}`);
      }
      const nextHelpers = preset.tavernHelperScripts.map((s, i) => (i === index ? { ...s, enabled } : s));
      storage.savePreset({ ...preset, tavernHelperScripts: nextHelpers });
      return {
        content: [{ type: 'text', text: 'preset helper script toggled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_get_preset_full',
    {
      title: 'Get Full Preset in TavernHelper Format',
      description: 'Fetch full preset prompts, settings, and regexes in TavernHelper Preset format.',
      inputSchema: {
        name: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name }) => {
      const trimmed = name.trim();
      const preset = findPresetByNameOrInUse(storage, trimmed);
      if (!preset) {
        return {
          content: [{ type: 'text', text: 'not found' }],
          structuredContent: { found: false, name: trimmed, preset: null },
        };
      }
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          found: true,
          presetId: preset.id,
          name: preset.name,
          preset: toTavernPreset(preset, { includeHelperScriptContents: true }),
        },
      };
    },
  );

  registerAppAction(
    'story_app_replace_preset',
    {
      title: 'Replace Preset from TavernHelper Script',
      description: 'Persist updates to a preset made by TavernHelper preset APIs (replacePreset / updatePresetWith / savePreset).',
      inputSchema: {
        name: z.string(),
        preset: z.record(z.string(), z.unknown()).optional(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        createIfMissing: z.boolean().optional(),
        receiptOnly: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name, preset: rawPresetInput, jsonText, uploadId, createIfMissing, receiptOnly }) => {
      const rawPayload = uploadId
        ? parseJsonText(consumeUploadPayload(uploadId))
        : jsonText !== undefined
          ? parseJsonText(jsonText)
          : rawPresetInput;
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new Error('Missing or invalid preset payload (expected JSON object)');
      }
      const rawPreset = rawPayload as Record<string, unknown>;
      const trimmed = typeof name === 'string' ? name.trim() : '';
      if (!trimmed) {
        throw new Error('Preset name cannot be empty');
      }
      const existing = findPresetByNameOrInUse(storage, trimmed);
      if (!existing) {
        if (trimmed === 'in_use') {
          throw new Error('No active preset is currently in use');
        }
        if (!createIfMissing) {
          throw new Error(`Preset not found: ${trimmed}`);
        }
      }
      const cfg = storage.getConfig();
      const active = cfg.activePresetId ? storage.getPreset(cfg.activePresetId) : null;
      const allPresets = storage.listPresets();
      const collected: TavernHelperScript[] = [];
      if (existing) {
        if (existing.tavernHelperScripts?.length) {
          collected.push(...existing.tavernHelperScripts);
        }
        for (const p of allPresets) {
          if (p.id === existing.id || (active && p.id === active.id)) continue;
          if (p.tavernHelperScripts?.length) {
            collected.push(...p.tavernHelperScripts);
          }
        }
        if (active && active.id !== existing.id && active.tavernHelperScripts?.length) {
          collected.push(...active.tavernHelperScripts);
        }
      } else {
        if (active?.tavernHelperScripts?.length) {
          collected.push(...active.tavernHelperScripts);
        }
        for (const p of allPresets) {
          if (active && p.id === active.id) continue;
          if (p.tavernHelperScripts?.length) {
            collected.push(...p.tavernHelperScripts);
          }
        }
      }
      const fallbackHelperScripts = collected.length > 0 ? collected : undefined;
      const targetName = existing?.name ?? trimmed;
      const parsedNext = fromTavernPreset(rawPreset, existing ?? undefined, {
        id: existing?.id,
        name: targetName,
        fallbackHelperScripts,
      });
      const next = withRegexScripts(parsedNext, parsedNext.regexScripts);
      const normalizeForCompare = (p: Preset) => {
        const cloned = JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
        if (Array.isArray(cloned.resourceOrigins) && cloned.resourceOrigins.length === 0) {
          delete cloned.resourceOrigins;
        }
        if (Array.isArray(cloned.tavernHelperScripts) && cloned.tavernHelperScripts.length === 0) {
          delete cloned.tavernHelperScripts;
        }
        return cloned;
      };
      const changed = !existing || !isDeepStrictEqual(normalizeForCompare(existing), normalizeForCompare(next));
      if (changed) {
        storage.savePreset(next);
        syncAppResourceMetadata();
      }
      const presetNames = storage.listPresets().map((p) => p.name);
      if (receiptOnly) {
        return {
          content: [{ type: 'text', text: changed ? 'preset saved' : 'preset unchanged' }],
          structuredContent: { ok: true, changed, presetId: next.id, name: next.name, presetNames },
        };
      }
      const canonical = toTavernPreset(next);
      return {
        content: [{ type: 'text', text: changed ? 'preset saved' : 'preset unchanged' }],
        structuredContent: { ...buildBootstrapPayload(), preset: canonical, presetNames },
      };
    },
  );

  registerAppAction(
    'story_app_load_preset_by_name',
    {
      title: 'Load Preset by Name',
      description: 'Switch the active preset by preset name (TavernHelper loadPreset).',
      inputSchema: {
        name: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name }) => {
      const trimmed = name.trim();
      const presetNames = storage.listPresets().map((p) => p.name);
      const preset = findPresetByNameOrInUse(storage, trimmed);
      if (!preset) {
        return {
          content: [{ type: 'text', text: 'not found' }],
          structuredContent: { ok: false, found: false, name: trimmed, presetNames },
        };
      }
      storage.saveConfig({ activePresetId: preset.id });
      return {
        content: [{ type: 'text', text: `loaded preset ${preset.name}` }],
        structuredContent: { ...buildBootstrapPayload(), presetNames },
      };
    },
  );

  registerAppAction(
    'story_app_delete_preset_by_name',
    {
      title: 'Delete Preset by Name',
      description: 'Delete a preset by name (TavernHelper deletePreset).',
      inputSchema: {
        name: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name }) => {
      const currentNames = () => storage.listPresets().map((p) => p.name);
      const trimmed = name.trim();
      if (!trimmed || trimmed === 'in_use') {
        return {
          content: [{ type: 'text', text: 'cannot delete in_use' }],
          structuredContent: { ok: false, deleted: false, presetNames: currentNames() },
        };
      }
      const preset = findPresetByNameOrInUse(storage, trimmed);
      if (!preset) {
        return {
          content: [{ type: 'text', text: 'not found' }],
          structuredContent: { ok: false, deleted: false, presetNames: currentNames() },
        };
      }
      const deleted = storage.deletePreset(preset.id);
      const config = storage.getConfig();
      if (deleted && config.activePresetId === preset.id) {
        storage.saveConfig({ activePresetId: null });
      }
      if (deleted) {
        syncAppResourceMetadata();
      }
      return {
        content: [{ type: 'text', text: deleted ? 'deleted' : 'not deleted' }],
        structuredContent: { ok: deleted, deleted, presetId: preset.id, presetNames: currentNames() },
      };
    },
  );

  registerAppAction(
    'story_app_rename_preset',
    {
      title: 'Rename Preset',
      description: 'Rename a preset by name (TavernHelper renamePreset).',
      inputSchema: {
        name: z.string(),
        newName: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ name, newName }) => {
      const currentNames = () => storage.listPresets().map((p) => p.name);
      const trimmed = name.trim();
      const trimmedNew = newName.trim();
      if (!trimmed || trimmed === 'in_use' || !trimmedNew || trimmedNew === 'in_use') {
        return {
          content: [{ type: 'text', text: 'invalid preset rename' }],
          structuredContent: { ok: false, presetNames: currentNames() },
        };
      }
      const preset = findPresetByNameOrInUse(storage, trimmed);
      if (!preset) {
        return {
          content: [{ type: 'text', text: 'not found' }],
          structuredContent: { ok: false, presetNames: currentNames() },
        };
      }
      const conflict = storage.listPresets().find((p) => p.id !== preset.id && p.name === trimmedNew);
      if (conflict) {
        return {
          content: [{ type: 'text', text: `preset already exists: ${trimmedNew}` }],
          structuredContent: { ok: false, presetNames: currentNames() },
        };
      }
      storage.savePreset({ ...preset, name: trimmedNew });
      return {
        content: [{ type: 'text', text: 'renamed' }],
        structuredContent: { ok: true, presetId: preset.id, name: trimmedNew, presetNames: currentNames() },
      };
    },
  );
}
