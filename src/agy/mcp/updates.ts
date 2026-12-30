import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { UpdateChannel } from '../../core/update-check.js';
import { getInProcessActivityItems } from '../update-activity.js';
import {
  SELF_LOCK_GRACE_MS,
  isAbandonedSelfLock,
  isUnreadableLockFresh,
  isUpdateLockLongRunning,
  isUpdateWorkerRunning,
} from '../update-lock.js';
import {
  clearReadyState,
  getMaintenancePaths,
  probeActivity,
  recoverInterruptedInstall,
  resolvePluginRoot,
  startUpdate,
  type ActivityItem,
  type UpdateLockRecord,
  type UpdateStatusPayload,
  updateStatus,
} from '../update-runtime.js';
import { readCachedUpdateAsset, type UpdateCheckStore, writePrivateJsonAtomic } from '../update-store.js';
import type { ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

export function readUpdateLockState(dataDir: string): { lock: UpdateLockRecord | null; unreadableFresh: boolean } {
  const lockPath = path.join(dataDir, 'update.lock');
  const sleepBuf = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Record<string, unknown>;
      const pid = Number(raw?.pid);
      const startedAt = Number(raw?.startedAt);
      const nonce = typeof raw?.nonce === 'string' ? raw.nonce : '';
      const phase = raw?.phase === 'launching' || raw?.phase === 'running' ? raw.phase : undefined;
      const jobId = typeof raw?.jobId === 'string' && raw.jobId ? raw.jobId : undefined;
      const stage = typeof raw?.stage === 'string' && raw.stage ? raw.stage : undefined;
      const heartbeatAt =
        typeof raw?.heartbeatAt === 'number' && Number.isFinite(raw.heartbeatAt) ? raw.heartbeatAt : undefined;
      if (!Number.isInteger(pid) || pid <= 0 || !nonce || !Number.isFinite(startedAt)) {
        const st = fs.lstatSync(lockPath, { throwIfNoEntry: false });
        return { lock: null, unreadableFresh: isUnreadableLockFresh(st?.mtimeMs) };
      }
      return {
        lock: {
          pid,
          nonce,
          startedAt,
          ...(phase ? { phase } : {}),
          ...(jobId ? { jobId } : {}),
          ...(stage ? { stage } : {}),
          ...(heartbeatAt !== undefined ? { heartbeatAt } : {}),
        },
        unreadableFresh: false,
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return { lock: null, unreadableFresh: false };
      if (attempt < 3 && code && ['EPERM', 'EACCES', 'EBUSY'].includes(code)) {
        if (sleepBuf) Atomics.wait(sleepBuf, 0, 0, 30);
        continue;
      }
      try {
        const st = fs.lstatSync(lockPath, { throwIfNoEntry: false });
        return { lock: null, unreadableFresh: isUnreadableLockFresh(st?.mtimeMs) };
      } catch {
        return { lock: null, unreadableFresh: false };
      }
    }
  }
  return { lock: null, unreadableFresh: false };
}

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage'> & {
  serverDir: string;
  runtimeVersion: string;
  updateStore: UpdateCheckStore;
  currentUpdateChannel(): UpdateChannel;
};

// 安装器和启动恢复共用同一套锁判定。serverDir 来自入口，发行包分块后不能由本文件路径推导。
export function registerUpdateActions(deps: Dependencies) {
  const { registerAppAction, storage, serverDir, runtimeVersion, updateStore, currentUpdateChannel } = deps;

  function readUpdateLock(dataDir: string): UpdateLockRecord | null {
    return readUpdateLockState(dataDir).lock;
  }

  function isReadyCacheUsable(dataDir: string, version: string): boolean {
    if (!version) return false;
    try {
      const statePath = path.join(dataDir, 'update-state.json');
      if (!fs.existsSync(statePath)) return false;
      const raw = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, unknown>;
      if (raw?.status !== 'ready' || raw?.version !== version) return false;
      const cacheFile = path.join(dataDir, 'update-cache', `tavern-in-agy-v${version}.bundle.gz`);
      const st = fs.lstatSync(cacheFile, { throwIfNoEntry: false });
      return Boolean(st && st.isFile() && st.size > 0);
    } catch {
      return false;
    }
  }

  const UPDATE_IN_FLIGHT_STATUSES = new Set(['preparing', 'downloading', 'verifying', 'installing']);

  /**
   * The worker we launched never took the lock over (unreadable plan, import failure, unsupported
   * Node): fail the attempt and drop our own lock instead of leaving it pending for the whole
   * server lifetime.
   */
  function settleAbandonedUpdateAttempt(lock: UpdateLockRecord): void {
    const statePath = path.join(storage.rootDir, 'update-state.json');
    try {
      const raw = fs.existsSync(statePath)
        ? (JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, unknown>)
        : null;
      if (raw && typeof raw.status === 'string' && UPDATE_IN_FLIGHT_STATUSES.has(raw.status)) {
        writePrivateJsonAtomic(statePath, {
          status: 'failed',
          ...(typeof raw.version === 'string' ? { version: raw.version } : {}),
          ...(typeof raw.attemptId === 'string' ? { attemptId: raw.attemptId } : {}),
          error: '更新进程未能启动（锁未被接管）',
          at: Date.now(),
        });
      }
    } catch {
      // ignore state settle failure
    }
    try {
      const current = readUpdateLock(storage.rootDir);
      if (current?.nonce === lock.nonce) {
        fs.unlinkSync(path.join(storage.rootDir, 'update.lock'));
        if (
          lock.jobId &&
          lock.jobId.length < 120 &&
          !/[\\/:*?"<>|\x00-\x1f]/.test(lock.jobId) &&
          !/^\.+$/.test(lock.jobId)
        ) {
          const jobsRoot = path.resolve(storage.rootDir, 'jobs');
          const jobDir = path.resolve(jobsRoot, lock.jobId);
          const rel = path.relative(jobsRoot, jobDir);
          if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes(path.sep) &&
            fs.lstatSync(jobsRoot, { throwIfNoEntry: false })?.isDirectory() && fs.existsSync(jobDir)) {
            fs.rmSync(jobDir, { recursive: true, force: true });
          }
        }
      }
    } catch {
      // ignore lock cleanup failure
    }
  }

  async function collectUpdateActivity(): Promise<{ busy: boolean; items: ActivityItem[] }> {
    const items: ActivityItem[] = [];
    const push = (item: ActivityItem) => {
      if (!items.some((existing) => existing.id === item.id)) items.push(item);
    };
    try {
      const disk = await probeActivity(storage.rootDir, Date.now());
      for (const item of disk.items) push(item);
    } catch {
      // fail-open: disk probe failures never block the update flow
    }
    try {
      for (const item of getInProcessActivityItems()) push(item);
    } catch {
      // ignore in-process counter failures
    }
    return { busy: items.some((item) => item.level === 'block'), items };
  }

  registerAppAction(
    'story_app_check_update',
    {
      title: 'Check for Plugin Updates',
      description: 'Check GitHub Releases for a newer TavernInAGY build (cached unless force).',
      inputSchema: { force: z.boolean().optional() },
      _meta: APP_ONLY_META,
    },
    async ({ force }, { signal }) => {
      const snapshot = await updateStore.autoCheck({
        currentVersion: runtimeVersion,
        channel: currentUpdateChannel(),
        force: force === true,
        autoEnabled: storage.getConfig().autoCheckUpdates !== false,
        signal,
      });
      return {
        content: [{ type: 'text', text: snapshot.status }],
        structuredContent: snapshot as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppAction(
    'story_app_dismiss_update',
    {
      title: 'Dismiss Update Notice',
      description: 'Hide the update banner for one version until a newer release appears.',
      inputSchema: { version: z.string().max(64) },
      _meta: APP_ONLY_META,
    },
    ({ version }) => ({
      content: [],
      structuredContent: updateStore.dismiss(version, runtimeVersion, currentUpdateChannel()) as unknown as Record<
        string,
        unknown
      >,
    }),
  );

  registerAppAction(
    'story_app_check_activity',
    {
      title: 'Check In-Flight Update Blockers',
      description: 'List background jobs and pending story work that would block installing a downloaded update.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      try {
        const activity = await collectUpdateActivity();
        return {
          content: [{ type: 'text', text: activity.busy ? 'busy' : 'idle' }],
          structuredContent: { busy: activity.busy, items: activity.items },
        };
      } catch {
        return { content: [{ type: 'text', text: 'idle' }], structuredContent: { busy: false, items: [] } };
      }
    },
  );

  registerAppAction(
    'story_app_install_update',
    {
      title: 'Download or Install Plugin Update',
      description: 'Start the background update worker for a confirmed release (downloads only while tasks are in flight).',
      inputSchema: {
        version: z.string().max(64),
        intent: z.enum(['update', 'install']).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ version, intent }) => {
      const actionIntent: 'update' | 'install' = intent === 'install' ? 'install' : 'update';
      let activity: { busy: boolean; items: ActivityItem[] } = { busy: false, items: [] };
      try {
        activity = await collectUpdateActivity();
      } catch {
        // fail-open: an unreadable disk probe must not block the update button
      }
      if (activity.busy && actionIntent === 'install') {
        return {
          content: [{ type: 'text', text: 'busy' }],
          structuredContent: { status: 'busy', version, items: activity.items },
        };
      }
      const mode: 'download' | 'install' = activity.busy ? 'download' : 'install';
      const requestedVersion = typeof version === 'string' ? version.trim() : '';
      const activeChannel = currentUpdateChannel();
      let snapshot = updateStore.snapshot(runtimeVersion, activeChannel);
      const reuseOfflineReady =
        actionIntent === 'install' &&
        requestedVersion.length > 0 &&
        snapshot.status === 'available' &&
        snapshot.version === requestedVersion &&
        snapshot.canInstall &&
        isReadyCacheUsable(storage.rootDir, requestedVersion) &&
        Boolean(readCachedUpdateAsset(storage.rootDir, snapshot.channel, requestedVersion));
      if (!reuseOfflineReady) {
        try {
          snapshot = await updateStore.autoCheck({
            currentVersion: runtimeVersion,
            channel: activeChannel,
            force: true,
            autoEnabled: storage.getConfig().autoCheckUpdates !== false,
          });
        } catch {
          // fall back to the cached snapshot; the version check below rejects stale data
        }
      }
      if (snapshot.status !== 'available' || snapshot.version !== requestedVersion || !snapshot.canInstall) {
        await clearReadyState(storage.rootDir);
        return {
          content: [{ type: 'text', text: 'version-changed' }],
          structuredContent: { status: 'version-changed', updateInfo: snapshot },
        };
      }
      const asset = readCachedUpdateAsset(storage.rootDir, snapshot.channel, snapshot.version);
      if (!asset) {
        await clearReadyState(storage.rootDir);
        return {
          content: [{ type: 'text', text: 'version-changed' }],
          structuredContent: { status: 'version-changed', updateInfo: snapshot },
        };
      }
      const attemptId = randomUUID();
      const warnItems = activity.items.filter((item) => item.level === 'warn');
      try {
        const paths = await getMaintenancePaths();
        const started = await startUpdate({
          dataDir: storage.rootDir,
          home: paths.home,
          version: snapshot.version,
          asset: {
            name: asset.name,
            url: asset.url,
            ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
            ...(asset.checksumUrl ? { checksumUrl: asset.checksumUrl } : {}),
          },
          mode,
          attemptId,
          pluginRoot: resolvePluginRoot(serverDir),
          confirmedVersion: requestedVersion,
          selfLockGraceMs: SELF_LOCK_GRACE_MS,
          recoverBeforeStage: true,
          execPath: process.execPath,
        });
        if (started.status === 'version-changed') {
          await clearReadyState(storage.rootDir);
          return {
            content: [{ type: 'text', text: 'version-changed' }],
            structuredContent: { status: 'version-changed', updateInfo: snapshot },
          };
        }
        return {
          content: [{ type: 'text', text: 'preparing' }],
          structuredContent: {
            status: 'preparing',
            version: started.version || snapshot.version,
            attemptId: started.attemptId || attemptId,
            ...(warnItems.length > 0 ? { items: warnItems } : {}),
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes('更新正在进行')) {
          const busyItems = [...activity.items];
          const currentLock = readUpdateLock(storage.rootDir);
          if (isUpdateLockLongRunning(currentLock)) {
            const stageInfo = currentLock?.stage ? `（当前阶段：${currentLock.stage}）` : '';
            busyItems.push({
              id: 'process:update-worker-long',
              level: 'warn',
              label: `已有更新进程运行超过 15 分钟${stageInfo}；若确认它已卡死，可结束 update-worker 进程后重试`,
              source: 'process',
            });
          }
          return {
            content: [{ type: 'text', text: 'busy' }],
            structuredContent: { status: 'busy', version: snapshot.version, items: busyItems },
          };
        }
        const safeMessage = message.slice(0, 240);
        const lockState = readUpdateLockState(storage.rootDir);
        if (!lockState.unreadableFresh && !isUpdateWorkerRunning(lockState.lock)) {
          try {
            writePrivateJsonAtomic(path.join(storage.rootDir, 'update-state.json'), {
              status: 'failed',
              version: snapshot.version,
              attemptId,
              error: safeMessage,
              at: Date.now(),
            });
          } catch {
            // ignore state write failure
          }
        }
        return {
          isError: true,
          content: [{ type: 'text', text: `更新启动失败：${safeMessage}` }],
          structuredContent: { status: 'failed', version: snapshot.version, attemptId, error: safeMessage },
        };
      }
    },
  );

  registerAppAction(
    'story_app_update_status',
    {
      title: 'Get Plugin Update Status',
      description: 'Return background update worker progress and recover an interrupted install when no worker is running.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      try {
        const { lock, unreadableFresh } = readUpdateLockState(storage.rootDir);
        if (lock && isAbandonedSelfLock(lock)) {
          settleAbandonedUpdateAttempt(lock);
        } else if (!unreadableFresh && !isUpdateWorkerRunning(lock)) {
          await recoverInterruptedInstall();
        }
      } catch {
        // fail-open: recovery is best-effort
      }
      let manifestVersion: string | undefined;
      let installedAtMs: number | undefined;
      try {
        const pluginRoot = resolvePluginRoot(serverDir);
        const manifestPath = path.join(pluginRoot, 'plugin.json');
        if (fs.existsSync(manifestPath)) {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '')) as Record<
            string,
            unknown
          >;
          if (typeof manifest?.version === 'string' && manifest.version) manifestVersion = manifest.version;
        }
        const receiptPath = path.join(pluginRoot, '.tavern-install.json');
        if (fs.existsSync(receiptPath)) {
          const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8').replace(/^\uFEFF/, '')) as Record<
            string,
            unknown
          >;
          const parsed = typeof receipt?.installedAt === 'string' ? Date.parse(receipt.installedAt) : NaN;
          if (Number.isFinite(parsed)) installedAtMs = parsed;
        }
      } catch {
        // best-effort disk metadata read
      }
      let result: UpdateStatusPayload;
      try {
        result = await updateStatus(storage.rootDir, {
          currentVersion: runtimeVersion,
          ...(manifestVersion ? { manifestVersion } : {}),
          ...(installedAtMs !== undefined ? { installedAtMs } : {}),
          now: Date.now(),
        });
      } catch {
        result = { status: 'idle' };
      }
      return {
        content: [{ type: 'text', text: result.status }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );
}
