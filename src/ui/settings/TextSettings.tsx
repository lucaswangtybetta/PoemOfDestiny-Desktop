import React from 'react';
import type { RewriteEngineSettings } from '../../core/types';
import { callAppTool } from '../app-rpc';
import type { BootstrapData } from '../app-model';
import { SensitiveFilterSettings, type SensitiveFilterPreviewResult } from '../SensitiveFilterSettings';
import { PromptPaddingSettings, type PromptPaddingPreviewResult } from '../PromptPaddingSettings';
import { RewriteSettings, type RewriteSummary } from '../RewriteSettings';
import type { SettingsActions } from './useSettingsDrafts';

interface TextSettingsProps {
  data: Pick<BootstrapData, 'config' | 'rewriteSummary'>;
  actions: SettingsActions;
}

export function TextSettings({ data, actions }: TextSettingsProps) {
  const { appRef, setData, callTool, setStatusMsg } = actions;
  return (
    <>
      <SensitiveFilterSettings
        config={data.config.sensitiveWordFilter}
        onSave={async (patch, toast) => {
          const ok = await callTool('story_app_update_config', {
            sensitiveWordFilter: patch,
          });
          if (ok && toast) {
            setStatusMsg(toast);
          }
        }}
        onPreview={async (text, draftConfig) => {
          const app = appRef.current;
          if (!app) return null;
          const res = await callAppTool(app, 'story_app_preview_sensitive_filter', {
            text,
            config: draftConfig,
          });
          const sc = res?.structuredContent as SensitiveFilterPreviewResult | undefined;
          return sc ?? null;
        }}
      />

      <PromptPaddingSettings
        config={data.config.promptPadding}
        onSave={async (patch, toast) => {
          const ok = await callTool('story_app_update_config', {
            promptPadding: patch,
          });
          if (ok && toast) {
            setStatusMsg(toast);
          }
        }}
        onPreview={async (draftConfig) => {
          const app = appRef.current;
          if (!app) return null;
          const res = await callAppTool(app, 'story_app_preview_prompt_padding', {
            config: draftConfig,
          });
          const sc = res?.structuredContent as PromptPaddingPreviewResult | undefined;
          return sc ?? null;
        }}
      />

      <RewriteSettings
        config={data.config.rewriteEngine}
        summary={data.rewriteSummary}
        onUpdateConfig={async (patch, toast) => {
          const app = appRef.current;
          if (!app) return;
          const res = await callAppTool(app, 'story_app_rewrite_control', {
            action: 'updateConfig',
            ...patch,
          });
          const sc = res?.structuredContent as { config?: RewriteEngineSettings; summary?: RewriteSummary } | undefined;
          if (!res?.isError && sc) {
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    config: { ...prev.config, rewriteEngine: sc.config ?? prev.config.rewriteEngine },
                    rewriteSummary: sc.summary ?? prev.rewriteSummary,
                  }
                : prev,
            );
            if (toast) setStatusMsg(toast);
          }
        }}
        onImportRules={async (jsonText, filename) => {
          const app = appRef.current;
          if (!app) return;
          try {
            const res = await callAppTool(app, 'story_app_rewrite_control', {
              action: 'importRules',
              jsonText,
            });
            const sc = res?.structuredContent as { config?: RewriteEngineSettings; summary?: RewriteSummary } | undefined;
            if (!res?.isError && sc?.summary) {
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      config: { ...prev.config, rewriteEngine: sc.config ?? prev.config.rewriteEngine },
                      rewriteSummary: sc.summary,
                    }
                  : prev,
              );
              setStatusMsg(`已导入词汇映射规则 ${filename}（${sc.summary.processorCount} 个处理器）`);
            } else {
              const errText = res?.content?.find((c) => c.type === 'text' && 'text' in c)?.text;
              setStatusMsg(errText ? `导入词汇映射规则失败：${errText}` : '导入词汇映射规则失败，请确认文件为有效 JSON');
            }
          } catch (err) {
            setStatusMsg(`导入词汇映射规则失败：${err instanceof Error ? err.message : String(err)}`);
          }
        }}
        onApplyNow={async (scope) => {
          const app = appRef.current;
          if (!app) return;
          try {
            const res = await callAppTool(app, 'story_app_rewrite_control', {
              action: scope === 'latest' ? 'applyLatestFloor' : 'applyAllFloors',
            });
            const sc = res?.structuredContent as { touchedFloors?: number; totalReplacements?: number } | undefined;
            if (!res?.isError && sc) {
              setStatusMsg(`词汇映射完成：净化 ${sc.touchedFloors ?? 0} 层，替换 ${sc.totalReplacements ?? 0} 处`);
              await callTool('story_app_bootstrap', {});
            } else {
              const errText = res?.content?.find((c) => c.type === 'text' && 'text' in c)?.text;
              setStatusMsg(errText ? `词汇映射执行失败：${errText}` : '词汇映射执行失败');
            }
          } catch (err) {
            setStatusMsg(`词汇映射执行失败：${err instanceof Error ? err.message : String(err)}`);
          }
        }}
      />
    </>
  );
}
