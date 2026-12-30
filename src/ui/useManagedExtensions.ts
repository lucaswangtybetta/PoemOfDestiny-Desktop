import { useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { AppClient, BootstrapData } from './app-model';
import { callAppTool } from './app-rpc';
import type { ManagedExtensionInfo, ManagedExtensionUpdateCheck } from '../core/types';
import { resolveEffectiveHostBaseUrl } from './st-api-proxy';
import {
  ManagedExtensionRuntime, extensionRevision, type ExtensionHost, type ManagedExtensionStatus,
} from './compat/extension-lifecycle';
import { ensureHostDomCompatShims } from './host-compat';
import { ST_EVENT_TYPES, type createContextEventSource } from './st-context';
import type { StageUpload } from './upload';

// 资源与侧栏同寿命。先注册卸载清理，再挂载兼容环境；扩展的加载要等 DOM 补丁生效。
export function useExtensionSession() {
  const [runtime] = useState(() => new ManagedExtensionRuntime());
  const hostMountEnabledRef = useRef(false);
  useEffect(() => () => runtime.dispose(), [runtime]);
  return { runtime, hostMountEnabledRef };
}

interface ManagedExtensionOptions {
  appRef: RefObject<AppClient | null>;
  data: BootstrapData | null;
  setData: Dispatch<SetStateAction<BootstrapData | null>>;
  latestDataForProxyRef: RefObject<BootstrapData | null>;
  setStatusMsg: (message: string) => void;
  hostMountEnabled: boolean;
  waitingForHelper: false | 'frontend' | 'iframe';
  settingsState: 'loading' | 'ready' | 'failed';
  eventSource: ReturnType<typeof createContextEventSource>;
  stageUploadText: StageUpload;
  beginExtensionCapture: ExtensionHost['beginExtensionCapture'];
}

export function useManagedExtensions(
  session: ReturnType<typeof useExtensionSession>,
  { appRef, data, setData, latestDataForProxyRef, setStatusMsg, hostMountEnabled, waitingForHelper, settingsState, eventSource, stageUploadText, beginExtensionCapture }: ManagedExtensionOptions,
) {
  const { runtime, hostMountEnabledRef } = session;
  // AGY 仍在分片读取卡片时还没有助手 iframe，不能提前耗尽其挂载时间。
  // 读取失败由 App 直接放行。宿主不响应时保留有界等待，避免卡住发送。
  const [helperTimeout, setHelperTimeout] = useState<typeof waitingForHelper>(false);
  useEffect(() => {
    setHelperTimeout(false);
    if (!waitingForHelper) return;
    const timer = window.setTimeout(() => setHelperTimeout(waitingForHelper), waitingForHelper === 'frontend' ? 30000 : 4000);
    return () => window.clearTimeout(timer);
  }, [waitingForHelper]);
  const helperPending = !!waitingForHelper && waitingForHelper !== helperTimeout;
  const activation = useRef<{ ready: Promise<void>; finish: () => void } | null>(null);
  // 下载可能跨越设置页切换。与扩展列表一起保留状态，避免重复发起安装。
  const [installingCatalogUrl, setInstallingCatalogUrl] = useState<string | null>(null);
  const [loadedManagedExtIds, setLoadedManagedExtIds] = useState<string[]>([]);
  const [managedExtStatuses, setManagedExtStatuses] = useState<Record<string, ManagedExtensionStatus>>({});
  const managedExtErrors = useMemo(() => Object.fromEntries(Object.entries(managedExtStatuses)
    .filter(([, status]) => status.state === 'failed' || status.state === 'missing')
    .map(([id, status]) => [id, status.message ?? '扩展不可用'])), [managedExtStatuses]);
  const [managedExtUpdateChecks, setManagedExtUpdateChecks] = useState<
    Record<string, ManagedExtensionUpdateCheck>
  >({});
  // 消息刷新也会重建 extensions 数组。只在清单、开关或版本改变后重新协调加载。
  const manifestSignature = useMemo(() => JSON.stringify(
    (data?.managedExtensions ?? []).map(ext => [ext.enabled, extensionRevision(ext)]),
  ), [data?.managedExtensions]);

  useEffect(() => {
    const app = appRef.current;
    const all = latestDataForProxyRef.current?.managedExtensions ?? [];
    const hasEnabled = hostMountEnabled && all.some(ext => ext.enabled);
    // 首次渲染到 APP_READY 之间已经可以点击发送。等待本次激活，避免漏掉首轮注入。
    // 如果读取设置或加载模块时切换了开关，只有最后一批完成后才能放行。
    if (hasEnabled && !activation.current) {
      let finish!: () => void;
      const ready = new Promise<void>(resolve => { finish = resolve; });
      activation.current = { ready, finish };
    }
    if (hostMountEnabled && (settingsState === 'loading' || (hasEnabled && helperPending && settingsState === 'ready'))) return;
    if (hasEnabled && settingsState === 'failed') setStatusMsg('扩展设置读取失败，已暂停加载托管扩展。请刷新侧栏重试。');
    const enabled = hostMountEnabled && settingsState === 'ready' && !!app;
    if (enabled) ensureHostDomCompatShims();
    let current = true;
    void runtime.reconcile(all, enabled, {
      origin: new URL(resolveEffectiveHostBaseUrl(document.baseURI, window.origin)).origin,
      beginExtensionCapture,
      readModules: async (id, signal) => {
        if (!app || !hostMountEnabledRef.current) throw new Error('已关闭扩展挂载');
        const res = await callAppTool(app, 'story_app_managed_extension', { action: 'readModules', id }, { signal });
        const sc = res?.structuredContent as {
          ok?: boolean; info?: ManagedExtensionInfo; entryJsFile?: string;
          modules?: Record<string, string>; css?: string;
        } | undefined;
        if (res?.isError || !sc?.ok || !sc.modules) throw new Error(`读取 ${id} 模块包失败`);
        return { ...sc, modules: sc.modules };
      },
      publish: (statuses, loaded) => {
        setManagedExtStatuses(statuses);
        setLoadedManagedExtIds(loaded);
      },
      ready: async () => {
        await eventSource.emit(ST_EVENT_TYPES.APP_INITIALIZED);
        await eventSource.emit(ST_EVENT_TYPES.APP_READY);
      },
    }).catch(error => setStatusMsg(`扩展初始化失败：${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        if (!current) return;
        activation.current?.finish();
        activation.current = null;
      });
    return () => { current = false; };
  }, [hostMountEnabled, helperPending, settingsState, manifestSignature, runtime, eventSource, beginExtensionCapture, setStatusMsg]);

  async function importManagedExtensions(fileList: FileList) {
    const app = appRef.current;
    if (!app) {
      setStatusMsg('导入托管扩展失败: 酒馆侧栏尚未连接');
      return;
    }
    const files = Array.from(fileList);
    if (files.length === 0) return;
    try {
      const zipFile = files.find((f) => /\.zip$/i.test(f.name));
      if (zipFile) {
        const buf = await zipFile.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        const b64 = btoa(bin);
        const staged = await stageUploadText(b64, `扩展包 ${zipFile.name}`);
        if (!staged) return;
        const res = await callAppTool(app, 'story_app_managed_extension', {
          action: 'installZip',
          filename: zipFile.name,
          ...(staged.uploadId ? { uploadId: staged.uploadId } : { zipBase64: staged.jsonText }),
        });
        const sc = res?.structuredContent as {
          ok?: boolean;
          installed?: ManagedExtensionInfo;
          warning?: string;
          extensions?: ManagedExtensionInfo[];
        } | undefined;
        if (res?.isError || !sc?.ok) {
          const msg = (res?.content ?? []).map((c) => ('text' in c && typeof c.text === 'string' ? c.text : '')).filter(Boolean).join(' ');
          throw new Error(msg || '扩展包安装失败');
        }
        if (sc.extensions) {
          setData((prev) => (prev ? { ...prev, managedExtensions: sc.extensions } : prev));
        }
        setStatusMsg(
          sc.warning
            ? `已导入扩展「${sc.installed?.displayName ?? zipFile.name}」（默认关闭）· 提示：${sc.warning}`
            : `已导入托管扩展「${sc.installed?.displayName ?? zipFile.name}」（默认关闭，请手动启用）`,
        );
        return;
      }

      const fileEntries: Array<{ name: string; content: string; encoding: 'utf8' }> = [];
      for (const f of files) {
        fileEntries.push({
          name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
          content: await f.text(),
          encoding: 'utf8',
        });
      }
      const payloadJson = JSON.stringify(fileEntries);
      const staged = await stageUploadText(payloadJson, `扩展文件 (${files.length})`);
      if (!staged) return;
      const res = await callAppTool(app, 'story_app_managed_extension', {
        action: 'installFiles',
        filename: files[0]?.name || 'custom-extension',
        ...(staged.uploadId ? { uploadId: staged.uploadId } : { files: fileEntries }),
      });
      const sc = res?.structuredContent as {
        ok?: boolean;
        installed?: ManagedExtensionInfo;
        warning?: string;
        extensions?: ManagedExtensionInfo[];
      } | undefined;
      if (res?.isError || !sc?.ok) {
        const msg = (res?.content ?? []).map((c) => ('text' in c && typeof c.text === 'string' ? c.text : '')).filter(Boolean).join(' ');
        throw new Error(msg || '扩展文件安装失败');
      }
      if (sc.extensions) {
        setData((prev) => (prev ? { ...prev, managedExtensions: sc.extensions } : prev));
      }
      setStatusMsg(
        sc.warning
          ? `已导入扩展「${sc.installed?.displayName ?? files[0].name}」（默认关闭）· 提示：${sc.warning}`
          : `已导入托管扩展「${sc.installed?.displayName ?? files[0].name}」（默认关闭，请手动启用）`,
      );
    } catch (err) {
      setStatusMsg(`导入托管扩展失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function installManagedExtensionFromUrl(url: string, branch?: string, catalogCommit?: string): Promise<boolean> {
    const app = appRef.current;
    if (!app) {
      setStatusMsg('在线安装托管扩展失败: 酒馆侧栏尚未连接');
      return false;
    }
    const cleanUrl = url.trim();
    if (!cleanUrl || installingCatalogUrl) return false;
    if (catalogCommit) setInstallingCatalogUrl(cleanUrl);
    try {
      setStatusMsg(`正在下载托管扩展: ${cleanUrl} ...`);
      const res = await callAppTool(
        app,
        'story_app_managed_extension',
        {
          action: 'installUrl',
          url: cleanUrl,
          ...(catalogCommit ? { catalogCommit } : {}),
          ...(branch?.trim() ? { branch: branch.trim() } : {}),
        },
        { timeout: 120_000 },
      );
      const sc = res?.structuredContent as
        | {
            ok?: boolean;
            installed?: ManagedExtensionInfo;
            warning?: string;
            extensions?: ManagedExtensionInfo[];
          }
        | undefined;
      if (res?.isError || !sc?.ok) {
        const msg = (res?.content ?? [])
          .map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
          .filter(Boolean)
          .join(' ');
        throw new Error(msg || '在线下载扩展失败');
      }
      if (sc.extensions) {
        setData((prev) => (prev ? { ...prev, managedExtensions: sc.extensions } : prev));
      }
      if (sc.installed?.id) {
        const installedId = sc.installed.id;
        setManagedExtUpdateChecks((prev) => {
          if (!(installedId in prev)) return prev;
          const next = { ...prev };
          delete next[installedId];
          return next;
        });
      }
      setStatusMsg(
        sc.warning
          ? `已在线安装扩展「${sc.installed?.displayName ?? cleanUrl}」（默认关闭）· 提示：${sc.warning}`
          : `已在线安装托管扩展「${sc.installed?.displayName ?? cleanUrl}」（默认关闭，请手动启用）`,
      );
      return true;
    } catch (err) {
      setStatusMsg(`在线安装托管扩展失败: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      if (catalogCommit) setInstallingCatalogUrl(null);
    }
  }

  async function checkManagedExtensionUpdates(id?: string): Promise<void> {
    const app = appRef.current;
    if (!app) {
      setStatusMsg('检查扩展更新失败: 酒馆侧栏尚未连接');
      return;
    }
    try {
      setStatusMsg('正在检查托管扩展更新...');
      const res = await callAppTool(
        app,
        'story_app_managed_extension',
        {
          action: 'checkUpdate',
          ...(id ? { id } : {}),
        },
        { timeout: 120_000 },
      );
      const sc = res?.structuredContent as
        | {
            ok?: boolean;
            checks?: ManagedExtensionUpdateCheck[];
          }
        | undefined;
      if (res?.isError || !sc?.ok) {
        const msg = (res?.content ?? [])
          .map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
          .filter(Boolean)
          .join(' ');
        throw new Error(msg || '检查更新失败');
      }
      const list = sc.checks ?? [];
      setManagedExtUpdateChecks((prev) => {
        const next = { ...prev };
        for (const item of list) {
          next[item.id] = item;
        }
        return next;
      });
      const hasUpdateCount = list.filter((c) => c.hasUpdate).length;
      const errCount = list.filter((c) => Boolean(c.error)).length;
      if (hasUpdateCount > 0) {
        setStatusMsg(
          `检查完成：发现 ${hasUpdateCount} 个托管扩展可更新${errCount > 0 ? `（${errCount} 个检查异常）` : ''}`,
        );
      } else if (errCount > 0) {
        setStatusMsg(`检查完成：${errCount} 个扩展检查失败，其余未发现更新`);
      } else {
        setStatusMsg('检查完成：所有可检测的托管扩展均已是最新版本');
      }
    } catch (err) {
      setStatusMsg(`检查托管扩展更新失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function applyManagedExtensionUpdate(opts: { id?: string; all?: boolean }): Promise<void> {
    const app = appRef.current;
    if (!app) {
      setStatusMsg('更新托管扩展失败: 酒馆侧栏尚未连接');
      return;
    }
    try {
      setStatusMsg(opts.all ? '正在批量更新托管扩展...' : `正在更新托管扩展 ${opts.id ?? ''} ...`);
      const res = await callAppTool(
        app,
        'story_app_managed_extension',
        {
          action: 'update',
          ...(opts.all ? { all: true } : { id: opts.id }),
        },
        { timeout: 120_000 },
      );
      const sc = res?.structuredContent as
        | {
            ok?: boolean;
            updated?: ManagedExtensionInfo[];
            errors?: string[];
            extensions?: ManagedExtensionInfo[];
          }
        | undefined;
      if (res?.isError || !sc?.ok) {
        const msg = (res?.content ?? [])
          .map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
          .filter(Boolean)
          .join(' ');
        throw new Error(msg || '更新扩展失败');
      }
      if (sc.extensions) {
        setData((prev) => (prev ? { ...prev, managedExtensions: sc.extensions } : prev));
      }
      const updatedList = sc.updated ?? [];
      const anyCurrentlyLoaded = updatedList.some(item => loadedManagedExtIds.includes(item.id));
      setManagedExtUpdateChecks((prev) => {
        const next = { ...prev };
        for (const item of updatedList) {
          next[item.id] = {
            id: item.id,
            checkable: true,
            hasUpdate: false,
            currentVersion: item.version,
            remoteVersion: item.version,
            currentCommitSha: item.commitSha,
            remoteCommitSha: item.commitSha,
            repoUrl: item.repoUrl,
            branch: item.branch,
          };
        }
        return next;
      });
      const partialErrors = sc.errors ?? [];
      if (updatedList.length === 0) {
        setStatusMsg(
          partialErrors.length > 0
            ? `批量更新失败: ${partialErrors.join('；')}`
            : '未发现需要更新的托管扩展',
        );
      } else {
        const names = updatedList.map((u) => `${u.displayName} v${u.version}`).join('、');
        const partialSuffix =
          partialErrors.length > 0 ? `；部分失败：${partialErrors.join('；')}` : '';
        setStatusMsg(
          anyCurrentlyLoaded
            ? `已更新 ${names}（重开侧栏后加载新版脚本）${partialSuffix}`
            : `已更新托管扩展：${names}${partialSuffix}`,
        );
      }
    } catch (err) {
      setStatusMsg(`更新托管扩展失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function updateManagedExtension(id: string): Promise<void> {
    await applyManagedExtensionUpdate({ id });
  }

  async function updateAllManagedExtensions(): Promise<void> {
    await applyManagedExtensionUpdate({ all: true });
  }

  async function deleteManagedExtension(id: string) {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool(app, 'story_app_managed_extension', { action: 'delete', id });
      const sc = res?.structuredContent as { ok?: boolean; extensions?: ManagedExtensionInfo[] } | undefined;
      if (!res?.isError && sc?.extensions) {
        setData((prev) => (prev ? { ...prev, managedExtensions: sc.extensions } : prev));
        setManagedExtUpdateChecks((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setStatusMsg(`已移除托管扩展 ${id}（重开侧栏后完全卸载）`);
      }
    } catch (err) {
      setStatusMsg(`移除托管扩展失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    activation,
    loadedManagedExtIds, managedExtStatuses, managedExtErrors, managedExtUpdateChecks,
    importManagedExtensions, installManagedExtensionFromUrl, installingCatalogUrl, checkManagedExtensionUpdates,
    updateManagedExtension, updateAllManagedExtensions, deleteManagedExtension,
  };
}
