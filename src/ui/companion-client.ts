// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import {
  bytesToHex,
  computeCompanionAuthProof,
  decryptCompanionJson,
  deriveCompanionKeys,
  encryptCompanionJson,
  hexToBytes,
  normalizeCompanionPairCode,
} from '../core/companion-crypto';
import { PodPanelClient } from './pod-panel-client';
import { pairWithDigits } from './reader/phone-pair-code';
import type { AppCallOptions, AppRpcClient, AppToolResult } from './app-rpc';

const COMPANION_STORAGE_SLOT = 'tavern_companion_e2e_key_v1';

export interface CompanionBootMeta {
  version: string;
  authenticated: boolean;
  desktopRelayOnline: boolean;
  e2e?: boolean;
  readerKey?: string;
  lanReader?: boolean;
  podPanel?: boolean;
  panelKey?: string;
}

export interface CompanionSseEvent {
  type: 'status' | 'revision' | 'writer' | 'send_failed' | 'logout';
  status?: import('../core/types').CodexWriterStatus;
  storyRevision?: string;
  desktopRelayOnline?: boolean;
  connectedClients?: number;
  id?: string;
  error?: string;
}

declare global {
  interface Window {
    __TAVERN_COMPANION__?: CompanionBootMeta;
  }
}

export function getCompanionBootMeta(): CompanionBootMeta | null {
  if (typeof window === 'undefined') return null;
  const meta = window.__TAVERN_COMPANION__;
  return meta && typeof meta === 'object' ? meta : null;
}

export function isCompanionWebMode(): boolean {
  return getCompanionBootMeta() !== null;
}

export function isReaderPhone(): boolean {
  return getCompanionBootMeta()?.lanReader === true;
}

export function consumeHashPairCode(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  const match = hash.match(/(?:^#|&)pair=([A-Za-z0-9-]+)/);
  if (!match) return null;
  const code = normalizeCompanionPairCode(match[1]);
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    window.location.hash = '';
  }
  return code || null;
}

function loadStoredEncKey(): Uint8Array | null {
  try {
    const raw = window.localStorage.getItem(COMPANION_STORAGE_SLOT);
    if (!raw) return null;
    const bytes = hexToBytes(raw);
    return bytes && bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

function saveStoredEncKey(key: Uint8Array): void {
  try {
    window.localStorage.setItem(COMPANION_STORAGE_SLOT, bytesToHex(key));
  } catch {
    // ignore private-browsing quota issues
  }
}

function clearStoredEncKey(): void {
  try {
    window.localStorage.removeItem(COMPANION_STORAGE_SLOT);
  } catch {
    // ignore
  }
}

/**
 * Companion transport for running the TavernInAGY React UI in a mobile browser / PWA
 * over ChaCha20-Poly1305 encrypted HTTP + SSE with zero-wire-key `#pair=` authentication.
 */
export class CompanionAppClient implements AppRpcClient {
  readonly directRequests = isReaderPhone();
  public onRemoteEvent: ((ev: CompanionSseEvent) => void) | null = null;
  public onAuthLost: ((reason?: string) => void) | null = null;

  private encKey: Uint8Array | null = getCompanionBootMeta()?.readerKey
    ? hexToBytes(getCompanionBootMeta()!.readerKey!) : loadStoredEncKey();
  private eventSource: EventSource | null = null;
  private visibilityListener: (() => void) | null = null;
  private closed = false;
  private panel?: PodPanelClient;

  public hasReadyCredentials(): boolean {
    const boot = getCompanionBootMeta();
    return Boolean(boot?.authenticated && (this.encKey || (boot.podPanel && boot.panelKey)));
  }

  public async pairWithCode(rawCode: string): Promise<{ ok: boolean; error?: string; desktopRelayOnline?: boolean }> {
    const code = normalizeCompanionPairCode(rawCode);
    if (isReaderPhone()) {
      if (/^\d{8}$/.test(code)) {
        try {
          this.useSessionKey(await pairWithDigits(code));
          return { ok: true };
        } catch (error) {
          const status = error instanceof Error ? error.message : '';
          return { ok: false, error: status === '429' ? '尝试次数过多，请稍后再配对。'
            : status === '403' ? '配对码不正确或已失效，请在电脑端查看或生成新码。'
            : '配对失败，请确认手机和电脑连接同一局域网，再输入配对码。' };
        }
      }
      if (!/^[A-F0-9]{32}$/.test(code)) return { ok: false, error: '二维码不完整，请重新扫码。' };
    } else if (!/^\d{8}$/.test(code)) {
      return { ok: false, error: '请输入完整的 8 位数字配对码（支持带连字符或空格）。' };
    }
    const chalRes = await fetch('/api/challenge', { credentials: 'same-origin' });
    const chalJson = (await chalRes.json().catch(() => ({}))) as { nonce?: string; error?: string };
    if (!chalRes.ok || !chalJson.nonce) {
      return { ok: false, error: chalJson.error ?? `获取配对挑战失败 (HTTP ${chalRes.status})` };
    }

    const proof = computeCompanionAuthProof(code, chalJson.nonce);
    const authRes = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ nonce: chalJson.nonce, proof }),
    });
    const authJson = (await authRes.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      desktopRelayOnline?: boolean;
    };
    if (!authRes.ok || !authJson.ok) {
      if (isReaderPhone()) return { ok: false, error: authRes.status === 429 ? '尝试次数过多，请稍后再扫码。' : '二维码已失效，请扫描电脑上的新二维码。' };
      return { ok: false, error: authJson.error ?? `配对失败 (HTTP ${authRes.status})` };
    }

    const { encKey } = deriveCompanionKeys(code);
    this.useSessionKey(encKey);
    return { ok: true, desktopRelayOnline: authJson.desktopRelayOnline };
  }

  private useSessionKey(encKey: Uint8Array) {
    this.encKey = encKey;
    saveStoredEncKey(encKey);
    if (window.__TAVERN_COMPANION__) {
      window.__TAVERN_COMPANION__.authenticated = true;
    }
  }

  private openSse(): void {
    if (this.closed || !this.encKey || typeof EventSource === 'undefined') return;
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    const es = new EventSource('/api/events');
    this.eventSource = es;
    es.onmessage = (evt) => {
      if (this.closed) return;
      try {
        const raw = JSON.parse(evt.data) as { type?: string; e2e?: string };
        if (raw.type === 'logout') {
          this.handleUnauthorized('电脑端已重置配对密钥，请重新扫码配对。');
          return;
        }
        if (typeof raw.e2e === 'string' && this.encKey) {
          const decoded = decryptCompanionJson<CompanionSseEvent>(this.encKey, raw.e2e, 'sse:event');
          if (decoded) {
            this.onRemoteEvent?.(decoded);
          } else {
            this.handleUnauthorized('端到端密钥已失效，请重新扫码配对。');
          }
        }
      } catch {
        // ignore malformed frames
      }
    };
  }

  private handleUnauthorized(reason: string): void {
    if (isReaderPhone() && !this.encKey) return;
    this.encKey = null;
    clearStoredEncKey();
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    if (window.__TAVERN_COMPANION__) {
      window.__TAVERN_COMPANION__.authenticated = false;
    }
    this.onAuthLost?.(isReaderPhone() ? '手机连接已断开，请输入新配对码或重新扫码。' : reason);
  }

  public async connect(): Promise<void> {
    if (this.closed) return;
    const boot=getCompanionBootMeta();
    if(boot?.podPanel) {
      this.panel=new PodPanelClient(boot,event=>this.onRemoteEvent?.(event));
      return this.panel.connect();
    }
    this.openSse();
    if (!this.visibilityListener && typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (this.closed || document.visibilityState !== 'visible' || !this.encKey) return;
        if (!this.eventSource || this.eventSource.readyState === EventSource.CLOSED) {
          this.openSse();
        }
        // Pull fresh state after returning from lock screen or background
        this.onRemoteEvent?.({ type: 'revision' });
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
    if(this.panel)await this.panel.close();
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  public getHostCapabilities(): { message?: Record<string, unknown> } {
    return { message: {} };
  }

  public getHostContext(): Record<string, unknown> {
    return {};
  }

  public async sendSizeChanged(_size: { height?: number; width?: number }): Promise<void> {
    // No-op in standalone browser / PWA
  }

  public async callServerTool(
    params: { name: string; arguments?: Record<string, unknown> },
    options?: AppCallOptions,
  ): Promise<AppToolResult> {
    if(this.panel)return this.panel.call(params,options);
    if (!this.encKey) {
      this.handleUnauthorized('请先扫码或输入配对密钥连接电脑。');
      throw new Error('未配对');
    }
    const action =
      params.name === 'story_app_call' && typeof params.arguments?.action === 'string'
        ? params.arguments.action
        : params.name;
    const actionParams =
      params.name === 'story_app_call' &&
      params.arguments?.params &&
      typeof params.arguments.params === 'object'
        ? (params.arguments.params as Record<string, unknown>)
        : (params.arguments ?? {});

    const e2e = encryptCompanionJson(this.encKey, { action, params: actionParams }, 'rpc:req');
    const timeoutMs =
      typeof options?.timeout === 'number' && Number.isFinite(options.timeout) && options.timeout > 0
        ? options.timeout
        : undefined;
    const timeoutController = timeoutMs !== undefined ? new AbortController() : null;
    const onParentAbort = () => timeoutController?.abort();
    if (timeoutController && options?.signal) {
      if (options.signal.aborted) {
        timeoutController.abort();
      } else {
        options.signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    const timeoutTimer =
      timeoutController && timeoutMs !== undefined
        ? window.setTimeout(() => timeoutController.abort(), timeoutMs)
        : null;
    let res: Response;
    try {
      res = await fetch('/api/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        signal: timeoutController ? timeoutController.signal : options?.signal,
        body: JSON.stringify({ e2e }),
      });
    } finally {
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
      if (timeoutController && options?.signal) {
        options.signal.removeEventListener('abort', onParentAbort);
      }
    }

    if (res.status === 401) {
      this.handleUnauthorized('登录会话或端到端密钥已失效，请重新配对。');
      throw new Error('登录已失效，请重新配对');
    }

    const outer = (await res.json().catch(() => ({}))) as { e2e?: string; error?: string };
    let payload: {
      content?: Array<{ type: 'text'; text: string }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      error?: string;
    };
    if (typeof outer.e2e === 'string') {
      const dec = decryptCompanionJson<typeof payload>(this.encKey, outer.e2e, 'rpc:res');
      if (!dec) {
        this.handleUnauthorized('响应解密失败，请重新配对。');
        throw new Error('响应解密失败');
      }
      payload = dec;
    } else {
      payload = { error: outer.error };
    }

    if (!res.ok) {
      return {
        content: [{ type: 'text', text: payload.error ?? `HTTP ${res.status}` }],
        isError: true,
      } as AppToolResult;
    }
    return {
      content: payload.content ?? [{ type: 'text', text: 'ok' }],
      ...(payload.structuredContent !== undefined ? { structuredContent: payload.structuredContent } : {}),
      ...(payload.isError ? { isError: true } : {}),
    } as AppToolResult;
  }

  public async sendMessage(payload: {
    role?: string;
    content?: Array<{ type?: string; text?: string }>;
  }): Promise<{ isError?: boolean; error?: string }> {
    const text = (payload.content ?? [])
      .map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
    if (!text) return { isError: true, error: '消息内容为空' };
    const res = await this.sendCompanionInput(text);
    return res.ok ? { isError: false } : { isError: true, error: res.error };
  }

  public async sendCompanionInput(text: string): Promise<{ ok: boolean; id?: string; error?: string }> {
    if (!this.encKey) {
      this.handleUnauthorized('请先扫码或输入配对密钥连接电脑。');
      return { ok: false, error: '未配对' };
    }
    const e2e = encryptCompanionJson(this.encKey, { text }, 'send:req');
    const res = await fetch('/api/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ e2e }),
    });
    if (res.status === 401) {
      this.handleUnauthorized('登录已失效，请重新配对。');
      return { ok: false, error: '登录已失效，请重新配对' };
    }
    const outer = (await res.json().catch(() => ({}))) as { e2e?: string; error?: string };
    let decoded: { ok?: boolean; id?: string; error?: string } = { error: outer.error };
    if (typeof outer.e2e === 'string') {
      const dec = decryptCompanionJson<typeof decoded>(this.encKey, outer.e2e, 'send:res');
      if (dec) decoded = dec;
    }
    if (!res.ok || !decoded.ok) {
      return { ok: false, error: decoded.error ?? `发送失败 (HTTP ${res.status})` };
    }
    return { ok: true, id: decoded.id };
  }

  public async logout(): Promise<void> {
    clearStoredEncKey();
    this.encKey = null;
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    this.handleUnauthorized('已退出登录。');
  }
}
