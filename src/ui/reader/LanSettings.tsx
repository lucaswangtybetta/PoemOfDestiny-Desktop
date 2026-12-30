// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReaderLanCommand, ReaderLanStatus } from '../../core/reader-lan';
import { callAppTool, type AppRpcClient } from '../app-rpc';
import { PhonePair } from './PhonePair';
import { ReaderIcon } from '../ReaderMenu';
import { readerEnglishName } from './reader-brand';
import sigil from './welcome/sigil.svg';
import './destiny/lan.css';

function PhoneEmblem() {
  return (
    <svg className="lan-emblem" viewBox="0 0 216 216" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <g opacity=".38">
        <circle cx="108" cy="108" r="92" strokeDasharray="1 6.22" />
        <circle cx="108" cy="108" r="84" />
        <path d="M108 10 206 108 108 206 10 108Z" />
        <path d="M108 30 186 108 108 186 30 108Z" />
      </g>
      <path d="M108 9l3 11 8 4-8 3-3 12-3-12-8-3 8-4Z M108 182l4 10-4 10-4-10Z
        M12 108l12-4 12 4-12 4Z M180 108l12-4 12 4-12 4Z" fill="currentColor" />
      <g strokeWidth="2.2">
        <rect x="77" y="53" width="62" height="110" rx="10" />
        <path d="M99 61h18m-15 92h12" />
      </g>
      <g className="lan-waves" strokeWidth="3">
        <path d="M86 103a34 34 0 0 1 44 0m-37 8a23 23 0 0 1 30 0m-23 8a12 12 0 0 1 16 0" />
        <path d="M108 124l3 4-3 4-3-4Z" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

export function LanSettings({ app }: { app: AppRpcClient }) {
  const [status, setStatus] = useState<ReaderLanStatus>();
  const [pending, setPending] = useState<ReaderLanCommand | null>('status');
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const refresh = useCallback(async (command: ReaderLanCommand, silent = false) => {
    const id = ++sequence.current;
    if (!silent) setPending(command);
    try {
      const reply = await callAppTool(app, 'story_app_reader_lan', { command });
      const next = reply.structuredContent?.lan as ReaderLanStatus | undefined;
      if (!next || reply.isError) throw Error();
      if (id !== sequence.current) return;
      setStatus(next);
      setError(next.error || '');
    } catch {
      if (id !== sequence.current) return;
      setStatus(undefined);
      setError('无法读取连接状态，请刷新页面后重试。');
    } finally {
      if (id === sequence.current) setPending(null);
    }
  }, [app]);

  useEffect(() => {
    void refresh('status');
    return () => { sequence.current++; };
  }, [refresh]);
  useEffect(() => {
    if (pending) return;
    const poll = () => {
      if (document.visibilityState === 'visible') void refresh('status', true);
    };
    const timer = window.setInterval(poll, 3500);
    document.addEventListener('visibilitychange', poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [refresh, pending]);

  const running = status?.running;
  const connected = status?.connectedClients || 0;
  const qr = useMemo(() => status?.qrSvg && 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(status.qrSvg), [status?.qrSvg]);
  const label = !status ? (pending ? '正在读取' : '连接中断') : !running ? '未开启' :
    connected ? (connected === 1 ? '已连接' : `已连接 · ${connected}`) : '等待扫码';
  return (
    <section className="lan-panel" aria-labelledby="lan-title">
      <div className="lan-visual">
        {qr && running
          ? <img src={qr} alt="手机登录二维码" width="205" height="205" draggable={false} />
          : <PhoneEmblem />}
      </div>
      <div className="lan-info">
        <div className="lan-status" data-on={Boolean(running)} role="status">{label}</div>
        <h2 id="lan-title">手机快连</h2>
        <p>{running ? '连接同一 Wi-Fi，扫码进入游戏。也可以在浏览器里打开下方地址，输入配对码。'
          : '让手机和电脑连入同一局域网。开启后，用手机扫码就能继续电脑上的存档。'}</p>
        {running && status && <div className="lan-manual">
          <span>手机访问地址</span>
          <code className="lan-address">{status.address}</code>
          <div className="lan-code-row">
            <div>
              <span>一次性配对码</span>
              {status.passcode && <output aria-label="一次性配对码">
                {status.passcode.digits.slice(0, 4)} {status.passcode.digits.slice(4)}
              </output>}
            </div>
            <button type="button" className="btn" disabled={!!pending} onClick={() => refresh('code')}>
              {status.passcode ? '换一个码' : '生成配对码'}
            </button>
          </div>
          <small>{status.passcode ? `约 ${Math.ceil(status.passcode.seconds / 60)} 分钟内有效 · 换码不会断开已连接的手机`
            : '配对码已用完或过期，可重新生成。'}</small>
        </div>}
        {error && <p role="alert">{error}</p>}
        <div className="lan-actions">
          {running ? <>
            <button className="btn" type="button" disabled={!!pending} onClick={() => refresh('rotate')}>
              <ReaderIcon name="refresh" />{pending === 'rotate' ? '正在更换…' : '更换二维码'}
            </button>
            <button className="btn" type="button" disabled={!!pending} onClick={() => refresh('stop')}>
              {pending === 'stop' ? '正在关闭…' : '关闭手机访问'}
            </button>
          </> : (
            <button className="btn btn-primary" type="button" disabled={!!pending} onClick={() => refresh(status ? 'start' : 'status')}>
              <ReaderIcon name="lan" />{pending === 'start' ? '正在开启…' : !status && error ? '重新连接' : '开启手机访问'}
            </button>
          )}
        </div>
        <small>{running ? '请勿分享二维码或配对码。更换二维码或关闭访问会断开已连接的手机。'
          : '扫码后可读写存档，请只在可信网络中开启。'}</small>
      </div>
    </section>
  );
}

export function PhoneLogin({ busy, message, pair }: { busy: boolean; message: string; pair: (code: string) => void }) {
  return (
    <main className="reader-welcome lan-login">
      <div className="welcome-brand"><img src={sigil} alt="" /><span>命定之诗<small lang="en">{readerEnglishName}</small></span></div>
      <section role="status">
        <div className="welcome-chapter" lang="en">Local Network</div>
        <h1>{busy ? '正在连接电脑…' : '连接电脑'}</h1>
        {!busy && <p>{message || '在电脑端打开手机快连，输入电脑上显示的 8 位配对码。'}</p>}
        {!busy && <PhonePair pair={pair} />}
      </section>
    </main>
  );
}
