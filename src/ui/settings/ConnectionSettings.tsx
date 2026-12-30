import React from 'react';
import type { CompanionWebStatusSummary } from '../../core/types';
import { CompanionWebSettings } from '../CompanionWebSettings';
import { ImBridgeSettings, type ImBridgeStatusSummary } from '../ImBridgeSettings';
import { callAppTool } from '../app-rpc';
import type { BootstrapData } from '../app-model';
import type { SettingsActions } from './useSettingsDrafts';

interface ConnectionSettingsProps {
  data: Pick<BootstrapData, 'config' | 'companionWebStatus' | 'imBridgeStatus'>;
  actions: SettingsActions;
  companionMode: boolean;
  relayAuthorized: boolean | null;
  pendingProxySetting: boolean | null;
  setPendingProxySetting: (enabled: boolean | null) => void;
}

export function ConnectionSettings({
  data, actions, companionMode, relayAuthorized, pendingProxySetting, setPendingProxySetting,
}: ConnectionSettingsProps) {
  const { appRef, setData, callTool, setStatusMsg } = actions;
  return (
    <>
      <div className="card-box">
        <div className="row">
          <span className="muted">允许卡片脚本与托管 ST 扩展转发自定义外部模型 API（对话 / 向量 / 重排，仅使用你自填的第三方接口，不消耗 AGY 额度）</span>
          <label className="st-switch" title="允许卡片脚本与托管 ST 扩展转发自定义外部模型 API">
            <input type="checkbox" checked={pendingProxySetting ?? Boolean(data.config.allowExternalApiProxy)}
              disabled={pendingProxySetting !== null}
              onChange={async e => {
                const enabled = e.currentTarget.checked;
                setPendingProxySetting(enabled);
                try { await callTool('story_app_update_config', { allowExternalApiProxy: enabled }); }
                finally { setPendingProxySetting(null); }
              }} />
            <span className="st-slider" />
          </label>
        </div>
      </div>

      {!companionMode ? (
        <>
          <CompanionWebSettings
            config={data.config.companionWeb}
            status={data.companionWebStatus}
            relayAuthorized={relayAuthorized}
            onSave={async (patch) => {
              const ok = await callTool('story_app_update_companion_web', patch as Record<string, unknown>);
              if (ok) {
                setStatusMsg(
                  patch.enabled === false
                    ? '手机伴侣（PWA）服务已关闭'
                    : '手机伴侣（PWA）配置已更新',
                );
              }
            }}
            onRotateSecret={async () => {
              const app = appRef.current;
              if (!app) return;
              const res = await callAppTool(app, 'story_app_rotate_companion_secret', {});
              const sc = res?.structuredContent as
                | { companionWebStatus?: CompanionWebStatusSummary }
                | undefined;
              if (sc?.companionWebStatus) {
                setData((prev) =>
                  prev ? { ...prev, companionWebStatus: sc.companionWebStatus } : prev,
                );
              }
              setStatusMsg('配对码已重置，旧设备登录会话已全部失效');
            }}
            onCopyFallback={async (text) => {
              const app = appRef.current;
              if (!app) return false;
              const res = await callAppTool(app, 'story_app_copy_clipboard', { text });
              const sc = res?.structuredContent as { ok?: boolean } | undefined;
              return Boolean(sc?.ok) && !res?.isError;
            }}
          />

          <ImBridgeSettings
            config={data.config.imBridge}
            status={data.imBridgeStatus}
            onSave={async (payload) => {
              const ok = await callTool('story_app_update_im_bridge', payload as Record<string, unknown>);
              if (ok) {
                setStatusMsg('外部 IM 双向通道配置已保存');
              }
            }}
            onTestSend={async () => {
              const app = appRef.current;
              if (!app) return;
              const res = await callAppTool(app, 'story_app_im_test_send', {});
              const sc = res?.structuredContent as
                | { ok?: boolean; detail?: string; imBridgeStatus?: ImBridgeStatusSummary }
                | undefined;
              if (sc?.imBridgeStatus) {
                setData((prev) => (prev ? { ...prev, imBridgeStatus: sc.imBridgeStatus } : prev));
              }
              setStatusMsg(sc?.detail ? `IM 测试：${sc.detail}` : res?.isError ? 'IM 测试发送失败' : 'IM 测试发送成功');
            }}
          />
        </>
      ) : (
        <div className="card-box">
          <div className="muted">
            手机伴侣连接、配对码与外部 IM 密钥配置仅支持在电脑端 Antigravity 侧边栏中修改。
          </div>
        </div>
      )}
    </>
  );
}
