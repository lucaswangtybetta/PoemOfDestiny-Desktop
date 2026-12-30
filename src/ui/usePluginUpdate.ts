import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { callAppTool } from './app-rpc';
import type { AppClient, BootstrapData, InstallUpdateResponse, TabKey } from './app-model';
import {
  blockingActivityItems, describeInstallStatus, describeUpdateStatus, isInstallInProgress,
  isUpdateSnapshotStale, resolveUpdateStatus, warningActivityItems,
  type UpdateActivityItem, type UpdateChannel, type UpdateInstallState, type UpdateSnapshot,
} from './update-view';

interface PluginUpdateOptions {
  appRef: RefObject<AppClient | null>;
  data: BootstrapData | null;
  setData: Dispatch<SetStateAction<BootstrapData | null>>;
  setStatusMsg: Dispatch<SetStateAction<string>>;
  companionMode: boolean;
  tab: TabKey;
  stateSubTab: string;
  pendingSend: string | null;
  uiVersion: string;
}

const TERMINAL_RETENTION_MS = 10 * 60 * 1000;

// 常驻在 App 根部。用户离开「关于」时仍要跟踪安装，并让发送入口和 IM 看到同一把更新锁。
export function usePluginUpdate({
  appRef, data, setData, setStatusMsg, companionMode, tab, stateSubTab, pendingSend, uiVersion,
}: PluginUpdateOptions) {
  // ── 插件内更新（banner / 「关于与更新」/ 安装流程）────────────────────────────
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateCheckMessage, setUpdateCheckMessage] = useState('');
  const [updateInstall, setUpdateInstall] = useState<UpdateInstallState>({ status: 'idle' });
  const [updateSubmitting, setUpdateSubmitting] = useState(false);
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);
  const [updateConfirmItems, setUpdateConfirmItems] = useState<UpdateActivityItem[]>([]);
  const updateConfirmDialog = useRef<HTMLDialogElement>(null);
  const updateHydratedRef = useRef(false);
  const updateOpenCheckRef = useRef(false);
  const updateAboutCheckRef = useRef(false);
  const lastNotifiedInstallKeyRef = useRef('');
  const lastInstallMessageRef = useRef('');
  const installEpoch = useRef(0);
  const updateChannel: UpdateChannel = data?.config.updateChannel === 'beta' ? 'beta' : 'stable';
  const updateFlowLocked = updateSubmitting || isInstallInProgress(updateInstall.status);
  const updateFlowLockedRef = useRef(updateFlowLocked);
  updateFlowLockedRef.current = updateFlowLocked;
  const updateInstallRef = useRef(updateInstall);
  updateInstallRef.current = updateInstall;
  useEffect(() => {
    if (updateConfirmOpen && updateConfirmDialog.current && !updateConfirmDialog.current.open) {
      updateConfirmDialog.current.showModal();
    }
  }, [updateConfirmOpen]);

  // Re-adopt an in-flight / ready update started before the pane was reopened.
  useEffect(() => {
    if (companionMode || !data || updateHydratedRef.current) return;
    updateHydratedRef.current = true;
    void (async () => {
      const sc = await syncUpdateStatusOnce();
      if (sc && sc.status !== 'idle') applyUpdateStatusPayload(sc);
    })();
  }, [Boolean(data), companionMode]);

  // Sidebar open: stale-only check when auto checking is enabled.
  useEffect(() => {
    if (companionMode || !data || updateOpenCheckRef.current) return;
    updateOpenCheckRef.current = true;
    if (data.config.autoCheckUpdates === false) return;
    if (isUpdateSnapshotStale(data.updateInfo)) void refreshUpdateInfo(false);
  }, [Boolean(data), companionMode]);

  // Switching to 「关于与更新」: stale-only check once per visit.
  useEffect(() => {
    if (companionMode || tab !== 'state' || stateSubTab !== 'about') {
      if (tab !== 'state' || stateSubTab !== 'about') updateAboutCheckRef.current = false;
      return;
    }
    if (updateAboutCheckRef.current || !data) return;
    updateAboutCheckRef.current = true;
    if (data.config.autoCheckUpdates === false) return;
    if (isUpdateSnapshotStale(data.updateInfo)) void refreshUpdateInfo(false);
  }, [tab, stateSubTab, Boolean(data), companionMode]);

  // Progress poll every 1.5 s (skipped while a start/install RPC is still in flight);
  // while `ready`, refresh activity immediately and every 5 s.
  useEffect(() => {
    if (companionMode || updateSubmitting) return;
    const status = updateInstall.status;
    if (isInstallInProgress(status)) {
      let cancelled = false;
      const poll = async () => {
        if (cancelled) return;
        const sc = await syncUpdateStatusOnce();
        if (!cancelled && sc) applyUpdateStatusPayload(sc);
      };
      const timer = window.setInterval(() => {
        void poll();
      }, 1500);
      void poll();
      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    }
    if (status === 'ready') {
      let cancelled = false;
      const refreshActivity = async () => {
        if (cancelled) return;
        await refreshUpdateActivity();
      };
      const timer = window.setInterval(() => {
        void refreshActivity();
      }, 5000);
      void refreshActivity();
      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    }
    if ((status === 'failed' || status === 'rolled-back') && typeof updateInstall.at === 'number' && Number.isFinite(updateInstall.at)) {
      let cancelled = false;
      const remainingMs = updateInstall.at + TERMINAL_RETENTION_MS - Date.now() + 1000;
      const delayMs = Math.max(1000, remainingMs);
      const timer = window.setTimeout(() => {
        void (async () => {
          if (cancelled) return;
          const sc = await syncUpdateStatusOnce();
          if (!cancelled && sc) applyUpdateStatusPayload(sc);
        })();
      }, delayMs);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    return;
  }, [updateInstall.status, updateInstall.at, updateSubmitting, companionMode]);

  function appToolErrorText(res: unknown): string {
    const content = (res as { content?: Array<{ text?: unknown }> } | null)?.content ?? [];
    const text = content
      .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
      .filter(Boolean)
      .join(' ');
    return text || '未知工具错误';
  }

  async function refreshUpdateInfo(force: boolean): Promise<UpdateSnapshot | undefined> {
    const app = appRef.current;
    if (!app) return undefined;
    setUpdateChecking(true);
    try {
      const res = await callAppTool(app, 'story_app_check_update', force ? { force: true } : {});
      if (res?.isError) {
        setUpdateCheckMessage(`检查失败：${appToolErrorText(res)}`);
        return undefined;
      }
      const sc = res?.structuredContent as UpdateSnapshot | undefined;
      if (!sc || typeof sc.status !== 'string') return undefined;
      setData((prev) => (prev ? { ...prev, updateInfo: sc } : prev));
      setUpdateCheckMessage(
        describeUpdateStatus(resolveUpdateStatus(sc), {
          version: sc.version,
          currentVersion: sc.currentVersion || uiVersion,
        }),
      );
      const currentInstall = updateInstallRef.current;
      if (
        sc.status === 'current' && !updateFlowLockedRef.current &&
        (currentInstall.status === 'failed' ||
          currentInstall.status === 'rolled-back' ||
          currentInstall.status === 'ready') &&
        (!currentInstall.version || currentInstall.version === sc.version)
      ) {
        const liveStatus = await syncUpdateStatusOnce();
        if (liveStatus) applyUpdateStatusPayload(liveStatus);
      }
      return sc;
    } catch (err) {
      setUpdateCheckMessage(`检查失败：${String(err)}`);
      return undefined;
    } finally {
      setUpdateChecking(false);
    }
  }

  /** One-shot status read; `null` when the backend answer is unreadable (fail-open). */
  async function syncUpdateStatusOnce(): Promise<UpdateInstallState | null> {
    const app = appRef.current;
    if (!app) return null;
    const epoch = installEpoch.current;
    try {
      const res = await callAppTool(app, 'story_app_update_status', {});
      // 旧检查晚于新安装返回时，idle 会错误解除发送锁并中止进度轮询。
      if (res?.isError || epoch !== installEpoch.current) return null;
      const sc = res?.structuredContent as UpdateInstallState | undefined;
      return sc && typeof sc.status === 'string' ? sc : null;
    } catch {
      // fail-open: update status is optional metadata
      return null;
    }
  }

  function applyUpdateStatusPayload(sc: UpdateInstallState) {
    if (sc.status === 'idle') {
      const expired = lastInstallMessageRef.current;
      if (expired) setStatusMsg(current => current === expired ? '' : current);
      lastInstallMessageRef.current = '';
      lastNotifiedInstallKeyRef.current = '';
      setUpdateInstall({ status: 'idle' });
      return;
    }
    setUpdateInstall({
      status: sc.status,
      version: sc.version,
      attemptId: sc.attemptId,
      error: sc.error,
      busyItems: sc.busyItems,
      at: sc.at,
    });
    if (sc.status === 'completed' || sc.status === 'failed' || sc.status === 'rolled-back') {
      const notifyKey = `${sc.status}\u0000${sc.attemptId ?? ''}\u0000${sc.version ?? ''}\u0000${sc.error ?? ''}`;
      if (lastNotifiedInstallKeyRef.current !== notifyKey) {
        lastNotifiedInstallKeyRef.current = notifyKey;
        const message = sc.status === 'completed'
          ? '更新完成，请重启 Antigravity 以启用新版本'
          : describeInstallStatus(sc.status, { version: sc.version, error: sc.error });
        lastInstallMessageRef.current = message;
        setStatusMsg(message);
      }
    } else {
      lastNotifiedInstallKeyRef.current = '';
    }
  }

  async function refreshUpdateActivity() {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool(app, 'story_app_check_activity', {});
      if (res?.isError) return;
      const sc = res?.structuredContent as { items?: UpdateActivityItem[] } | undefined;
      if (sc && Array.isArray(sc.items)) {
        setUpdateInstall((prev) =>
          prev.status === 'ready' ? { ...prev, busyItems: sc.items } : prev,
        );
      }
    } catch {
      // transient activity probe errors are ignored
    }
  }

  async function startUpdateConfirm() {
    const info = data?.updateInfo;
    if (!info || info.status !== 'available' || !info.canInstall || !info.version) {
      void refreshUpdateInfo(true);
      return;
    }
    if (pendingSend) {
      setStatusMsg('侧栏有消息正在发送，请等本轮完成后再更新');
      return;
    }
    if (updateFlowLocked) return;
    setUpdateConfirmItems([]);
    const app = appRef.current;
    if (app) {
      try {
        const res = await callAppTool(app, 'story_app_check_activity', {});
        if (!res?.isError) {
          const sc = res?.structuredContent as { items?: UpdateActivityItem[] } | undefined;
          if (sc && Array.isArray(sc.items)) setUpdateConfirmItems(sc.items);
        }
      } catch {
        // activity pre-check is advisory; the backend re-checks on install
      }
    }
    setUpdateConfirmOpen(true);
  }

  async function submitUpdateInstall(
    version: string,
    intent: 'update' | 'install',
    readyFallback?: { busyItems?: UpdateActivityItem[] },
  ) {
    const app = appRef.current;
    if (!app || updateSubmitting) return;
    installEpoch.current++;
    setUpdateSubmitting(true);
    try {
      const res = await callAppTool(app, 'story_app_install_update', { version, intent });
      if (res?.isError) {
        setUpdateInstall({ status: 'failed', version, error: appToolErrorText(res), at: Date.now() });
        return;
      }
      const sc = res?.structuredContent as InstallUpdateResponse | undefined;
      if (!sc || typeof sc.status !== 'string') {
        setUpdateInstall(
          intent === 'install'
            ? { status: 'ready', version, busyItems: readyFallback?.busyItems }
            : { status: 'idle' },
        );
        return;
      }
      if (sc.status === 'version-changed') {
        setUpdateInstall({ status: 'idle' });
        if (sc.updateInfo) {
          setData((prev) => (prev ? { ...prev, updateInfo: sc.updateInfo } : prev));
          setUpdateCheckMessage(
            describeUpdateStatus(resolveUpdateStatus(sc.updateInfo), {
              version: sc.updateInfo.version,
              currentVersion: sc.updateInfo.currentVersion || uiVersion,
            }),
          );
        } else {
          void refreshUpdateInfo(true);
        }
        setStatusMsg('更新版本已变化，请重新确认更新');
        return;
      }
      if (sc.status === 'busy') {
        const liveStatus = await syncUpdateStatusOnce();
        const warnLabels = warningActivityItems(sc.items ?? []).map((item) => item.label);
        const busyHint = warnLabels.length > 0 ? `已有更新进程在运行：${warnLabels.join('；')}` : '';
        if (intent === 'update') {
          if (liveStatus && liveStatus.status !== 'idle') {
            applyUpdateStatusPayload(liveStatus);
            if (isInstallInProgress(liveStatus.status) || liveStatus.status === 'ready') {
              setStatusMsg(busyHint || '已有更新进程在运行，已同步当前进度');
            }
            return;
          }
          setUpdateInstall({ status: 'preparing', version: sc.version || version });
          setStatusMsg(busyHint || '已有更新进程在运行，正在同步进度…');
          return;
        }
        if (
          liveStatus &&
          (isInstallInProgress(liveStatus.status) ||
            liveStatus.status === 'completed' ||
            liveStatus.status === 'failed' ||
            liveStatus.status === 'rolled-back')
        ) {
          applyUpdateStatusPayload(liveStatus);
          if (isInstallInProgress(liveStatus.status)) {
            setStatusMsg(busyHint || '已有更新进程在运行，已同步当前进度');
          }
          return;
        }
        setUpdateInstall({
          status: 'ready',
          version: sc.version || version,
          busyItems: sc.items,
        });
        setStatusMsg(
          blockingActivityItems(sc.items ?? []).length > 0
            ? '仍有进行中的任务，暂未安装'
            : '已有更新进程在运行，暂未安装',
        );
        return;
      }
      setUpdateInstall({
        status: 'preparing',
        version: sc.version || version,
        attemptId: sc.attemptId,
      });
      const warnLabels = warningActivityItems(sc.items ?? []).map((item) => item.label);
      if (warnLabels.length > 0) {
        setStatusMsg(`已开始更新（提示：${warnLabels.join('；')}）`);
      }
    } catch (err) {
      setUpdateInstall({ status: 'failed', version, error: String(err), at: Date.now() });
    } finally {
      setUpdateSubmitting(false);
    }
  }

  async function confirmStartUpdate() {
    const info = data?.updateInfo;
    if (!info?.version) return;
    const version = info.version;
    updateConfirmDialog.current?.close();
    setUpdateConfirmOpen(false);
    if (pendingSend) {
      setStatusMsg('侧栏有消息正在发送，请等本轮完成后再更新');
      return;
    }
    await submitUpdateInstall(version, 'update');
  }

  async function installDownloadedUpdate() {
    const installState = updateInstall;
    if (installState.status !== 'ready') return;
    if (pendingSend) {
      setStatusMsg('侧栏有消息正在发送，请等本轮完成后再安装');
      return;
    }
    if (blockingActivityItems(installState.busyItems ?? []).length > 0) {
      setStatusMsg('仍有进行中的任务，请等任务结束后再安装');
      return;
    }
    const version = installState.version || data?.updateInfo?.version || '';
    if (!version) return;
    await submitUpdateInstall(version, 'install', { busyItems: installState.busyItems });
  }

  async function dismissUpdateVersion() {
    const version = data?.updateInfo?.version;
    if (!version) return;
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool(app, 'story_app_dismiss_update', { version });
      if (res?.isError) {
        setStatusMsg(`忽略此版本失败：${appToolErrorText(res)}`);
        return;
      }
      const sc = res?.structuredContent as UpdateSnapshot | undefined;
      if (sc && typeof sc.status === 'string') {
        setData((prev) => (prev ? { ...prev, updateInfo: sc } : prev));
        setUpdateCheckMessage('');
      }
    } catch (err) {
      setStatusMsg(`忽略此版本失败：${String(err)}`);
    }
  }

  return {
    updateChecking, updateCheckMessage, updateInstall, updateSubmitting,
    updateConfirmOpen, setUpdateConfirmOpen, updateConfirmItems, updateConfirmDialog,
    updateChannel, updateFlowLocked, updateFlowLockedRef, refreshUpdateInfo, refreshUpdateActivity,
    startUpdateConfirm, dismissUpdateVersion, installDownloadedUpdate, confirmStartUpdate,
  };
}
