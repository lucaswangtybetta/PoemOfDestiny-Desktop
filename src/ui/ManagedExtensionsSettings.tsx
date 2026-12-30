import React, { useRef, useState } from 'react';
import type { ManagedExtensionInfo, ManagedExtensionUpdateCheck } from '../core/types';
import { GlobalHelperList } from './GlobalHelperManager';
import { ExtensionCatalog } from './ExtensionCatalog';
import type { ManagedExtensionStatus } from './compat/extension-lifecycle';

interface ManagedExtensionsSettingsProps {
  extensions: ManagedExtensionInfo[];
  hostMountEnabled: boolean;
  loadedIds: string[];
  errors: Record<string, string>;
  statuses?: Record<string, ManagedExtensionStatus>;
  updateChecks?: Record<string, ManagedExtensionUpdateCheck>;
  busy?: boolean;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  onImportFiles?: (files: FileList) => Promise<void>;
  helpers?: React.ComponentProps<typeof GlobalHelperList>['scripts'];
  onToggleHelper?: React.ComponentProps<typeof GlobalHelperList>['onToggle'];
  onImportHelper?: (file: File) => Promise<boolean>;
  onInstallUrl?: (url: string, branch?: string, catalogCommit?: string) => Promise<boolean | void>;
  installingCatalogUrl?: string | null;
  onCheckUpdates?: (id?: string) => Promise<void>;
  onUpdateExtension?: (id: string) => Promise<void>;
  onUpdateAll?: () => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

const statusLabels = {
  loading: '加载中', ready: '可用', missing: '缺少依赖', failed: '激活失败', reload: '需重开侧栏',
} satisfies Record<ManagedExtensionStatus['state'], string>;

function sanitizeSafeExternalHref(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function ManagedExtensionsSettings({
  extensions,
  hostMountEnabled,
  loadedIds,
  errors,
  statuses = {},
  updateChecks = {},
  busy = false,
  onToggle,
  onImportFiles,
  helpers, onToggleHelper, onImportHelper,
  onInstallUrl,
  installingCatalogUrl,
  onCheckUpdates,
  onUpdateExtension,
  onUpdateAll,
  onDelete,
}: ManagedExtensionsSettingsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [urlBarOpen, setUrlBarOpen] = useState(false);
  const [installUrlDraft, setInstallUrlDraft] = useState('');
  const [installBranchDraft, setInstallBranchDraft] = useState('');
  const [installingUrl, setInstallingUrl] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);

  const actionBusy =
    busy || importing || installingUrl || Boolean(installingCatalogUrl) || checkingUpdates || updatingAll || updatingId !== null || toggling;
  const updatableCount = extensions.filter((e) => updateChecks[e.id]?.hasUpdate).length;

  const submitInstallUrl = async () => {
    if (!onInstallUrl || actionBusy) return;
    const cleanUrl = installUrlDraft.trim();
    if (!cleanUrl) return;
    const cleanBranch = installBranchDraft.trim() || undefined;
    setInstallingUrl(true);
    try {
      const ok = await onInstallUrl(cleanUrl, cleanBranch);
      if (ok !== false) {
        setInstallUrlDraft('');
        setInstallBranchDraft('');
      }
    } finally {
      setInstallingUrl(false);
    }
  };

  const manager = (
    <div className="card-box" style={{ minWidth: 0, maxWidth: '100%' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong>管理已安装的扩展</strong>
        <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="muted">
            {extensions.filter((e) => e.enabled).length}/{extensions.length}
          </span>
          {onInstallUrl && (
            <button
              type="button"
              className={`btn btn-xs${urlBarOpen ? ' btn-primary' : ''}`}
              disabled={actionBusy}
              onClick={() => setUrlBarOpen((prev) => !prev)}
            >
              🌐 按地址安装
            </button>
          )}
          {onImportFiles && (
            <>
              <button
                type="button"
                className="btn btn-xs"
                disabled={actionBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {importing ? '导入中...' : '+ 本地导入 (.zip / .js)'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,.js,.mjs,.css,.json,.html"
                multiple
                hidden
                disabled={actionBusy}
                onChange={async (e) => {
                  const files = e.currentTarget.files;
                  if (!files || files.length === 0) return;
                  setImporting(true);
                  try {
                    await onImportFiles(files);
                  } finally {
                    e.currentTarget.value = '';
                    setImporting(false);
                  }
                }}
              />
            </>
          )}
          {onCheckUpdates && extensions.length > 0 && (
            <button
              type="button"
              className="btn btn-xs"
              disabled={actionBusy}
              onClick={async () => {
                setCheckingUpdates(true);
                try {
                  await onCheckUpdates();
                } finally {
                  setCheckingUpdates(false);
                }
              }}
            >
              {checkingUpdates ? '检查中...' : '🔄 检查更新'}
            </button>
          )}
          {onUpdateAll && updatableCount > 0 && (
            <button
              type="button"
              className="btn btn-xs btn-primary"
              disabled={actionBusy}
              onClick={async () => {
                setUpdatingAll(true);
                try {
                  await onUpdateAll();
                } finally {
                  setUpdatingAll(false);
                }
              }}
            >
              {updatingAll ? '更新中...' : `⬆️ 全部更新 (${updatableCount})`}
            </button>
          )}
        </div>
      </div>
      {urlBarOpen && onInstallUrl && (
        <div
          className="row"
          style={{
            marginTop: 8,
            gap: 6,
            alignItems: 'center',
            flexWrap: 'wrap',
            padding: '8px 10px',
            borderRadius: 6,
            background: 'var(--bg-subtle, rgba(128, 128, 128, 0.08))',
          }}
        >
          <input
            className="input"
            type="url"
            style={{ flex: '1 1 220px', minWidth: 180 }}
            placeholder="https://github.com/作者/扩展名 或 .zip / .js 直链"
            value={installUrlDraft}
            disabled={actionBusy}
            onChange={(e) => setInstallUrlDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submitInstallUrl();
              }
            }}
          />
          <input
            className="input"
            type="text"
            style={{ width: 120, flex: '0 0 auto' }}
            placeholder="分支/Tag (可选)"
            value={installBranchDraft}
            disabled={actionBusy}
            onChange={(e) => setInstallBranchDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submitInstallUrl();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-xs btn-primary"
            disabled={actionBusy || !installUrlDraft.trim()}
            onClick={() => void submitInstallUrl()}
          >
            {installingUrl ? '下载中...' : '下载安装'}
          </button>
        </div>
      )}

      <div className="muted" style={{ marginTop: 6 }}>
        新导入扩展默认未启用，可按需勾选；如需停用全部扩展与宿主挂载，可关闭上方总开关。
      </div>
      {!hostMountEnabled && extensions.length > 0 && (
        <div className="muted" style={{ marginTop: 6, color: 'var(--ink-warn, #d69e2e)' }}>
          当前总开关处于关闭状态，已勾选的扩展暂不会加载运行。
        </div>
      )}
      {extensions.length === 0 ? (
        <div className="muted" style={{ marginTop: 6 }}>
          暂无已安装的扩展。可从目录安装，也可以粘贴仓库地址或本地导入。
        </div>
      ) : (
        <div className="st-prompt-list" style={{ marginTop: 8, minWidth: 0, maxWidth: '100%' }}>
          {extensions.map((ext) => {
            const status = statuses[ext.id];
            const state = status?.state === 'reload' ? 'reload'
              : !ext.enabled || !hostMountEnabled ? undefined
              : status?.state ?? (errors[ext.id] ? 'failed' : loadedIds.includes(ext.id) ? 'ready' : 'loading');
            const detail = state && (status?.message || (state === 'failed' ? errors[ext.id] : undefined));
            const check = updateChecks[ext.id];
            const kb = Math.max(1, Math.round(ext.sizeBytes / 1024));
            const confirming = confirmDeleteId === ext.id;
            const canSingleUpdate = Boolean(onUpdateExtension && (ext.repoUrl || ext.downloadUrl));
            const externalHref = sanitizeSafeExternalHref(ext.homePage || ext.repoUrl);
            const shortSha = ext.commitSha ? ext.commitSha.slice(0, 7) : null;
            const cleanLocalVer = ext.version.replace(/^[vV]/, '') || ext.version;
            const cleanRemoteVer = check?.remoteVersion
              ? check.remoteVersion.replace(/^[vV]/, '') || check.remoteVersion
              : null;

            return (
              <div
                key={ext.id}
                className={`st-prompt-row managed-extension-row${ext.enabled ? '' : ' disabled'}`}
                style={{ minWidth: 0, maxWidth: '100%' }}
              >
                <div
                  className="st-prompt-left"
                  style={{
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: 2,
                    minWidth: 0,
                    maxWidth: '100%',
                    flex: '1 1 0%',
                  }}
                >
                  <span
                    className="st-prompt-name"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 6,
                      maxWidth: '100%',
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                  >
                    <span>{ext.displayName}</span>
                    <span className="muted">
                      v{cleanLocalVer} ({kb} KB{typeof ext.moduleCount === 'number' && ext.moduleCount > 0 ? ` · ${ext.moduleCount} 模块` : ''})
                    </span>
                    {shortSha && (
                      <code
                        className="muted"
                        style={{ fontSize: 11 }}
                        title={`Commit: ${ext.commitSha}${ext.branch ? ` (${ext.branch})` : ''}`}
                      >
                        @{shortSha}
                      </code>
                    )}
                    <span className="managed-extension-status" role="status" data-state={state}>
                      {state ? statusLabels[state] : ext.enabled ? '总开关已关闭' : '未启用'}
                    </span>
                    {externalHref && (
                      <a
                        href={externalHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: 11 }}
                        title={externalHref}
                      >
                        主页 ↗
                      </a>
                    )}
                    {check?.error ? (
                      <span
                        style={{ fontSize: 11, color: 'var(--ink-warn, #d69e2e)' }}
                        title={check.error}
                      >
                        检查失败
                      </span>
                    ) : check?.hasUpdate ? (
                      <span
                        style={{ fontSize: 11, color: 'var(--accent, #3182ce)', fontWeight: 600 }}
                      >
                        {cleanRemoteVer && cleanRemoteVer !== cleanLocalVer
                          ? `有更新 → v${cleanRemoteVer}`
                          : `有新提交${check.remoteCommitSha ? ` (@${check.remoteCommitSha.slice(0, 7)})` : ''}`}
                      </span>
                    ) : check?.checkable ? (
                      <span className="muted" style={{ fontSize: 11 }}>
                        已是最新
                      </span>
                    ) : null}
                  </span>
                  {ext.description && (
                    <span
                      className="muted"
                      style={{
                        fontSize: 11,
                        maxWidth: '100%',
                        whiteSpace: 'normal',
                        overflowWrap: 'anywhere',
                        wordBreak: 'break-word',
                      }}
                    >
                      {ext.description}
                    </span>
                  )}
                  {detail && (
                    <span
                      style={{
                        fontSize: 11,
                        color: state === 'failed' ? 'var(--ink-danger, #e53e3e)' : 'var(--ink-text)',
                        overflowWrap: 'anywhere',
                        wordBreak: 'break-word',
                        maxWidth: '100%',
                        whiteSpace: 'normal',
                      }}
                    >
                      {detail}
                    </span>
                  )}
                </div>
                <div className="st-prompt-right" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {canSingleUpdate && (
                    <button
                      type="button"
                      className={`btn btn-xs${check?.hasUpdate ? ' btn-primary' : ''}`}
                      disabled={actionBusy}
                      title={`从 ${ext.repoUrl || ext.downloadUrl} 更新 ${ext.displayName}`}
                      onClick={async () => {
                        if (!onUpdateExtension) return;
                        setUpdatingId(ext.id);
                        try {
                          await onUpdateExtension(ext.id);
                        } finally {
                          setUpdatingId(null);
                        }
                      }}
                    >
                      {updatingId === ext.id ? '更新中...' : '更新'}
                    </button>
                  )}
                  <label className="st-switch" title={`启用 ${ext.displayName}`}>
                    <input
                      type="checkbox"
                      aria-label={`启用 ${ext.displayName}`}
                      disabled={actionBusy}
                      checked={ext.enabled}
                      onChange={async (e) => {
                        setToggling(true);
                        try {
                          await onToggle(ext.id, e.currentTarget.checked);
                        } finally {
                          setToggling(false);
                        }
                      }}
                    />
                    <span className="st-slider" />
                  </label>
                  {onDelete && (
                    confirming ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-xs btn-danger"
                          disabled={actionBusy}
                          onClick={async () => {
                            setConfirmDeleteId(null);
                            await onDelete(ext.id);
                          }}
                        >
                          确认移除
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={actionBusy}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-xs btn-danger"
                        disabled={actionBusy}
                        title={`移除托管扩展 ${ext.displayName}`}
                        onClick={() => setConfirmDeleteId(ext.id)}
                      >
                        移除
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <>
      {onInstallUrl && (
        <ExtensionCatalog extensions={extensions} busy={actionBusy} installingUrl={installingCatalogUrl}
          onImportHelper={onImportHelper}
          onInstall={entry => onInstallUrl(entry.repoUrl, undefined, entry.testedCommit)} />
      )}
      {helpers && helpers.length > 0 && onToggleHelper && (
        <div className="card-box" style={{ minWidth: 0 }}>
          <strong>全局助手脚本</strong>
          <div className="muted">与「预设」共用开关，启用后可读取和修改所有角色的对话。请只启用可信脚本。</div>
          <GlobalHelperList scripts={helpers} busy={actionBusy} onToggle={onToggleHelper} />
        </div>
      )}
      {manager}
    </>
  );
}
