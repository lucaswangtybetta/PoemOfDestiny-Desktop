import { z } from 'zod';
import { clearPlotHandoff } from '../../core/story-turn-handoff.js';
import { resolvePlotPlannerConfig, resolveTableDatabaseConfig, type TavernConfig } from '../../core/types.js';
import { runWithInProcessActivity } from '../update-activity.js';
import { DEFAULT_SESSION_ID, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage' | 'getHeavySubsystems'>;

export function registerTableActions(deps: Dependencies) {
  const { registerAppAction, storage, getHeavySubsystems } = deps;

  registerAppAction(
    'story_app_get_table_db_status',
    {
      title: 'Get Structured Memory Database, Story Director & Periodic Analyzer Status',
      description: 'Read structured memory database tables, locks, snapshots, logs, story director configuration, and periodic analyzer status.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      return {
        content: [{ type: 'text', text: 'table db status loaded' }],
        structuredContent: {
          tableDbStatus: getHeavySubsystems().tableDbRunner.getTableDatabaseStatusSnapshot(storage),
          analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage),
        },
      };
    },
  );

  registerAppAction(
    'story_app_update_table_db_config',
    {
      title: 'Update Structured Memory Database & Story Director Config',
      description: 'Persist TableDB settings, story director (剧情导演) settings, or optional directorMode linkage.',
      inputSchema: {
        tableDatabase: z
          .object({
            enabled: z.boolean().optional(),
            autoUpdateFrequency: z.number().int().min(1).max(50).optional(),
            autoUpdateThreshold: z.number().int().min(1).max(50).optional(),
            updateBatchSize: z.number().int().min(1).max(20).optional(),
            skipUpdateFloors: z.number().int().min(0).max(20).optional(),
            recentChronicleBlueLightCount: z.number().int().min(0).max(30).optional(),
            specialIndexLockEnabled: z.boolean().optional(),
            externalModelOverride: z.string().optional(),
            worldbookTokenBudget: z.number().int().min(2048).max(65536).optional(),
          })
          .optional(),
        plotPlanner: z
          .object({
            enabled: z.boolean().optional(),
            contextTurns: z.number().int().min(1).max(30).optional(),
            includeTableDbContext: z.boolean().optional(),
            enableChronicleRecall: z.boolean().optional(),
            customPrompt: z.string().optional(),
            subagentModel: z.enum(['flash', 'flash_lite', 'pro', 'inherit']).optional(),
            externalModelOverride: z.string().optional(),
            interval: z.number().int().min(1).max(200).optional(),
            adaptive: z.boolean().optional(),
            maxInterval: z.number().int().min(2).max(60).optional(),
            retryLimit: z.number().int().min(0).max(5).optional(),
            minSpacing: z.number().int().min(0).max(60).optional(),
            stallFloors: z.number().int().min(0).max(200).optional(),
          })
          .optional(),
        enableDirectorMode: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const cfg = storage.getConfig();
      const patch: Partial<TavernConfig> = {};

      if (args.enableDirectorMode === true) {
        patch.directorMode = true;
      }

      if (args.tableDatabase) {
        const nextDb = resolveTableDatabaseConfig({
          ...cfg.tableDatabase,
          ...args.tableDatabase,
        });
        patch.tableDatabase = nextDb;
        if (!nextDb.enabled) {
          const shared = storage.getSession(DEFAULT_SESSION_ID);
          if (shared.pendingAnalyzerQueue) {
            const kept = shared.pendingAnalyzerQueue.filter((j) => j.kind !== 'table_db');
            shared.pendingAnalyzerQueue = kept.length > 0 ? kept : undefined;
          }
          if (shared.activeAnalyzerJob?.kind === 'table_db') {
            shared.activeAnalyzerJob = undefined;
          }
          storage.saveSession(shared);
        }
      }

      if (args.plotPlanner) {
        const nextPlot = resolvePlotPlannerConfig({
          ...cfg.plotPlanner,
          ...args.plotPlanner,
        });
        patch.plotPlanner = nextPlot;
        if (!nextPlot.enabled) {
          const shared = storage.getSession(DEFAULT_SESSION_ID);
          clearPlotHandoff(shared);
          storage.saveSession(shared);
        }
      }

      storage.saveConfig(patch);
      return {
        content: [{ type: 'text', text: 'table database config updated' }],
        structuredContent: {
          tableDbStatus: getHeavySubsystems().tableDbRunner.getTableDatabaseStatusSnapshot(storage),
          analyzerStatus: getHeavySubsystems().analyzerRunner.buildAnalyzerStatusSnapshot(storage),
        },
      };
    },
  );

  registerAppAction(
    'story_app_run_table_db',
    {
      title: 'Manually Run Structured Memory Table Fill',
      description: 'Trigger manual table fill via external API or queue subagent jobs.',
      inputSchema: {
        targetSheetKeys: z.array(z.string()).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ targetSheetKeys }, { signal }) => {
      const result = await runWithInProcessActivity('table-db', () => getHeavySubsystems().tableDbRunner.runManualTableDbUpdate(storage, { targetSheetKeys, signal }));
      return {
        content: [{ type: 'text', text: result.summary }],
        structuredContent: {
          result,
          tableDbStatus: getHeavySubsystems().tableDbRunner.getTableDatabaseStatusSnapshot(storage),
        },
        ...(result.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_mutate_table_db_row',
    {
      title: 'Edit, Add, Delete, Lock Row or Restore TableDB Snapshot',
      description: 'Mutate a row or restore a floor snapshot in the active story structured memory database.',
      inputSchema: {
        action: z.enum(['update_row', 'add_row', 'delete_row', 'toggle_lock', 'clear_sheet', 'restore_snapshot']),
        sheetUid: z.string().optional(),
        rowIndex: z.number().int().optional(),
        cells: z.array(z.string()).optional(),
        rowId: z.string().optional(),
        ordinal: z.number().int().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const res = getHeavySubsystems().tableDbRunner.mutateStoryTableDbRow(storage, args);
      return {
        content: [{ type: 'text', text: res.message }],
        structuredContent: {
          result: res,
          tableDbStatus: getHeavySubsystems().tableDbRunner.getTableDatabaseStatusSnapshot(storage),
        },
        ...(res.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_import_table_db_template',
    {
      title: 'Import Shujuku Table Template JSON',
      description: 'Import a community shujuku template JSON (or reset to built-in 8 default sheets).',
      inputSchema: {
        templateJson: z.string().optional(),
        templateName: z.string().optional(),
        resetToDefault: z.boolean().optional(),
        applyToCurrentStory: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const res = getHeavySubsystems().tableDbRunner.applyCustomTemplateToTableDb(storage, args);
      return {
        content: [{ type: 'text', text: res.ok ? `已应用模板：${res.templateName} (${res.sheetCount} 表)` : (res.error ?? '导入失败') }],
        structuredContent: {
          result: res,
          tableDbStatus: getHeavySubsystems().tableDbRunner.getTableDatabaseStatusSnapshot(storage),
        },
        ...(res.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_export_table_db_template',
    {
      title: 'Export Shujuku Table Template JSON',
      description: 'Export current structured memory database schema (optionally with data rows) in shujuku template JSON format.',
      inputSchema: {
        includeDataRows: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ includeDataRows }) => {
      const res = getHeavySubsystems().tableDbRunner.exportActiveTableDbTemplateJson(storage, Boolean(includeDataRows));
      return {
        content: [{ type: 'text', text: res.json }],
        structuredContent: res,
      };
    },
  );
}
