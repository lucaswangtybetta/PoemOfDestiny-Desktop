import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { isRegexSection, parseRegexImportJson } from '../../core/regex-parser.js';
import { convertTavernRegexList, toTavernRegex } from '../../core/tavern-helper-compat.js';
import type { RegexScript } from '../../core/types.js';
import {
  findPresetByNameOrInUse,
  regexResourceOrigins,
  regexRevision,
  withRegexScripts,
} from './asset-metadata.js';
import type { ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';
import { parseJsonText, type ConsumeUpload } from './uploads.js';

type Dependencies = Pick<
  ActionContext,
  'registerAppAction' | 'storage' | 'buildBootstrapPayload' | 'importBootstrapPayload' | 'syncAppResourceMetadata'
>;

export function registerRegexActions(deps: Dependencies, consumeUploadPayload: ConsumeUpload) {
  const {
    registerAppAction,
    storage,
    buildBootstrapPayload,
    importBootstrapPayload,
    syncAppResourceMetadata,
  } = deps;

  const regexTargetSchema = {
    scope: z.enum(['global', 'preset', 'card']),
    targetId: z.string().optional(),
    revision: z.string(),
  };

  const regexRuleSchema = {
    ...regexTargetSchema,
    index: z.number().int().nonnegative(),
  };

  const regexEditSchema = z.object({
    scriptName: z.string().refine(name => name.trim().length > 0, '正则名称不能为空'),
    findRegex: z.string(),
    replaceString: z.string(),
    disabled: z.boolean(),
    placement: z.array(z.number().int()),
    trimStrings: z.array(z.string()),
    markdownOnly: z.boolean(),
    promptOnly: z.boolean(),
    minDepth: z.number().int().nullable(),
    maxDepth: z.number().int().nullable(),
    substituteRegex: z.number().int().min(0).max(2),
    runOnEdit: z.boolean(),
  }).partial().strict();

  function resolveRegexTarget(scope: z.infer<typeof regexTargetSchema.scope>, id: string | undefined, revision: string) {
    let scripts: RegexScript[];
    let save: (next: RegexScript[]) => void;
    if (scope === 'global') {
      scripts = storage.getGlobalRegexScripts();
      save = (next) => storage.saveGlobalRegexScripts(next);
    } else {
      if (!id) throw new Error('请先选择正则的导入目标');
      if (scope === 'preset') {
        const preset = storage.getPreset(id);
        if (!preset || preset.id !== id) throw new Error('目标预设已不存在');
        scripts = preset.regexScripts;
        save = (next) => storage.savePreset(withRegexScripts(preset, next));
      } else {
        const card = storage.getCard(id);
        if (!card || card.id !== id) throw new Error('目标角色卡已不存在');
        scripts = card.regexScripts ?? [];
        save = (next) => storage.saveCard(withRegexScripts(card, next));
      }
    }
    if (regexRevision(scripts) !== revision) throw new Error('正则列表已经变更，请刷新后重试');
    return { scripts, save };
  }

  registerAppAction(
    'story_app_import_regex',
    {
      title: 'Import Regex Scripts',
      description: 'Append or replace regex scripts in the global, preset, or character scope.',
      inputSchema: {
        ...regexTargetSchema,
        mode: z.enum(['append', 'replace']),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ scope, targetId, revision, mode, jsonText, uploadId }) => {
      const target = resolveRegexTarget(scope, targetId, revision);
      const payload = uploadId ? consumeUploadPayload(uploadId) : jsonText;
      if (!payload) throw new Error('缺少正则 JSON 文件内容');
      const imported = parseRegexImportJson(parseJsonText(payload));
      target.save(mode === 'append' ? [...target.scripts, ...imported] : imported);
      return {
        content: [{ type: 'text', text: `已导入 ${imported.length} 条正则` }],
        structuredContent: importBootstrapPayload({ resourceOrigins: Array.from(regexResourceOrigins(imported)) }),
      };
    },
  );

  registerAppAction(
    'story_app_get_regex',
    {
      title: 'Read Regex Script',
      description: 'Read one stored regex script in pages at the supplied list revision.',
      inputSchema: {
        ...regexRuleSchema,
        offset: z.number().int().nonnegative(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ scope, targetId, revision, index, offset }) => {
      const { scripts } = resolveRegexTarget(scope, targetId, revision);
      const rule = scripts[index];
      if (!rule) throw new Error('未找到此条正则');
      const json = JSON.stringify(rule);
      const next = Math.min(offset + 96 * 1024, json.length);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { chunk: json.slice(offset, next), next: next < json.length ? next : null },
      };
    },
  );

  registerAppAction(
    'story_app_edit_regex',
    {
      title: 'Edit Regex Script',
      description: 'Update editable fields on one regex script at the supplied list revision.',
      inputSchema: {
        ...regexRuleSchema,
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ scope, targetId, revision, index, jsonText, uploadId }) => {
      const { scripts, save } = resolveRegexTarget(scope, targetId, revision);
      const current = scripts[index];
      if (!current) throw new Error('未找到此条正则');
      const payload = uploadId ? consumeUploadPayload(uploadId) : jsonText;
      if (!payload) throw new Error('缺少正则修改内容');
      const patch = regexEditSchema.parse(parseJsonText(payload));
      const edited = { ...current, ...patch };
      if (patch.placement && !isDeepStrictEqual(patch.placement, current.placement)) {
        if (patch.placement.length === 0) edited.strictPlacement = true;
        else delete edited.strictPlacement;
      }
      if (!isDeepStrictEqual(edited, current)) {
        const next = [...scripts];
        next[index] = edited;
        save(next);
      }
      return {
        content: [{ type: 'text', text: '正则已更新' }],
        structuredContent: importBootstrapPayload({ resourceOrigins: Array.from(regexResourceOrigins([edited])) }),
      };
    },
  );

  registerAppAction(
    'story_app_manage_regex',
    {
      title: 'Manage Regex Scripts',
      description: 'Clear a scope or remove, enable or disable one regex at the specified revision.',
      inputSchema: {
        ...regexTargetSchema,
        action: z.enum(['clear', 'delete', 'toggle']),
        index: z.number().int().nonnegative().optional(),
        disabled: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ scope, targetId, revision, action, index, disabled }) => {
      const { scripts, save } = resolveRegexTarget(scope, targetId, revision);
      const next = action === 'clear' ? [] : [...scripts];
      if (action !== 'clear') {
        if (index === undefined || !scripts[index]) throw new Error('未找到此条正则');
        if (action === 'delete') {
          next.splice(index, 1);
        } else {
          if (disabled === undefined || isRegexSection(scripts[index])) throw new Error('无法切换此条正则');
          next[index] = { ...scripts[index], disabled };
        }
      }
      save(next);
      if (action !== 'toggle') syncAppResourceMetadata();
      return {
        content: [{ type: 'text', text: '正则列表已更新' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_get_regexes',
    {
      title: 'Get Tavern Regexes by Scope',
      description: 'Fetch global, preset, or character regex scripts in TavernHelper TavernRegex format.',
      inputSchema: {
        scope: z.enum(['global', 'preset', 'character']),
        targetName: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ scope, targetName }) => {
      if (scope === 'global') {
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { found: true, scope, regexes: storage.getGlobalRegexScripts().map((r, i) => toTavernRegex(r, i)) },
        };
      }
      if (scope === 'preset') {
        const preset = findPresetByNameOrInUse(storage, targetName ?? 'in_use');
        if (!preset) {
          return { content: [{ type: 'text', text: 'not found' }], structuredContent: { found: false, scope, regexes: [] } };
        }
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { found: true, scope, name: preset.name, regexes: (preset.regexScripts ?? []).map((r, i) => toTavernRegex(r, i)) },
        };
      }
      const config = storage.getConfig();
      const card =
        !targetName || targetName === 'current'
          ? (config.activeCardId ? storage.getCard(config.activeCardId) : null)
          : storage.listCards().find((c) => c.name === targetName || c.avatar === targetName || `${c.name}.png` === targetName) ?? null;
      if (!card) {
        return { content: [{ type: 'text', text: 'not found' }], structuredContent: { found: false, scope, regexes: [] } };
      }
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { found: true, scope, name: card.name, regexes: (card.regexScripts ?? []).map((r, i) => toTavernRegex(r, i)) },
      };
    },
  );

  registerAppAction(
    'story_app_replace_regexes',
    {
      title: 'Replace Tavern Regexes from Helper Script',
      description: 'Persist updates to global, preset, or character regex scripts from TavernHelper replaceTavernRegexes.',
      inputSchema: {
        scope: z.enum(['global', 'preset', 'character']),
        targetName: z.string().optional(),
        regexes: z.array(z.record(z.string(), z.unknown())).optional(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        receiptOnly: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ scope, targetName, regexes, jsonText, uploadId, receiptOnly }) => {
      const rawList = uploadId
        ? parseJsonText(consumeUploadPayload(uploadId))
        : jsonText !== undefined
          ? parseJsonText(jsonText)
          : regexes;
      if (!Array.isArray(rawList)) {
        throw new Error('Missing or invalid regexes payload (expected JSON array)');
      }
      const norm = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
      const convertWithFallback = (existing: RegexScript[]) => convertTavernRegexList(rawList, existing);

      let changed = false;
      let normalizedOut: ReturnType<typeof toTavernRegex>[] = [];
      if (scope === 'global') {
        const existing = storage.getGlobalRegexScripts();
        const next = convertWithFallback(existing);
        changed = !isDeepStrictEqual(norm(existing), norm(next));
        if (changed) {
          storage.saveGlobalRegexScripts(next);
          syncAppResourceMetadata();
        }
        normalizedOut = next.map((r, i) => toTavernRegex(r, i));
      } else if (scope === 'preset') {
        const preset = findPresetByNameOrInUse(storage, targetName ?? 'in_use');
        if (!preset) throw new Error(`Preset not found: ${targetName ?? 'in_use'}`);
        const existing = preset.regexScripts ?? [];
        const next = convertWithFallback(existing);
        changed = !isDeepStrictEqual(norm(existing), norm(next));
        if (changed) {
          storage.savePreset(withRegexScripts(preset, next));
          syncAppResourceMetadata();
        }
        normalizedOut = next.map((r, i) => toTavernRegex(r, i));
      } else {
        const config = storage.getConfig();
        const card =
          !targetName || targetName === 'current'
            ? (config.activeCardId ? storage.getCard(config.activeCardId) : null)
            : storage.listCards().find((c) => c.name === targetName || c.avatar === targetName || `${c.name}.png` === targetName) ?? null;
        if (!card) throw new Error(`Character not found: ${targetName ?? 'current'}`);
        const existing = card.regexScripts ?? [];
        const next = convertWithFallback(existing);
        changed = !isDeepStrictEqual(norm(existing), norm(next));
        if (changed) {
          storage.saveCard(withRegexScripts(card, next));
          syncAppResourceMetadata();
        }
        normalizedOut = next.map((r, i) => toTavernRegex(r, i));
      }

      if (receiptOnly) {
        return {
          content: [{ type: 'text', text: changed ? 'regexes saved' : 'regexes unchanged' }],
          structuredContent: { ok: true, changed, scope, count: normalizedOut.length, regexes: normalizedOut },
        };
      }
      return {
        content: [{ type: 'text', text: changed ? 'regexes saved' : 'regexes unchanged' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );
}
