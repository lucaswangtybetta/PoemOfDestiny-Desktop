import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultConfig, createDefaultState, resolvePlotPlannerConfig, resolveTableDatabaseConfig } from '../src/core/types';
import { buildDefaultTableSheets } from '../src/core/table-db-defaults';
import type { AppClient, BootstrapData } from '../src/ui/app-model';
import { MemoryPanel, type MemoryTab } from '../src/ui/settings/MemoryPanel';
import { SettingsTabs } from '../src/ui/settings/SettingsTabs';
import { AppearanceSettings } from '../src/ui/settings/AppearanceSettings';
import { RuntimeSettings } from '../src/ui/settings/RuntimeSettings';
import { createMemoryActions } from '../src/ui/settings/memory-actions';
import { useSettingsDrafts, type SettingsActions } from '../src/ui/settings/useSettingsDrafts';

const root = path.resolve(__dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'src', 'ui', 'App.tsx'), 'utf8');
const tableDbSrc = fs.readFileSync(path.join(root, 'src', 'ui', 'TableDatabaseSettings.tsx'), 'utf8');

function bootstrap(): BootstrapData {
  return {
    config: createDefaultConfig(),
    cards: [], presets: [], lorebooks: [], latestOptions: [], storyTurns: [],
    sessionState: createDefaultState(), dataDir: '',
    tableDbStatus: {
      config: resolveTableDatabaseConfig(), plotPlanner: resolvePlotPlannerConfig(),
      sharedExecutor: 'subagent', sharedSubagentModel: 'flash', sharedExternalApi: { url: '', model: '' },
      plotPlannerEffectivelyActive: false, directorMode: true, hasExternalApiKey: false, storyKey: 'test',
      templateName: 'Test', effectiveBoundaryOrdinal: 0, hasDataRows: false, sheets: buildDefaultTableSheets(),
      lastProcessedOrdinalBySheet: {}, lockedRowsBySheet: {}, snapshotOrdinals: [], logs: [], pendingTableDbJobs: 0,
    },
  };
}

const actions: SettingsActions = {
  appRef: { current: null }, setData: vi.fn(), callTool: vi.fn(), setStatusMsg: vi.fn(),
};

function renderMemory(memorySubTab: MemoryTab, memoryPlugin?: BootstrapData['config']['memoryPlugin']) {
  const data = bootstrap();
  if (memoryPlugin) data.config.memoryPlugin = memoryPlugin;
  return renderToStaticMarkup(createElement(function Panel() {
    const drafts = useSettingsDrafts(data, actions.callTool, false);
    return createElement(MemoryPanel, {
      data, memorySubTab, drafts: drafts.memory, setMemorySubTab: vi.fn(),
      actions, pendingSend: false, updateFlowLocked: false,
    });
  }));
}

describe('memory settings', () => {
  it('keeps the window and reader controls when the preset provides the summary', () => {
    const standard = renderMemory('window');
    const preset = renderMemory('window', {
      enabled: true, recentFullFloors: 8, usePresetSummary: true, summaryLengthHint: 300, customPrompt: 'draft',
    });
    expect(preset).toContain('沿用预设小总结');
    for (const title of ['小总结目标字数', '自定义摘要提示词']) {
      expect(standard).toContain(title);
      expect(preset).not.toContain(title);
    }
    expect(preset).toContain('完整正文保留楼层数');
    expect(preset).toContain('正文阅读器内显示方式');
  });

  it('renders a single shared executor and analyzer before the first sheet, only in the database view', () => {
    const html = renderMemory('table_db');
    const overview = html.indexOf('结构化记忆数据库（shujuku 模板兼容）');
    const executor = html.indexOf('子智能体档位');
    const analyzer = html.indexOf('周期档案分析（兼容 RUBY v3 配置）');
    const editor = html.indexOf(buildDefaultTableSheets()[0].name);
    expect(overview).toBeGreaterThan(-1);
    expect(executor).toBeGreaterThan(overview);
    expect(analyzer).toBeGreaterThan(executor);
    expect(editor).toBeGreaterThan(analyzer);
    expect(html.match(/value="external_api"/g)).toHaveLength(1);
    expect(html.match(/子智能体档位/g)).toHaveLength(1);
    expect(html).toContain('value="flash_lite"');
    expect(html.slice(analyzer, editor)).toContain('共享后台执行器');
    for (const tab of ['window', 'plot_planner'] as const) {
      expect(renderMemory(tab)).not.toContain('周期档案分析（兼容 RUBY v3 配置）');
    }
  });

  it('refreshes both statuses on entry and keeps the other status on a single table refresh', async () => {
    const initial = bootstrap();
    const tableDbStatus = { ...initial.tableDbStatus!, templateName: 'A' };
    const analyzerStatus = { storyKey: 'original' };
    const callServerTool = vi.fn().mockResolvedValueOnce({ structuredContent: { tableDbStatus, analyzerStatus } })
      .mockResolvedValueOnce({ structuredContent: { tableDbStatus: { ...tableDbStatus, templateName: 'B' },
        analyzerStatus: { storyKey: 'stale' } } });
    let current: BootstrapData | null = initial;
    const memory = createMemoryActions({
      appRef: { current: { callServerTool } as unknown as AppClient },
      setData: change => { current = typeof change === 'function' ? change(current) : change; },
      setStatusMsg: vi.fn(),
    }, false, false);
    await memory.refreshTable(true);
    expect(callServerTool.mock.calls[0][0]).toMatchObject({
      name: 'story_app_call', arguments: { action: 'story_app_get_table_db_status' },
    });
    expect(current).toMatchObject({ tableDbStatus, analyzerStatus });
    await memory.table.onRefresh();
    expect(current).toMatchObject({ tableDbStatus: { templateName: 'B' }, analyzerStatus });
    expect(current?.config).toBe(initial.config);
  });

  it.each([[true, false], [false, true]])('blocks manual fill and analysis during sending or updates (%s, %s)', async (sending, updating) => {
    const callServerTool = vi.fn();
    const setStatusMsg = vi.fn();
    const memory = createMemoryActions({
      appRef: { current: { callServerTool } as unknown as AppClient },
      setData: vi.fn(), setStatusMsg,
    }, sending, updating);
    await memory.table.onRunFill();
    await memory.analyzer.onRunTasks({});
    expect(callServerTool).not.toHaveBeenCalled();
    expect(setStatusMsg).toHaveBeenCalledTimes(2);
    expect(setStatusMsg).toHaveBeenCalledWith(expect.stringContaining(sending ? '正在落笔' : '插件更新'));
  });

  it('forwards a queued analyzer trigger once and keeps the manual fallback when the host rejects it', async () => {
    const callServerTool = vi.fn().mockResolvedValue({ structuredContent: {
      result: { ok: true, mode: 'subagent', triggerPlaceholder: 'start-job' },
    } });
    const sendMessage = vi.fn().mockRejectedValue(new Error('unavailable'));
    const setStatusMsg = vi.fn();
    const memory = createMemoryActions({
      appRef: { current: { callServerTool, sendMessage } as unknown as AppClient },
      setData: vi.fn(), setStatusMsg,
    }, false, false);
    await memory.analyzer.onRunTasks({ runAll: true });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({ role: 'user', content: [{ type: 'text', text: 'start-job' }] });
    expect(setStatusMsg).toHaveBeenCalledWith(expect.stringContaining('请在主对话发送：start-job'));
  });
});

describe('settings layout: executor rows and themed text inputs', () => {
  const analyzerSrc = fs.readFileSync(path.join(root, 'src', 'ui', 'PeriodicAnalyzerSettings.tsx'), 'utf8');

  it('gives the executor select and the subagent tier select a row each', () => {
    const start = analyzerSrc.indexOf('export function SharedExecutorSettings(');
    const end = analyzerSrc.indexOf('export function PeriodicAnalyzerSettings(');
    const shared = analyzerSrc.slice(start, end);
    expect(/<div className="row">\s*<span[^>]*>执行器<\/span>/.test(shared)).toBe(true);
    expect(/<div className="row">\s*<span[^>]*>子智能体档位<\/span>/.test(shared)).toBe(true);
    // The tier label is no longer inline next to the executor select.
    expect(shared).not.toContain('marginLeft: 6');
  });

  it('styles 文本处理 textareas / selects with the shared .textarea / .input classes (like Author\'s Note)', () => {
    for (const file of ['SensitiveFilterSettings.tsx', 'PromptPaddingSettings.tsx']) {
      const src = fs.readFileSync(path.join(root, 'src', 'ui', file), 'utf8');
      const textareas = src.match(/<textarea\b/g) ?? [];
      expect(textareas.length).toBeGreaterThan(0);
      expect(src.match(/<textarea\s*\n\s*className="textarea"/g)?.length ?? 0).toBe(textareas.length);
      expect(src).not.toMatch(/<textarea\s*\n\s*rows=/);
      const selects = src.match(/<select\b/g) ?? [];
      expect(src.match(/<select\s*\n\s*className="input"/g)?.length ?? 0).toBe(selects.length);
    }
  });

  it('unifies toggles as st-switch, numbers as number inputs and selects as .input (like 剧情渲染与世界书设置)', () => {
    for (const src of [tableDbSrc, analyzerSrc]) {
      // Every checkbox toggle is rendered as a capsule switch (one st-slider per checkbox).
      const checkboxes = src.match(/type="checkbox"/g) ?? [];
      expect(checkboxes.length).toBeGreaterThan(0);
      expect(src.match(/<span className="st-slider" \/>/g)?.length ?? 0).toBe(checkboxes.length);
    }
    // 剧情导演: the old button-group presets are gone; those settings are number inputs saved on blur.
    expect(tableDbSrc).not.toContain('[6, 10, 20, 30, 50].map');
    expect(tableDbSrc).not.toContain('[0, 4, 8, 12, 20].map');
    expect(tableDbSrc).not.toContain('[0, 20, 40, 60, 80].map');
    expect(tableDbSrc).not.toContain('[4, 6, 10, 15].map');
    for (const draft of ['plotIntervalDraft', 'plotMinSpacingDraft', 'plotStallDraft', 'plotContextTurnsDraft']) {
      expect(tableDbSrc).toContain(`value={${draft}}`);
    }
    expect(tableDbSrc).toContain('commitPlotNumber(');
    // 剧情导演: 自适应间隔 / 自适应上限 / 格式重试次数 are each their own .row.
    expect(tableDbSrc).toContain('<strong>自适应间隔</strong>');
    expect(tableDbSrc).toContain('<strong>自适应上限</strong>');
    expect(tableDbSrc).toContain('<strong>格式重试次数</strong>');
  });

  it('uses capsule switches in 文本处理 and the 滑动窗口 header toggle too', () => {
    for (const file of ['SensitiveFilterSettings.tsx', 'PromptPaddingSettings.tsx']) {
      const src = fs.readFileSync(path.join(root, 'src', 'ui', file), 'utf8');
      const checkboxes = src.match(/type="checkbox"/g) ?? [];
      expect(checkboxes.length).toBeGreaterThan(0);
      expect(src.match(/<span className="st-slider" \/>/g)?.length ?? 0).toBe(checkboxes.length);
    }
    const window = renderMemory('window');
    expect(window).not.toContain('窗口开关：已开启');
    expect(window).toContain('滑动窗口与逐楼小总结（第一层记忆）');
    expect(window).toContain('<label class="st-switch" title="滑动窗口记忆开关">');
  });
});

describe('settings tabs', () => {
  it('keeps desktop-only operations out of the companion tab bar', () => {
    for (const companionMode of [true, false]) {
      const html = renderToStaticMarkup(createElement(SettingsTabs, {
        stateSubTab: 'overview', setStateSubTab: vi.fn(), companionMode, hostMountEnabled: true, config: {},
      }));
      expect(html.match(/<button/g)).toHaveLength(companionMode ? 5 : 7);
      for (const label of ['状态总览', '外观与阅读', '文本处理', '运行与存档', '外部连接']) {
        expect(html).toContain(label);
      }
      for (const label of ['扩展与插件', '关于与更新']) expect(html.includes(label)).toBe(!companionMode);
    }
  });

  it('routes each group to its own settings implementation', () => {
    const views: Record<string, string> = {
      overview: 'SettingsOverview', text: 'TextSettings', extensions: 'ExtensionSettings',
      connect: 'ConnectionSettings', about: 'UpdateAboutCard', appearance: 'AppearanceSettings', runtime: 'RuntimeSettings',
    };
    for (const [key, view] of Object.entries(views)) {
      const branch = new RegExp(`stateSubTab === '${key}' && \\(?\\s*<${view}\\b`);
      expect(branch.test(appSrc), view).toBe(true);
    }
    const settings = (name: string) => fs.readFileSync(path.join(root, 'src/ui/settings', name + '.tsx'), 'utf8');
    expect(appSrc).toContain('<TavernFrontendHost');
    expect(settings('SettingsOverview')).toContain('基础状态栏');
    expect(settings('TextSettings')).toContain('<SensitiveFilterSettings');
    expect(settings('TextSettings')).toContain('<PromptPaddingSettings');
    expect(settings('ExtensionSettings')).toContain('扩展与宿主挂载总开关');
    expect(settings('ExtensionSettings')).toContain('allowHostDomHelperMount');
    expect(settings('ExtensionSettings')).toContain('<ManagedExtensionsSettings');
    expect(settings('ConnectionSettings')).toContain('<ImBridgeSettings');
    expect(settings('ConnectionSettings')).toContain('allowExternalApiProxy');
    expect(settings('ConnectionSettings')).not.toContain('<ManagedExtensionsSettings');
  });

  it.each([860, '70%'] as const)('keeps reading controls and a selected reading width of %s', width => {
    const data = bootstrap();
    data.config.maxReadingWidth = width;
    const html = renderToStaticMarkup(createElement(function Panel() {
      const drafts = useSettingsDrafts(data, actions.callTool, false);
      return createElement(AppearanceSettings, {
        config: data.config, drafts: drafts.appearance, visibleFloorLimit: 10, updateFlowLocked: false,
        callTool: vi.fn(), fullscreenSettings: null,
      });
    }));
    expect(html).toContain('外观与页面尺寸');
    expect(html).toContain('作者注释');
    expect(html).toContain('剧情渲染与世界书设置');
    expect(html).toContain(typeof width === 'number' ? '原设置（860px）' : 'value="70%" selected=""');
    expect([...html.matchAll(/data-swatch="([^"]+)"/g)].map(match => match[1]))
      .toEqual(['classic', 'day', 'agy', 'parchment', 'pine']);
    expect(html).toContain('青瓷');
    expect(html).toContain('松岚');
  });

  it('renders the writer and playthrough controls together, locking slot changes while updating', () => {
    const data = bootstrap();
    data.chatSlots = [{ slotId: 'default', storyKey: 'test', label: '原存档', turnCount: 0, updatedAt: 'now' }];
    const html = renderToStaticMarkup(createElement(RuntimeSettings, {
      data, activeCard: { name: '角色' }, actions, pendingSend: false, updateFlowLocked: true,
      writerSwitchLocked: false, handleSelectDirectorSubagent: vi.fn(),
    }));
    expect(html).toContain('运行架构（单窗口导演模式）');
    expect(html).toContain('多周目存档管理');
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>\+ 开启新周目/);
  });

  it('stacks runtime setting controls below their descriptions on desktop and mobile', () => {
    const html = renderToStaticMarkup(createElement(RuntimeSettings, {
      data: bootstrap(), activeCard: null, actions, pendingSend: false, updateFlowLocked: false,
      writerSwitchLocked: false, handleSelectDirectorSubagent: vi.fn(),
    }));
    expect(html.match(/class="row runtime-setting-row"/g)).toHaveLength(6);
    expect(html.match(/class="input runtime-setting-select"/g)).toHaveLength(5);
    expect(html).not.toMatch(/<select[^>]*style=/);

    const stylesCss = fs.readFileSync(path.join(root, 'src', 'ui', 'styles.css'), 'utf8');
    expect(stylesCss).toMatch(/\.runtime-setting-row\s*\{[^}]*flex-direction:\s*column;[^}]*align-items:\s*flex-start;/s);
    expect(stylesCss).toMatch(/\.runtime-setting-row\s*>\s*\.runtime-setting-select\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;/s);
  });
});
