import React from 'react';
import { GlobalHelperList } from '../GlobalHelperManager';
import type { ManagedExtensionInfo } from '../../core/types';
import { ManagedExtensionsSettings } from '../ManagedExtensionsSettings';
import { callAppTool } from '../app-rpc';
import type { SettingsActions } from './useSettingsDrafts';

type ExtensionSettingsProps = Omit<React.ComponentProps<typeof ManagedExtensionsSettings>, 'onToggle'> & {
  actions: SettingsActions;
  localReader?: boolean;
};

// 扩展在正文冷启动时就会查询这两个节点，并把控件和监听器绑定在节点上。
// 外层仅控制可见性，槽内的 DOM 由扩展及其卸载回调管理。切页不能重建这两个 div。
export function ExtensionSettingsSlots({ visible }: { visible: boolean }) {
  return (
    <section className="extension-settings-slots" aria-label="插件设置" hidden={!visible}>
      <div id="extensions_settings" />
      <div id="extensions_settings2" />
    </section>
  );
}

export function ExtensionSettings({ actions, localReader, ...manager }: ExtensionSettingsProps) {
  const { appRef, setData, callTool, setStatusMsg } = actions;
  const { hostMountEnabled } = manager;
  return (
    <>
      <div className="card-box">
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong>{!localReader && '🧩 '}扩展与宿主挂载总开关</strong>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 12 }}>
              {hostMountEnabled ? '已开启' : '已关闭'}
            </span>
            <label className="st-switch" title="扩展与宿主挂载总开关">
              <input
                type="checkbox"
                aria-label="扩展与宿主挂载总开关"
                disabled={manager.busy}
                checked={hostMountEnabled}
                onChange={e => void callTool('story_app_update_config', { allowHostDomHelperMount: e.currentTarget.checked })}
              />
              <span className="st-slider" />
            </label>
          </div>
        </div>
        <div className="muted" style={{ marginTop: 6, lineHeight: 1.55 }}>
          同时控制酒馆扩展、正文下方的助手交互面板和扩展菜单。关闭后会停止加载扩展，部分已运行的脚本需要关闭并重新打开侧栏才能完全停用。
        </div>
      </div>

      {localReader ? (
        <div className="card-box">
          <strong>全局助手脚本</strong>
          <p className="muted">在「预设」中导入全局助手。启用的脚本能读写故事和变量，请只使用可信来源。</p>
          {manager.helpers?.length && manager.onToggleHelper
            ? <GlobalHelperList scripts={manager.helpers} busy={Boolean(manager.busy)} onToggle={manager.onToggleHelper} />
            : <span className="muted">未导入全局助手</span>}
        </div>
      ) : <ManagedExtensionsSettings
        {...manager}
        onToggle={async (id, enabled) => {
          const app = appRef.current;
          if (!app) {
            setStatusMsg('切换托管扩展失败，侧栏尚未连接');
            return;
          }
          try {
            const res = await callAppTool(app, 'story_app_managed_extension', {
              action: 'toggle', id, enabled,
            });
            const sc = res?.structuredContent as { ok?: boolean; extensions?: ManagedExtensionInfo[] } | undefined;
            if (res?.isError || sc?.ok === false || !sc?.extensions) {
              const errText = res?.content?.find((c) => c.type === 'text' && 'text' in c)?.text;
              setStatusMsg(errText ? `切换托管扩展失败，${errText}` : '切换托管扩展失败');
              return;
            }
            // 只在持久化确认后交给 useManagedExtensions 处理启停，避免失败时先移除运行中的样式。
            setData((prev) => (prev ? { ...prev, managedExtensions: sc.extensions } : prev));
            setStatusMsg(enabled ? `已启用托管扩展 ${id}` : `已关闭托管扩展 ${id}`);
          } catch (error) {
            setStatusMsg(`切换托管扩展失败，${error instanceof Error ? error.message : String(error)}`);
          }
        }}
      />}
    </>
  );
}
