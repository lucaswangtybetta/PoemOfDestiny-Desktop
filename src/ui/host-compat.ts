import { resolveEffectiveHostBaseUrl } from './st-api-proxy';
import { ensureHostJQuery } from './sandbox-shim';

export { ST_POPUP_TYPE, ST_POPUP_RESULT } from './compat/st-runtime';

export function extractPopupMessageText(content: unknown): string {
  if (content == null) return '';
  if (typeof content === 'string') {
    if (/<[a-z][\s\S]*>/i.test(content) && typeof DOMParser !== 'undefined') {
      try {
        const doc = new DOMParser().parseFromString(
          content.replace(/<br\s*\/?>|<\/(?:p|li|div|h[1-6])>/gi, tag => tag + '\n'),
          'text/html',
        );
        const txt = doc.body?.textContent?.trim();
        if (txt) return txt;
      } catch {
        // fall back to raw string
      }
    }
    return content;
  }
  if (typeof Node !== 'undefined' && content instanceof Node) {
    return content.textContent?.trim() ?? '';
  }
  if (typeof content === 'object') {
    const jqLike = content as { text?: () => unknown; 0?: unknown };
    if (typeof jqLike.text === 'function') {
      const t = jqLike.text();
      if (typeof t === 'string') return t.trim();
    }
    if (typeof Node !== 'undefined' && jqLike[0] instanceof Node) {
      return (jqLike[0] as Node).textContent?.trim() ?? '';
    }
  }
  return String(content);
}

export function hostUuidv4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function hostTranslateTag(strings: TemplateStringsArray | string, ...vals: unknown[]): string {
  return typeof strings === 'string' ? strings : String.raw({ raw: strings }, ...vals);
}

export { createHostSlashCommandRegistry } from './compat/host-slash-commands';

// 插件浮窗会遮住侧栏状态栏。只保留一条提示，避免批量处理时刷屏或挡住控件。
function createHostToastr(jquery: unknown) {
  const options: { timeOut?: number } = {};
  let active: HTMLElement | undefined;
  let timer: number | undefined;
  function clear(target?: HTMLElement | { 0?: HTMLElement }) {
    if (!active || (target && target !== active && (target as { 0?: HTMLElement })[0] !== active)) return;
    window.clearTimeout(timer);
    active.remove();
    active = undefined;
  }
  const show = (urgent: boolean) => (message: unknown, title?: unknown, overrides?: typeof options) => {
    const text = [title, message].map(value =>
      typeof value === 'string' ? value.trim() : extractPopupMessageText(value),
    ).filter(Boolean).join(' · ');
    if (!text || !document.body || (!urgent && active?.role === 'alert')) return;
    clear();
    const toast = document.createElement('div');
    toast.className = 'st-host-toast';
    toast.setAttribute('role', urgent ? 'alert' : 'status');
    toast.textContent = text;
    document.body.append(toast);
    active = toast;
    const duration = Number(overrides?.timeOut ?? options.timeOut);
    timer = window.setTimeout(() => clear(toast),
      duration > 0 ? Math.min(duration, 10000) : urgent ? 5000 : 2500);
    return typeof jquery === 'function' ? jquery(toast) : toast;
  };
  return { options, clear, remove: clear, info: show(false), success: show(false), warning: show(true), error: show(true) };
}

export function ensureHostDomCompatShims(): void {
  if (typeof window === 'undefined') return;
  ensureHostJQuery();
  type HostJQueryStatic = {
    fn?: Record<string, unknown>;
    ajaxTransport?: (
      dataType: string,
      handler: (options: {
        url?: string;
        type?: string;
        headers?: Record<string, string>;
      }) =>
        | {
            send: (
              reqHeaders: Record<string, string>,
              completeCallback: (
                status: number,
                statusText: string,
                responses?: Record<string, unknown>,
                headers?: string,
              ) => void,
            ) => void;
            abort: () => void;
          }
        | undefined,
    ) => void;
    __tavernExtTransportInstalled?: boolean;
  };
  const host = window as unknown as {
    jQuery?: HostJQueryStatic;
    $?: HostJQueryStatic;
    toastr?: Record<string, unknown>;
  };
  for (const jq of [host.jQuery, host.$]) {
    if (jq && jq.fn) {
      for (const pluginName of ['sortable', 'draggable', 'resizable'] as const) {
        if (typeof jq.fn[pluginName] !== 'function') {
          jq.fn[pluginName] = function jqueryUiNoop(this: unknown) {
            return this;
          };
        }
      }
    }
    if (jq && typeof jq.ajaxTransport === 'function' && !jq.__tavernExtTransportInstalled) {
      jq.__tavernExtTransportInstalled = true;
      jq.ajaxTransport('+script +*', (options) => {
        const rawUrl = String(options?.url ?? '').trim();
        const normalized = rawUrl.replace(/^(?:\.\/)+/, '');
        let isExtAsset = /^\/?scripts\/extensions\//i.test(normalized);
        if (!isExtAsset) {
          const fullMatch = /^([a-zA-Z][a-zA-Z\d+\-.]*):\/\/([^/?#]*)(\/[^?#]*)/.exec(normalized);
          if (fullMatch && /^\/scripts\/extensions\//i.test(fullMatch[3])) {
            const scheme = fullMatch[1].toLowerCase();
            const authority = fullMatch[2].toLowerCase();
            if ((scheme === 'https' || scheme === 'http') && authority === 'tavern.local') {
              isExtAsset = true;
            } else {
              try {
                const base = new URL(
                  resolveEffectiveHostBaseUrl(
                    document.baseURI,
                    typeof window.origin === 'string' ? window.origin : undefined,
                  ),
                );
                isExtAsset =
                  `${scheme}://${authority}` === base.origin.toLowerCase() ||
                  (`${scheme}:` === base.protocol.toLowerCase() &&
                    authority === base.host.toLowerCase());
              } catch {
                // ignore unparseable document.baseURI
              }
            }
          }
        }
        if (!isExtAsset) return undefined;

        let controller: AbortController | null = null;
        return {
          send(reqHeaders, complete) {
            controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            void window
              .fetch(rawUrl, {
                method: options.type || 'GET',
                headers: reqHeaders,
                signal: controller?.signal,
              })
              .then(async (res) => {
                const text = await res.text();
                const contentType = res.headers.get('Content-Type') || '';
                complete(
                  res.status,
                  res.statusText || (res.ok ? 'OK' : 'Error'),
                  { text },
                  contentType ? `Content-Type: ${contentType}` : '',
                );
              })
              .catch((err) => {
                if (controller?.signal.aborted) return;
                complete(
                  500,
                  err instanceof Error ? err.message : 'Extension Asset Fetch Error',
                );
              });
          },
          abort() {
            controller?.abort();
          },
        };
      });
    }
  }
  if (!host.toastr) {
    try {
      Object.defineProperty(host, 'toastr', {
        value: createHostToastr(host.jQuery),
        writable: true,
        configurable: true,
      });
    } catch {
      // ignore if non-configurable
    }
  }
}

const ST_COMPAT_IMAGE_RE =
  /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;

export function extractLatestImageUrls(text: string): string[] {
  const urls: string[] = [];
  if (!text) return urls;
  ST_COMPAT_IMAGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ST_COMPAT_IMAGE_RE.exec(text))) {
    const url = (match[1] || match[2] || '').trim();
    if (/^(?:https?:\/\/|\/\/|blob:|data:image\/(?:png|webp|jpe?g|avif);)/i.test(url)) urls.push(url);
  }
  return urls;
}
