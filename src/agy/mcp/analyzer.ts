import { z } from 'zod';
import { createEmptyChatAnalysisLorebook } from '../../core/analyzer-engine.js';
import {
  resolvePeriodicAnalyzerConfig,
  resolvePlotPlannerConfig,
  resolveTableDatabaseConfig,
} from '../../core/types.js';
import { runWithInProcessActivity } from '../update-activity.js';
import { DEFAULT_SESSION_ID, getActiveStoryKey, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage' | 'getHeavySubsystems'>;

export function registerAnalyzerActions(deps: Dependencies) {
  const { registerAppAction, storage, getHeavySubsystems } = deps;

  registerAppAction(
    'story_app_get_analyzer_status',
    {
      title: 'Get Periodic Analyzer Status',
      description: 'Return current card periodic-analyzer config, bookmarks, dynamic archive entries, and logs.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const analyzerStatus = getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage);
      return {
        content: [{ type: 'text', text: analyzerStatus.hasCardConfig ? 'ready' : 'none' }],
        structuredContent: { analyzerStatus },
      };
    },
  );

  registerAppAction(
    'story_app_update_analyzer_config',
    {
      title: 'Update Periodic Analyzer Configuration',
      description: 'Persist periodic-analyzer executor, model tier, external API settings, and isolated API key.',
      inputSchema: {
        enabled: z.boolean().optional(),
        executor: z.enum(['subagent', 'external_api']).optional(),
        subagentModel: z.enum(['flash', 'flash_lite', 'pro', 'inherit']).optional(),
        enableSanitizer: z.boolean().optional(),
        respectCardFraming: z.boolean().optional(),
        useMemorySummary: z.boolean().optional(),
        summarySource: z.enum(['auto', 'off', 'memory_summary', 'table_db']).optional(),
        unlimitedInputChars: z.boolean().optional(),
        activePresetId: z.string().optional(),
        externalApi: z
          .object({
            url: z.string().optional(),
            model: z.string().optional(),
            thinkingEnabled: z.boolean().optional(),
            temperature: z.number().nullable().optional(),
            topP: z.number().nullable().optional(),
            maxTokens: z.number().nullable().optional(),
            reasoningEffort: z.enum(['low', 'medium', 'high', '']).optional(),
          })
          .optional(),
        externalApiKey: z.string().optional(),
        clearExternalApiKey: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const cfg = storage.getConfig();
      const current = resolvePeriodicAnalyzerConfig(cfg.periodicAnalyzer);
      const nextPresets = { ...(current.activePresetByCard ?? {}) };
      if (args.activePresetId !== undefined && cfg.activeCardId) {
        nextPresets[cfg.activeCardId] = args.activePresetId.trim();
      }

      const nextExt = { ...current.externalApi };
      if (args.externalApi) {
        if (args.externalApi.url !== undefined) nextExt.url = args.externalApi.url.trim().replace(/\/+$/, '');
        if (args.externalApi.model !== undefined) nextExt.model = args.externalApi.model.trim();
        if (args.externalApi.thinkingEnabled !== undefined) nextExt.thinkingEnabled = args.externalApi.thinkingEnabled;
        if (args.externalApi.reasoningEffort !== undefined) nextExt.reasoningEffort = args.externalApi.reasoningEffort;
        if ('temperature' in args.externalApi) {
          nextExt.temperature = args.externalApi.temperature ?? undefined;
        }
        if ('topP' in args.externalApi) {
          nextExt.topP = args.externalApi.topP ?? undefined;
        }
        if ('maxTokens' in args.externalApi) {
          nextExt.maxTokens = args.externalApi.maxTokens ?? undefined;
        }
      }

      const nextAnalyzer = resolvePeriodicAnalyzerConfig({
        ...current,
        ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
        ...(args.executor !== undefined ? { executor: args.executor } : {}),
        ...(args.subagentModel !== undefined ? { subagentModel: args.subagentModel } : {}),
        ...(args.enableSanitizer !== undefined ? { enableSanitizer: args.enableSanitizer } : {}),
        ...(args.respectCardFraming !== undefined ? { respectCardFraming: args.respectCardFraming } : {}),
        ...(args.useMemorySummary !== undefined ? { useMemorySummary: args.useMemorySummary } : {}),
        ...(args.summarySource !== undefined ? { summarySource: args.summarySource } : {}),
        ...(args.unlimitedInputChars !== undefined ? { unlimitedInputChars: args.unlimitedInputChars } : {}),
        externalApi: nextExt,
        activePresetByCard: nextPresets,
      });

      storage.saveConfig({ periodicAnalyzer: nextAnalyzer });
      if (!nextAnalyzer.enabled) {
        // Remove only queued ruby_archive jobs when periodicAnalyzer is turned off (keep table_db/plot_plan intact!)
        const shared = storage.getSession(DEFAULT_SESSION_ID);
        if (shared.pendingAnalyzerQueue) {
          const kept = shared.pendingAnalyzerQueue.filter((j) => (j.kind ?? 'ruby_archive') !== 'ruby_archive');
          shared.pendingAnalyzerQueue = kept.length > 0 ? kept : undefined;
        }
        if (shared.activeAnalyzerJob && (shared.activeAnalyzerJob.kind ?? 'ruby_archive') === 'ruby_archive') {
          shared.activeAnalyzerJob = undefined;
        }
        storage.saveSession(shared);
        if (!resolveTableDatabaseConfig(cfg.tableDatabase).enabled && !resolvePlotPlannerConfig(cfg.plotPlanner).enabled) {
          getHeavySubsystems().analyzerRunner.clearPendingAnalyzerQueue(storage);
        }
      }
      if (args.clearExternalApiKey) {
        storage.saveAnalyzerSecrets({ externalApiKey: '' });
      } else if (args.externalApiKey !== undefined && args.externalApiKey.trim()) {
        storage.saveAnalyzerSecrets({ externalApiKey: args.externalApiKey.trim() });
      }

      return {
        content: [{ type: 'text', text: 'analyzer config updated' }],
        structuredContent: {
          analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage),
          tableDbStatus: getHeavySubsystems().tableDbRunner.getTableDatabaseStatusSnapshot(storage, { skipDiskIfDisabled: true }),
        },
      };
    },
  );

  registerAppAction(
    'story_app_run_analyzer',
    {
      title: 'Run Periodic Analyzer Task(s)',
      description: 'Manually trigger one or all periodic analyzer tasks via external API or stage subagent jobs.',
      inputSchema: {
        taskSpec: z.string().optional(),
        runAll: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ taskSpec, runAll }, { signal }) => {
      const result = await runWithInProcessActivity('analyzer', () => getHeavySubsystems().analyzerRunner.runManualAnalyzerTasks(storage, { taskSpec, runAll, signal }));
      return {
        content: [{ type: 'text', text: result.summary }],
        structuredContent: {
          result,
          analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage),
        },
        ...(result.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_rollback_analyzer',
    {
      title: 'Rollback Last Analyzer Output Snapshot',
      description: 'Restore the single-slot pre-overwrite snapshot of the most recently updated dynamic archive entry.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const res = getHeavySubsystems().analyzerRunner.rollbackAnalyzerOutput(storage);
      return {
        content: [{ type: 'text', text: res.ok ? `已回滚档案条目：${res.outputKey}` : (res.reason ?? '回滚失败') }],
        structuredContent: {
          result: res,
          analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage),
        },
        ...(res.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_fetch_analyzer_models',
    {
      title: 'Fetch External Analyzer API Models',
      description: 'Probe configured OpenAI-compatible external auxiliary API endpoint and list available models.',
      inputSchema: {
        url: z.string().optional(),
        apiKey: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ url, apiKey }, { signal }) => {
      const res = await getHeavySubsystems().analyzerRunner.fetchAnalyzerExternalModels(storage, { url, apiKey, signal });
      return {
        content: [{ type: 'text', text: res.ok ? `找到 ${res.models.length} 个模型` : (res.error ?? '拉取失败') }],
        structuredContent: res,
        ...(res.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_update_analyzer_entry',
    {
      title: 'Edit, Toggle, or Delete Dynamic Analysis Lorebook Entry',
      description: 'Modify content, enabled state, or remove an entry in the current playthrough dynamic archive lorebook.',
      inputSchema: {
        uid: z.string(),
        content: z.string().optional(),
        enabled: z.boolean().optional(),
        deleteEntry: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ uid, content, enabled, deleteEntry }) => {
      const config = storage.getConfig();
      const card = config.activeCardId ? storage.getCard(config.activeCardId) : null;
      if (!card) {
        return {
          content: [{ type: 'text', text: '未激活角色卡' }],
          structuredContent: { analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage) },
          isError: true,
        };
      }
      const storyKey = getActiveStoryKey(config);
      const book =
        storage.getChatAnalysisLorebook(storyKey) ??
        createEmptyChatAnalysisLorebook(storyKey, card.name);
      const idx = book.entries.findIndex((e) => e.uid === uid);
      if (idx >= 0) {
        if (deleteEntry) {
          book.entries.splice(idx, 1);
        } else {
          book.entries[idx] = {
            ...book.entries[idx],
            ...(content !== undefined ? { content } : {}),
            ...(enabled !== undefined ? { enabled } : {}),
          };
        }
        storage.saveChatAnalysisLorebook(storyKey, book);
      }
      return {
        content: [{ type: 'text', text: deleteEntry ? 'entry deleted' : 'entry updated' }],
        structuredContent: { analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage) },
      };
    },
  );
}
