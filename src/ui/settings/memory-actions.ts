import type { ComponentProps } from 'react';
import { callAppTool } from '../app-rpc';
import type { BootstrapData } from '../app-model';
import type { SharedExecutorSettings, PeriodicAnalyzerSettings } from '../PeriodicAnalyzerSettings';
import type { TableDatabaseSettings } from '../TableDatabaseSettings';
import type { SettingsActions } from './useSettingsDrafts';

type MemoryStatus = Pick<BootstrapData, 'tableDbStatus' | 'analyzerStatus'>;
type TaskResponse = MemoryStatus & {
  result?: { ok?: boolean; mode?: string; summary?: string; triggerPlaceholder?: string };
};

export function createMemoryActions(
  { appRef, setData, setStatusMsg }: Pick<SettingsActions, 'appRef' | 'setData' | 'setStatusMsg'>,
  pendingSend: boolean,
  updateFlowLocked: boolean,
) {
  // 两个工具共用执行器，改配置后可能同时返回两套状态。单独刷新时只写对应领域，
  // 否则一次较慢的刷新可能覆盖另一个工具刚保存的内容。
  function applyStatus(status?: MemoryStatus, enableDirectorMode = false) {
    const { analyzerStatus, tableDbStatus } = status ?? {};
    if (!analyzerStatus && !tableDbStatus) return;
    setData(prev => prev ? {
      ...prev,
      ...(tableDbStatus ? { tableDbStatus } : {}),
      ...(analyzerStatus ? { analyzerStatus } : {}),
      ...(enableDirectorMode ? { config: { ...prev.config, directorMode: true } } : {}),
    } : prev);
  }

  async function refreshTable(includeAnalyzer: boolean) {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool(app, 'story_app_get_table_db_status', {});
    const status = res?.structuredContent as MemoryStatus | undefined;
    applyStatus(includeAnalyzer ? status : { tableDbStatus: status?.tableDbStatus });
  }

  function canRun(task: string) {
    if (pendingSend) {
      setStatusMsg(`当前正在落笔生成正文，请等本轮完成后再手动触发${task}`);
      return false;
    }
    if (updateFlowLocked) {
      setStatusMsg(`插件更新进行中，请等更新完成后再手动触发${task}`);
      return false;
    }
    return true;
  }

  async function saveAnalyzerConfig(payload: Record<string, unknown>) {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool(app, 'story_app_update_analyzer_config', payload);
    applyStatus(res?.structuredContent as MemoryStatus | undefined);
    setStatusMsg(res?.isError ? '周期分析配置保存失败' : '周期分析配置已保存');
  }

  const executor: Omit<ComponentProps<typeof SharedExecutorSettings>, 'status'> = {
    onSaveConfig: saveAnalyzerConfig,
    async onFetchModels(params) {
      const app = appRef.current;
      if (!app) return [];
      const res = await callAppTool(
        app,
        'story_app_fetch_analyzer_models',
        params,
        { timeout: 35_000 },
      );
      const sc = res?.structuredContent as
        | { ok?: boolean; models?: string[]; error?: string }
        | undefined;
      setStatusMsg(
        sc?.ok
          ? `已拉取 ${sc.models?.length ?? 0} 个可用模型`
          : `拉取模型失败：${sc?.error || '请检查地址与密钥'}`,
      );
      return sc?.models ?? [];
    },
  };

  const analyzer: Omit<ComponentProps<typeof PeriodicAnalyzerSettings>, 'status'> = {
    onSaveConfig: saveAnalyzerConfig,
    async onRunTasks(params) {
      if (!canRun('后台分析')) return;
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_run_analyzer', params, { timeout: 185_000 });
      const sc = res?.structuredContent as TaskResponse | undefined;
      applyStatus({ analyzerStatus: sc?.analyzerStatus });
      if (sc?.result?.ok && sc.result.mode === 'subagent' && sc.result.triggerPlaceholder) {
        try {
          await app.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: sc.result.triggerPlaceholder }],
          });
          setStatusMsg(sc.result.summary || '已触发子智能体后台档案分析');
        } catch {
          setStatusMsg(
            `${sc.result.summary || '已排队子智能体任务'}（请在主对话发送：${sc.result.triggerPlaceholder}）`,
          );
        }
      } else {
        setStatusMsg(sc?.result?.summary || (res?.isError ? '分析执行失败' : '分析执行完成'));
      }
    },
    async onRollback() {
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_rollback_analyzer', {});
      const sc = res?.structuredContent as MemoryStatus | undefined;
      applyStatus({ analyzerStatus: sc?.analyzerStatus });
      setStatusMsg(res?.isError ? '回滚失败：无可用快照' : '已回滚上一版动态档案快照');
    },
    async onUpdateEntry(params) {
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_update_analyzer_entry', params);
      const sc = res?.structuredContent as MemoryStatus | undefined;
      applyStatus({ analyzerStatus: sc?.analyzerStatus });
      setStatusMsg(params.deleteEntry ? '已删除动态档案条目' : '动态档案条目已更新');
    },
    async onRefresh() {
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_get_analyzer_status', {});
      const sc = res?.structuredContent as MemoryStatus | undefined;
      applyStatus({ analyzerStatus: sc?.analyzerStatus });
    },
    async onEnableTableDb() {
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_update_table_db_config', { tableDatabase: { enabled: true } });
      applyStatus(res?.structuredContent as MemoryStatus | undefined);
      setStatusMsg('已一键开启结构化记忆数据库');
    },
  };

  const table: Omit<ComponentProps<typeof TableDatabaseSettings>, 'status' | 'mode' | 'afterOverview' | 'executorSection'> = {
    onRefresh: () => refreshTable(false),
    async onSaveConfig(payload) {
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_update_table_db_config', payload);
      applyStatus(res?.structuredContent as MemoryStatus | undefined, Boolean(payload.enableDirectorMode));
      setStatusMsg(res?.isError ? '配置保存失败' : '记忆库/规划配置已保存');
    },
    async onRunFill(targetSheetKeys) {
      if (!canRun('填表')) return;
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(
        app, 'story_app_run_table_db', targetSheetKeys ? { targetSheetKeys } : {}, { timeout: 185_000 },
      );
      const sc = res?.structuredContent as TaskResponse | undefined;
      applyStatus({ tableDbStatus: sc?.tableDbStatus });
      if (sc?.result?.ok && sc.result.mode === 'subagent' && sc.result.triggerPlaceholder) {
        try {
          await app.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: sc.result.triggerPlaceholder }],
          });
        } catch {
          // fallback: user can trigger manually
        }
      }
      setStatusMsg(sc?.result?.summary || '填表任务已触发');
    },
    async onMutateRow(payload) {
      const app = appRef.current;
      if (!app) return;
      const res = await callAppTool(app, 'story_app_mutate_table_db_row', payload);
      const sc = res?.structuredContent as (MemoryStatus & { result?: { message?: string } }) | undefined;
      applyStatus({ tableDbStatus: sc?.tableDbStatus });
      setStatusMsg(sc?.result?.message || '表格已更新');
    },
    async onImportTemplate(payload) {
      const app = appRef.current;
      if (!app) return false;
      const res = await callAppTool(app, 'story_app_import_table_db_template', payload);
      const sc = res?.structuredContent as
        | (MemoryStatus & { result?: { ok?: boolean; templateName?: string; error?: string } })
        | undefined;
      applyStatus({ tableDbStatus: sc?.tableDbStatus });
      const ok = Boolean(!res?.isError && sc?.result?.ok);
      setStatusMsg(
        ok
          ? `模板已应用：${sc?.result?.templateName}`
          : (sc?.result?.error || '模板导入失败'),
      );
      return ok;
    },
    async onExportTemplate(includeDataRows) {
      const app = appRef.current;
      if (!app) return null;
      const res = await callAppTool(app, 'story_app_export_table_db_template', { includeDataRows });
      const sc = res?.structuredContent as { json?: string } | undefined;
      setStatusMsg('已导出 shujuku 兼容模板 JSON');
      return sc?.json ?? null;
    },
  };

  return { analyzer, executor, table, refreshTable };
}
