import React, { useId, useRef, useState } from 'react';
import type { ManagedExtensionInfo } from '../core/types';
import {
  EXTENSION_CATALOG, HELPER_CATALOG, findInstalledExtension,
  type ExtensionCatalogEntry, type HelperCatalogEntry,
} from './extension-catalog';
import './extension-catalog.css';

interface ExtensionCatalogProps {
  extensions: readonly ManagedExtensionInfo[];
  busy?: boolean;
  installingUrl?: string | null;
  onInstall?: (entry: ExtensionCatalogEntry) => Promise<boolean | void>;
  onImportHelper?: (file: File) => Promise<boolean>;
}

function CatalogSource({ entry }: { entry: ExtensionCatalogEntry | HelperCatalogEntry }) {
  const version = `实测 v${entry.testedVersion.replace(/^v/i, '')}`;
  return (
    <>
      <div className="extension-catalog-source">
        <span>{'testedCommit' in entry ? '作者' : '仓库维护者'} {entry.author}</span>
        <a href={entry.repoUrl} target="_blank" rel="noopener noreferrer"
          aria-label={`${entry.name} GitHub 仓库`}>GitHub ↗</a>
        {'testedCommit' in entry ? (
          <a href={`${entry.repoUrl}/tree/${entry.testedCommit}`} target="_blank" rel="noopener noreferrer"
            title={`实测提交 ${entry.testedCommit}`}>{version}</a>
        ) : <span>{version}</span>}
      </div>
      <p>{entry.description}</p>
    </>
  );
}

function HelperEntry({ entry, busy, onImportHelper }: Pick<ExtensionCatalogProps, 'busy' | 'onImportHelper'> & {
  entry: HelperCatalogEntry;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [state, setState] = useState<'idle' | 'importing' | 'failed' | 'done'>('idle');
  const locked = busy || state === 'importing' || !onImportHelper;

  async function confirmImport() {
    if (locked || !pending || !onImportHelper) return;
    setPending(null);
    setState('importing');
    try {
      setState(await onImportHelper(pending) ? 'done' : 'failed');
    } catch {
      setState('failed');
    }
  }

  return (
    <li>
      <div className="extension-catalog-heading">
        <strong>{entry.name}</strong>
        <button type="button" className="btn" aria-label={`导入 ${entry.name} JSON`}
          disabled={locked || Boolean(pending)} onClick={() => input.current?.click()}>
          {state === 'importing' ? '导入中…' : '导入 JSON'}
        </button>
        <input ref={input} type="file" accept=".json,application/json" hidden disabled={locked}
          onChange={event => {
            setState('idle');
            setPending(event.currentTarget.files?.[0] ?? null);
            event.currentTarget.value = '';
          }} />
      </div>
      <CatalogSource entry={entry} />
      <p>请从<a href={entry.communityUrl} target="_blank" rel="noopener noreferrer">作者社区帖 ↗</a>获取 JSON，导入后可在下方「全局助手脚本」中启用。</p>
      {pending && (
        <div className="extension-catalog-confirm">
          <p>导入「{pending.name}」？相同 ID 的脚本会被更新，没有 ID 时按名称匹配。</p>
          <button type="button" className="btn" onClick={() => setPending(null)}>取消</button>
          <button type="button" className="btn btn-primary" disabled={locked} onClick={() => void confirmImport()}>
            确认导入
          </button>
        </div>
      )}
      {state === 'failed' && <p role="alert">导入失败，请检查文件和页面底部的提示。</p>}
      {state === 'done' && <p role="status">已导入，默认关闭。请在下方「全局助手脚本」中启用。</p>}
    </li>
  );
}

export function ExtensionCatalog({ extensions, busy, installingUrl, onInstall, onImportHelper }: ExtensionCatalogProps) {
  const listId = useId();
  const [open, setOpen] = useState(() => extensions.length === 0);
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null);
  const rows = EXTENSION_CATALOG.map(entry => ({ entry, installed: findInstalledExtension(entry, extensions) }));
  const locked = busy || Boolean(installingUrl);

  async function install(entry: ExtensionCatalogEntry) {
    if (locked || !onInstall) return;
    setFailure(null);
    try {
      if (await onInstall(entry) === false) {
        setFailure({ url: entry.repoUrl, message: '安装失败，请查看页面底部的提示后重试。' });
      }
    } catch (error) {
      setFailure({ url: entry.repoUrl, message: `安装失败，${error instanceof Error ? error.message : String(error)}` });
    }
  }

  return (
    <section className="card-box extension-catalog">
      <button type="button" className="extension-catalog-toggle" aria-label="兼容插件目录"
        aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        <strong>兼容插件目录</strong>
        <span>已安装扩展 {rows.filter(row => row.installed).length}/{rows.length}</span>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <div id={listId} hidden={!open}>
        <p className="extension-catalog-note">
          实验性兼容，仅验证了下列版本的部分功能。一键安装会下载实测版本，默认关闭。请只启用信任的插件。
        </p>
        <ul className="extension-catalog-list">
          {rows.map(({ entry, installed }) => {
            const installing = installingUrl === entry.repoUrl;
            const label = installing ? '正在安装' : installed ? '已安装' : '安装';
            return (
              <li key={entry.repoUrl}>
                <div className="extension-catalog-heading">
                  <strong>{entry.name}</strong>
                  <button type="button" className={`btn${installed ? ' is-installed' : ' btn-primary'}`}
                    aria-label={`${label} ${entry.name}`} aria-busy={installing}
                    disabled={locked || !onInstall || Boolean(installed)}
                    title={installed ? `已安装 v${installed.version.replace(/^v/i, '')}` : `从 GitHub 安装 ${entry.name}`}
                    onClick={() => void install(entry)}>
                    {installing ? '安装中…' : installed ? '已安装' : '一键安装'}
                  </button>
                </div>
                <CatalogSource entry={entry} />
                {!installed && failure?.url === entry.repoUrl && <p role="alert">{failure.message}</p>}
              </li>
            );
          })}
          {HELPER_CATALOG.map(entry => (
            <HelperEntry key={entry.repoUrl} entry={entry} busy={locked} onImportHelper={onImportHelper} />
          ))}
        </ul>
      </div>
    </section>
  );
}
