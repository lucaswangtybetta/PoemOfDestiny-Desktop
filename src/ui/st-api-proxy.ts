// 这里按路径和请求方法分发 ST 请求，负责把参数和返回值转换成双方约定的格式。
// 新路由优先复用宿主操作。例如 /api/worldinfo/edit 调用 deps.saveWorldInfo，不要在路由里再写一套保存逻辑。
// 扩展脚本改写和模块加载分别看 compat/extension-rewrite.ts 和 compat/extension-graph.ts。

import type { NativeWorldInfo } from './world-info';
import { ST_COMPAT_VERSION } from '../core/types';
import { callAppTool, type AppRpcClient } from './app-rpc';
import { base64ToUint8Array, blobToBase64 } from './compat/binary';
import { createStChatRoutes, saveStSettings, type StSaveDeps } from './compat/st-rest-save';

export {
  disposeManagedExtensionGraph, linkManagedExtensionModuleGraph, executeManagedExtensionModuleGraph,
  type ManagedExtensionUrlMode, type LinkedManagedExtensionGraph, type ExecutedManagedExtensionGraph,
} from './compat/extension-graph';
export { rewriteManagedExtensionModuleJs, rewriteStInternalModuleScript } from './compat/extension-rewrite';

export interface StApiProxyDeps extends StSaveDeps {
  readWorldInfo: (name: string) => Promise<NativeWorldInfo | null>;
  saveWorldInfo: (name: string, data: NativeWorldInfo) => Promise<string | void>;
  deleteWorldInfo?: (name: string) => Promise<boolean | void>;
  getWorldbookNames?: () => string[];
  getPresetNames?: () => string[];
  getActiveCard: () => {
    id: string;
    name: string;
    avatar?: string;
    description?: string;
    personality?: string;
    scenario?: string;
    firstMessage?: string;
    tags?: string[];
  } | null;
  getChatSlots: () => Array<{ slotId: string; title?: string; turnCount: number; updatedAt?: string }>;
}

export function resolveEffectiveHostBaseUrl(baseUri?: string, winOrigin?: string): string {
  for (const candidate of [baseUri, winOrigin]) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) continue;
    try {
      const u = new URL(trimmed);
      if (u.origin && u.origin !== 'null') {
        return u.href;
      }
    } catch {
      // try next candidate
    }
  }
  return 'https://tavern.local/';
}

export const PUBLIC_READONLY_RETRY_HOSTS: readonly string[] = [
  'api.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'cdn.jsdelivr.net',
  'testingcf.jsdelivr.net',
  'fastly.jsdelivr.net',
  'gcore.jsdelivr.net',
  'unpkg.com',
  'esm.sh',
];

const PUBLIC_READONLY_RETRY_HOST_SET = new Set(PUBLIC_READONLY_RETRY_HOSTS);

async function waitWithAbort(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    if (typeof signal.throwIfAborted === 'function') signal.throwIfAborted();
    throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  }
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onAbort = () => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createResilientPublicReadFetch(
  nativeFetch: typeof fetch,
  opts?: { maxRetries?: number; delaysMs?: readonly number[]; readLibrary?: (url: string) => string | undefined },
): typeof fetch {
  const maxRetries = Math.max(0, Math.trunc(opts?.maxRetries ?? 2));
  const delays = opts?.delaysMs ?? [400, 1000];
  return async (input, init) => {
    if (
      typeof Request !== 'undefined' &&
      typeof input === 'object' &&
      input instanceof Request &&
      input.bodyUsed
    ) {
      return nativeFetch(input, init);
    }

    const requestObj =
      typeof Request !== 'undefined' && typeof input === 'object' && input instanceof Request
        ? input
        : typeof input === 'object' && input !== null && 'url' in input && !(input instanceof URL)
          ? (input as Request)
          : undefined;
    const method = String(init?.method ?? requestObj?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return nativeFetch(input, init);
    }

    const rawUrl = input instanceof URL ? input.href : (requestObj ? requestObj.url : String(input));
    const library = opts?.readLibrary?.(rawUrl);
    if (library !== undefined && !init?.integrity && !requestObj?.integrity) {
      (init?.signal ?? requestObj?.signal)?.throwIfAborted();
      return new Response(method === 'GET' ? library : null, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
      });
    }
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = input instanceof URL ? input : new URL(rawUrl);
    } catch {
      parsedUrl = null;
    }
    if (
      !parsedUrl ||
      parsedUrl.protocol !== 'https:' ||
      !PUBLIC_READONLY_RETRY_HOST_SET.has(parsedUrl.hostname.toLowerCase())
    ) {
      return nativeFetch(input, init);
    }

    const signal = init?.signal ?? requestObj?.signal ?? undefined;
    for (let attempt = 0; ; attempt += 1) {
      const res = await nativeFetch(input, init);
      if (
        attempt >= maxRetries ||
        (res.status !== 502 && res.status !== 503 && res.status !== 504)
      ) {
        return res;
      }
      if (signal?.aborted) {
        if (typeof signal.throwIfAborted === 'function') signal.throwIfAborted();
        throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
      }
      let delayMs = delays.length > 0 ? delays[Math.min(attempt, delays.length - 1)] : 400;
      const retryAfterRaw = res.headers?.get?.('Retry-After')?.trim();
      if (retryAfterRaw && /^\d+$/.test(retryAfterRaw)) {
        const seconds = Number.parseInt(retryAfterRaw, 10);
        if (seconds > 0 && seconds <= 3) {
          delayMs = seconds * 1000;
        }
      }
      try {
        void res.body?.cancel?.()?.catch?.(() => {});
      } catch {
        // ignore body cancel failure
      }
      await waitWithAbort(delayMs, signal);
    }
  };
}

function isAcceptedTargetUrl(target: URL, effectiveBase: URL, rawBaseUrl: string): boolean {
  const lower = target.origin.toLowerCase();
  if (
    lower !== 'null' &&
    (lower === effectiveBase.origin.toLowerCase() ||
      lower === 'https://tavern.local' ||
      lower === 'http://tavern.local')
  ) {
    return true;
  }
  if (target.protocol && target.host) {
    try {
      const rawBase = new URL(rawBaseUrl);
      if (
        rawBase.protocol &&
        rawBase.host &&
        target.protocol.toLowerCase() === rawBase.protocol.toLowerCase() &&
        target.host.toLowerCase() === rawBase.host.toLowerCase()
      ) {
        return true;
      }
    } catch {
      // ignore invalid rawBaseUrl
    }
  }
  return false;
}

const USER_MEDIA_ROUTE_PREFIXES: Array<{ prefix: string; kind: 'files' | 'images' }> = [
  { prefix: '/user/media/files/', kind: 'files' },
  { prefix: '/user/media/images/', kind: 'images' },
  { prefix: '/user/files/', kind: 'files' },
  { prefix: '/user/images/', kind: 'images' },
];

function matchUserMediaRoute(pathname: string): { kind: 'files' | 'images'; rawTail: string } | null {
  for (const { prefix, kind } of USER_MEDIA_ROUTE_PREFIXES) {
    if (pathname.startsWith(prefix)) {
      return { kind, rawTail: pathname.slice(prefix.length) };
    }
  }
  return null;
}

function validImageFolder(name: string) {
  return !!name && name.length <= 140 && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name);
}

function parseMediaName(tail: string, images: boolean) {
  const parts = tail.split('/');
  try {
    const filename = decodeURIComponent(parts.pop()!).trim();
    if (!filename || filename === '.' || filename === '..' || /[/\\\x00-\x1f]/.test(filename)) return;
    if (!parts.length) return { filename };
    if (!images || parts.length !== 1) return;
    const folder = decodeURIComponent(parts[0]);
    if (validImageFolder(folder)) return { filename, folder };
  } catch { /* malformed percent encoding */ }
}

export function isUserImageRequest(raw: string, baseUrl: string) {
  const pathname = extractRawSameOriginPath(raw, baseUrl);
  if (pathname?.startsWith('/characters/')) return true;
  const media = pathname && matchUserMediaRoute(pathname);
  if (!media) return false;
  if (media.kind === 'images') return true;
  // 缩略图也可通过 files 上传。避免为非图片附件发起读盘请求。
  const file = parseMediaName(media.rawTail, false);
  return !!file && /\.(?:png|jpe?g|webp|gif|svg)$/i.test(file.filename);
}

function extractRawSameOriginPath(raw: string, baseUrl: string): string | null {
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return raw.split(/[?#]/, 1)[0];
  }
  const effectiveBase = resolveEffectiveHostBaseUrl(
    baseUrl,
    typeof window !== 'undefined' && typeof window.origin === 'string' ? window.origin : undefined,
  );
  try {
    const base = new URL(effectiveBase);
    const target = new URL(raw, base);
    if (!isAcceptedTargetUrl(target, base, baseUrl)) return null;
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(raw)) {
      return raw.replace(/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\/[^/?#]*/, '').split(/[?#]/, 1)[0] || '/';
    }
    return target.pathname;
  } catch {
    return null;
  }
}

function hasPathTraversalSegment(rawPath: string): boolean {
  return /(?:^|[\\/]|%2f|%5c)(?:\.\.|%2e%2e|\.%2e|%2e\.)(?:[\\/]|%2f|%5c|$)/i.test(rawPath);
}

function extractPathname(raw: string, baseUrl: string): string | null {
  const effectiveBase = resolveEffectiveHostBaseUrl(
    baseUrl,
    typeof window !== 'undefined' && typeof window.origin === 'string' ? window.origin : undefined,
  );
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    try {
      return new URL(raw, effectiveBase).pathname;
    } catch {
      return raw.split(/[?#]/, 1)[0];
    }
  }
  try {
    const base = new URL(effectiveBase);
    const target = new URL(raw, base);
    if (isAcceptedTargetUrl(target, base, baseUrl)) return target.pathname;
    return null;
  } catch {
    return null;
  }
}

interface ManagedExtensionStaticRouteMatch {
  badRequest: boolean;
  extId: string;
  relPath: string;
}

function extractManagedExtensionStaticCandidatePath(raw: string, baseUrl: string): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;

  // 1. Direct relative `scripts/extensions/...` or `./scripts/extensions/...`
  const relStripped = trimmed.replace(/^(?:\.\/)+/, '');
  if (/^scripts\/extensions(?:\/|$)/i.test(relStripped)) {
    return `/${relStripped.split(/[?#]/, 1)[0]}`;
  }

  // 2. Leading single-slash absolute path `/scripts/extensions/...`
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const rawPath = trimmed.split(/[?#]/, 1)[0];
    return /^\/scripts\/extensions(?:\/|$)/i.test(rawPath) ? rawPath : null;
  }

  // 3. Full URL on synthetic `tavern.local` origin OR same origin as `baseUrl`
  const schemeMatch = /^([a-zA-Z][a-zA-Z\d+\-.]*):\/\/([^/?#]*)([^?#]*)/.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    const authority = schemeMatch[2].toLowerCase();
    const rawPath = schemeMatch[3] || '/';
    if (!/^\/scripts\/extensions(?:\/|$)/i.test(rawPath)) {
      return null;
    }
    if ((scheme === 'https' || scheme === 'http') && authority === 'tavern.local') {
      return rawPath;
    }
    const effectiveBase = resolveEffectiveHostBaseUrl(
      baseUrl,
      typeof window !== 'undefined' && typeof window.origin === 'string' ? window.origin : undefined,
    );
    for (const candidateBase of [effectiveBase, baseUrl]) {
      if (!candidateBase) continue;
      try {
        const base = new URL(candidateBase);
        if (
          (base.origin !== 'null' && `${scheme}://${authority}` === base.origin.toLowerCase()) ||
          (Boolean(base.host) &&
            `${scheme}:` === base.protocol.toLowerCase() &&
            authority === base.host.toLowerCase())
        ) {
          return rawPath;
        }
      } catch {
        // ignore invalid baseUrl
      }
    }
  }

  return null;
}

export function matchManagedExtensionStaticRoute(
  raw: string,
  baseUrl: string,
): ManagedExtensionStaticRouteMatch | null {
  const rawPath = extractManagedExtensionStaticCandidatePath(raw, baseUrl);
  if (!rawPath) return null;

  if (
    hasPathTraversalSegment(rawPath) ||
    rawPath.includes('\\') ||
    /%5c/i.test(rawPath) ||
    /%00/i.test(rawPath)
  ) {
    return { badRequest: true, extId: '', relPath: '' };
  }

  let tail = '';
  if (/^\/scripts\/extensions\/third-party\//i.test(rawPath)) {
    tail = rawPath.slice('/scripts/extensions/third-party/'.length);
  } else if (/^\/scripts\/extensions\//i.test(rawPath)) {
    tail = rawPath.slice('/scripts/extensions/'.length);
    if (/^third-party(?:\/|$)/i.test(tail)) {
      return { badRequest: true, extId: '', relPath: '' };
    }
  } else {
    return null;
  }

  const slashIdx = tail.indexOf('/');
  if (slashIdx <= 0 || slashIdx >= tail.length - 1) {
    return { badRequest: true, extId: '', relPath: '' };
  }

  let extId = '';
  const rawExtId = tail.slice(0, slashIdx);
  const rawRel = tail.slice(slashIdx + 1);
  try {
    extId = decodeURIComponent(rawExtId).trim();
  } catch {
    return { badRequest: true, extId: '', relPath: '' };
  }
  if (
    !extId ||
    extId === '.' ||
    extId === '..' ||
    extId.includes('..') ||
    /[^a-zA-Z0-9_\-\.]/.test(extId)
  ) {
    return { badRequest: true, extId: '', relPath: '' };
  }

  const rawSegments = rawRel.split('/');
  const cleanSegments: string[] = [];
  for (const rawSeg of rawSegments) {
    if (!rawSeg) return { badRequest: true, extId: '', relPath: '' };
    let seg = '';
    try {
      seg = decodeURIComponent(rawSeg);
    } catch {
      return { badRequest: true, extId: '', relPath: '' };
    }
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.includes('/') ||
      seg.includes('\\') ||
      /[\x00-\x1f]/.test(seg)
    ) {
      return { badRequest: true, extId: '', relPath: '' };
    }
    cleanSegments.push(seg);
  }

  if (
    cleanSegments.length === 0 ||
    cleanSegments[cleanSegments.length - 1] === '.tavern-source.json'
  ) {
    return { badRequest: true, extId: '', relPath: '' };
  }

  return {
    badRequest: false,
    extId,
    relPath: cleanSegments.map((seg) => encodeURIComponent(seg)).join('/'),
  };
}

async function readJsonBody(input: RequestInfo | URL, init?: RequestInit): Promise<Record<string, unknown>> {
  try {
    if (init?.body != null) {
      if (typeof FormData !== 'undefined' && init.body instanceof FormData) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of init.body.entries()) {
          out[k] = v;
        }
        return out;
      }
      const text = await new Response(init.body).text();
      if (!text.trim()) return {};
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    }
    if (typeof input === 'object' && 'clone' in input && typeof input.clone === 'function') {
      const text = await input.clone().text();
      if (!text.trim()) return {};
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    }
  } catch {
    // ignore malformed body
  }
  return {};
}

/**
 * 扩展需要新的 ST 接口时，在这里把路由转换为已有的宿主操作。外部模型请求由 createChatApiFetch 处理。
 * 先按 URL 和方法区分请求，避免某个扩展的兼容分支拦截其他脚本的同名路径。
 * Intercepts SillyTavern backend REST routes used by advanced community scripts
 * (e.g. Arknights V2.9 Story Player, Ark Story Player, Yuzi Phone, Xuanhu preset)
 * and routes them to TavernInAGY's local MCP backend instead of failing with 404.
 */
export function createStApiFetch(
  original: typeof fetch,
  deps: StApiProxyDeps,
  baseUrl: string,
): typeof fetch {
  const chats = createStChatRoutes(deps);
  return async (input, init) => {
    const request = typeof input === 'object' && 'url' in input ? input : undefined;
    const raw = request?.url ?? String(input);

    // 0. Managed extension static files (`/scripts/extensions/third-party/<extId>/<relPath>` & `/scripts/extensions/<extId>/<relPath>`)
    const extStaticRoute = matchManagedExtensionStaticRoute(raw, baseUrl);
    if (extStaticRoute) {
      const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
      const signal = init?.signal ?? request?.signal;
      signal?.throwIfAborted();
      if (extStaticRoute.badRequest) {
        return Response.json({ error: '非法扩展资源路径' }, { status: 400 });
      }
      if (method !== 'GET' && method !== 'HEAD') {
        return Response.json({ error: '扩展静态资源仅支持只读访问' }, { status: 405 });
      }
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const res = await callAppTool(app, 'story_app_managed_extension', {
        action: 'readFile',
        id: extStaticRoute.extId,
        relPath: extStaticRoute.relPath,
      });
      const sc = (res?.structuredContent ?? {}) as {
        ok?: boolean;
        badRequest?: boolean;
        notFound?: boolean;
        status?: number;
        mimeType?: string;
        encoding?: 'utf8' | 'base64';
        content?: string;
        error?: string;
      };
      if (sc.badRequest || sc.status === 400) {
        return Response.json({ error: sc.error || '非法扩展资源路径' }, { status: 400 });
      }
      if (sc.notFound || sc.status === 404 || res?.isError || !sc.ok || typeof sc.content !== 'string') {
        return Response.json({ error: '扩展资源不存在' }, { status: 404 });
      }
      if (sc.encoding === 'base64') {
        const bytes = base64ToUint8Array(sc.content);
        return new Response(method === 'HEAD' ? null : bytes, {
          status: 200,
          headers: {
            'Content-Type': sc.mimeType || 'application/octet-stream',
            'Content-Length': String(bytes.byteLength),
          },
        });
      }
      return new Response(method === 'HEAD' ? null : sc.content, {
        status: 200,
        headers: {
          'Content-Type': sc.mimeType || 'text/plain; charset=utf-8',
        },
      });
    }

    const rawSameOriginPath = extractRawSameOriginPath(raw, baseUrl);
    if (
      rawSameOriginPath &&
      (matchUserMediaRoute(rawSameOriginPath) ||
        rawSameOriginPath.startsWith('/user/media/') ||
        rawSameOriginPath.startsWith('/user/files/') ||
        rawSameOriginPath.startsWith('/user/images/')) &&
      hasPathTraversalSegment(rawSameOriginPath)
    ) {
      return Response.json({ error: '非法文件路径' }, { status: 400 });
    }
    const pathname = extractPathname(raw, baseUrl);
    // 本地兼容路由没有 ST 服务端会话。只为同源的旧客户端提供请求头占位值。
    if (pathname === '/csrf-token' && (init?.method ?? request?.method ?? 'GET').toUpperCase() === 'GET') {
      return Response.json({ token: 'tavern-local' });
    }
    const mediaRoute = pathname ? matchUserMediaRoute(pathname) : null;
    const avatarRoute = pathname?.startsWith('/characters/');
    if (!pathname || (!pathname.startsWith('/api/') && pathname !== '/version' && !mediaRoute && !avatarRoute)) {
      return original(input, init);
    }
    // Leave external model backend endpoints to createChatApiFetch downstream.
    if (
      pathname.startsWith('/api/backends/chat-completions/') ||
      pathname.startsWith('/api/backends/embeddings/') ||
      pathname.startsWith('/api/backends/rerank/')
    ) {
      return original(input, init);
    }

    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const signal = init?.signal ?? request?.signal;
    signal?.throwIfAborted();

    // 本地没有 ST 的向量索引服务。返回明确的 HTTP 状态，让扩展能选择本地索引，
    // 同时避免把聊天片段误发到承载页面的服务器。
    if (method === 'POST' && /^\/api\/vector\/(?:list|insert|delete|query|query-multi|purge|purge-all)$/.test(pathname)) {
      return Response.json({ error: '未提供酒馆向量索引服务' }, { status: 501 });
    }
    if (pathname === '/version' && (method === 'GET' || method === 'POST')) {
      return Response.json({
        pkgVersion: ST_COMPAT_VERSION,
        gitBranch: 'release',
        commitHash: 'tavern-in-agy',
      });
    }

    // 1. World Info list / get / edit / delete
    if (pathname === '/api/worldinfo/list' && method === 'POST') {
      return Response.json(
        (deps.getWorldbookNames?.() ?? []).map((name) => ({
          file_id: name,
          name,
          extensions: {},
        })),
      );
    }
    if (pathname === '/api/worldinfo/get' && method === 'POST') {
      const body = await readJsonBody(input, init);
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return Response.json({ error: '缺少世界书名称' }, { status: 400 });
      }
      const value = await deps.readWorldInfo(body.name);
      return value ? Response.json(value) : Response.json({ entries: {} });
    }
    if (pathname === '/api/worldinfo/edit' && method === 'POST') {
      const body = await readJsonBody(input, init);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const data = body.data && typeof body.data === 'object' ? (body.data as NativeWorldInfo) : null;
      if (!name || !data) {
        return Response.json({ error: '缺少世界书名称或数据' }, { status: 400 });
      }
      try {
        await deps.saveWorldInfo(name, data);
        return Response.json({ ok: true });
      } catch (err) {
        return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
      }
    }
    if (pathname === '/api/worldinfo/delete' && method === 'POST') {
      const body = await readJsonBody(input, init);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        return Response.json({ error: '缺少世界书名称' }, { status: 400 });
      }
      try {
        await deps.deleteWorldInfo?.(name);
        return new Response('OK', { status: 200 });
      } catch (err) {
        return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
      }
    }

    // 2. Character metadata / chats / attribute merge
    if (avatarRoute && (method === 'GET' || method === 'HEAD')) {
      // ST 的头像文件名只用于匹配当前卡。始终用宿主卡 ID 读取缩略图，切卡后丢弃旧响应。
      const card = deps.getActiveCard();
      const file = parseMediaName(pathname.slice('/characters/'.length), false);
      if (!card || !file || file.filename !== (card.avatar || card.name + '.png')) return new Response(null, { status: 404 });
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const res = await callAppTool(app, 'story_app_card_avatars', { ids: [card.id] });
      signal?.throwIfAborted();
      const sc = res?.structuredContent as { avatars?: Array<{ id: string; dataUrl: string }> } | undefined;
      const data = sc?.avatars?.find(item => item.id === card.id)?.dataUrl;
      const match = data?.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,/i);
      if (!data || !match || deps.getActiveCard()?.id !== card.id) return new Response(null, { status: 404 });
      const bytes = base64ToUint8Array(data.slice(match[0].length));
      return new Response(method === 'HEAD' ? null : bytes, {
        headers: { 'Content-Type': match[1], 'Content-Length': String(bytes.byteLength) },
      });
    }
    if (pathname === '/api/characters/get' && method === 'POST') {
      const card = deps.getActiveCard();
      if (!card) return Response.json({ error: '当前未选择角色卡' }, { status: 404 });
      return Response.json({
        name: card.name,
        avatar: card.avatar || `${card.name}.png`,
        description: card.description ?? '',
        personality: card.personality ?? '',
        scenario: card.scenario ?? '',
        first_mes: card.firstMessage ?? '',
        tags: card.tags ?? [],
        data: {
          name: card.name,
          description: card.description ?? '',
          personality: card.personality ?? '',
          scenario: card.scenario ?? '',
          first_mes: card.firstMessage ?? '',
          tags: card.tags ?? [],
        },
      });
    }
    if (pathname === '/api/characters/chats' && method === 'POST') {
      const slots = deps.getChatSlots();
      const rows = slots.map((slot) => ({
        file_name: `${slot.slotId}.jsonl`,
        file_id: slot.slotId,
        chat_items: slot.turnCount,
        last_mes: slot.updatedAt ?? new Date().toISOString(),
        mes: slot.title ?? slot.slotId,
      }));
      return Response.json(rows);
    }
    if (pathname === '/api/characters/merge-attributes' && method === 'POST') {
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const body = await readJsonBody(input, init);
      const res = await callAppTool(app, 'story_app_merge_card_attributes', { patch: body });
      return res?.isError
        ? Response.json({ ok: false, error: '合并角色属性失败' }, { status: 500 })
        : Response.json({ ok: true });
    }

    // 3. Chats get / save
    if (method === 'POST' && (pathname === '/api/chats/get' || pathname === '/api/chats/save')) {
      const body = await readJsonBody(input, init);
      signal?.throwIfAborted();
      return pathname === '/api/chats/get' ? chats.get(body) : chats.save(body);
    }

    // 4. Local user files / images list, read, upload & delete
    if (pathname === '/api/images/folders' && method === 'POST') {
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const res = await callAppTool(app, 'story_app_st_media', { action: 'folders', kind: 'images' });
      const sc = res?.structuredContent as { folders?: string[] } | undefined;
      return Array.isArray(sc?.folders) ? Response.json(sc.folders) : Response.json({ error: '读取图片目录失败' }, { status: 500 });
    }
    if (
      (pathname === '/api/files' ||
        pathname === '/api/files/list' ||
        pathname === '/api/images' ||
        pathname === '/api/images/list') &&
      (method === 'GET' || method === 'POST')
    ) {
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const kind = pathname.startsWith('/api/images') ? 'images' : 'files';
      const body = pathname === '/api/images/list' && method === 'POST' ? await readJsonBody(input, init) : {};
      const folder = typeof body.folder === 'string' ? body.folder : undefined;
      if (folder && !validImageFolder(folder)) return Response.json({ error: '无效的图片目录' }, { status: 400 });
      const res = await callAppTool(app, 'story_app_st_media', {
        action: 'list',
        ...(folder ? { folder } : {}),
        kind,
      });
      const sc = (res?.structuredContent ?? {}) as {
        ok?: boolean;
        files?: Array<{ name: string; relativePath: string; sizeBytes: number; updatedAt: string }>;
      };
      if (res?.isError || sc.ok === false) {
        return Response.json({ error: '读取文件列表失败' }, { status: 500 });
      }
      // 酒馆的图库按角色目录请求文件名。旧版不带目录的调用仍返回完整文件信息。
      if (folder) {
        const files = (sc.files ?? []).filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
        files.sort((a, b) => body.sortField === 'name'
          ? a.name.localeCompare(b.name) : a.updatedAt.localeCompare(b.updatedAt));
        if (body.sortOrder === 'desc') files.reverse();
        return Response.json(files.map(f => f.name));
      }
      return Response.json(
        (sc.files ?? []).map((f) => ({
          ...f,
          path: f.relativePath,
          size: f.sizeBytes,
          type: 'file',
        })),
      );
    }
    if (mediaRoute && (method === 'GET' || method === 'HEAD')) {
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const file = parseMediaName(mediaRoute.rawTail, mediaRoute.kind === 'images');
      if (!file) return Response.json({ error: '非法文件名' }, { status: 400 });
      const res = await callAppTool(app, 'story_app_st_media', {
        action: 'read',
        kind: mediaRoute.kind,
        ...file,
      });
      const sc = (res?.structuredContent ?? {}) as {
        ok?: boolean;
        notFound?: boolean;
        filename?: string;
        mimeType?: string;
        dataBase64?: string;
        bytes?: number;
      };
      if (sc.notFound || res?.isError || sc.ok === false || typeof sc.dataBase64 !== 'string') {
        return Response.json({ error: '文件不存在' }, { status: 404 });
      }
      const bytes = base64ToUint8Array(sc.dataBase64);
      const headers = {
        'Content-Type': sc.mimeType || 'application/octet-stream',
        'Content-Length': String(bytes.byteLength),
      };
      return new Response(method === 'HEAD' ? null : bytes, { status: 200, headers });
    }
    if ((pathname === '/api/files/upload' || pathname === '/api/images/upload') && method === 'POST') {
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const kind = pathname.startsWith('/api/images/') ? 'images' : 'files';
      const body = await readJsonBody(input, init);
      let filename = typeof body.name === 'string'
        ? body.name
        : typeof body.filename === 'string'
          ? body.filename
          : '';
      let dataBase64 = typeof body.data === 'string'
        ? body.data
        : typeof body.image === 'string'
          ? body.image
          : '';
      if (!dataBase64 && body.file instanceof Blob) {
        if (!filename && 'name' in body.file && typeof (body.file as File).name === 'string') {
          filename = (body.file as File).name;
        }
        dataBase64 = await blobToBase64(body.file);
      }
      const folder = kind === 'images' && typeof body.ch_name === 'string' ? body.ch_name : undefined;
      if (folder && !validImageFolder(folder)) return Response.json({ error: '无效的图片目录' }, { status: 400 });
      if (kind === 'images' && filename && typeof body.format === 'string' && /^\.?(png|jpe?g|webp|gif)$/i.test(body.format)) {
        filename = filename.replace(/\.[^./\\]+$/, '') + '.' + body.format.replace(/^\./, '');
      }
      if (!filename) {
        const format = typeof body.format === 'string' ? body.format.replace(/^\./, '') : (kind === 'images' ? 'png' : 'bin');
        filename = `upload-${Date.now()}.${format}`;
      }
      const res = await callAppTool(app, 'story_app_st_media', {
        action: 'upload',
        kind,
        ...(folder ? { folder } : {}),
        filename,
        dataBase64,
      });
      const sc = (res?.structuredContent ?? {}) as { ok?: boolean; path?: string };
      if (res?.isError || !sc.ok) {
        return Response.json({ error: '文件上传失败' }, { status: 500 });
      }
      return Response.json({ path: sc.path ?? '' });
    }
    if ((pathname === '/api/files/delete' || pathname === '/api/images/delete') && method === 'POST') {
      const app = deps.getApp();
      if (!app) return Response.json({ error: '侧栏未连接' }, { status: 503 });
      const kind = pathname.startsWith('/api/images/') ? 'images' : 'files';
      const body = await readJsonBody(input, init);
      const rawPath = String(body.path ?? body.filename ?? body.name ?? '').trim();
      if (!rawPath) return Response.json({ ok: true, deleted: false });
      const imagePath = kind === 'images' && /^\/?user\/(?:media\/)?images\/(.*)$/.exec(rawPath);
      const file = imagePath ? parseMediaName(imagePath[1], true) : { filename: rawPath };
      if (!file) return Response.json({ error: '非法图片路径' }, { status: 400 });
      const res = await callAppTool(app, 'story_app_st_media', {
        action: 'delete',
        kind,
        ...file,
      });
      const sc = (res?.structuredContent ?? {}) as { ok?: boolean; deleted?: boolean };
      return Response.json({ ok: Boolean(sc.ok), deleted: Boolean(sc.deleted) });
    }

    // 5. Graceful compatibility responses for ST server-only plugin/extension & settings endpoints
    if (pathname === '/api/extensions/version') {
      return Response.json({
        currentBranchName: 'main',
        currentCommitHash: 'tavern-in-agy',
        isUpToDate: true,
        remoteUrl: '',
      });
    }
    if (pathname === '/api/settings/get' && method === 'POST') {
      const extSettings = deps.getExtensionSettings?.() ?? (typeof window !== 'undefined'
        ? ((window as unknown as { extension_settings?: Record<string, unknown> }).extension_settings ?? {})
        : {});
      return Response.json({
        settings: JSON.stringify({ extension_settings: extSettings }),
        world_names: deps.getWorldbookNames ? deps.getWorldbookNames() : [],
        openai_setting_names: deps.getPresetNames ? deps.getPresetNames() : [],
        enable_extensions: true,
      });
    }
    if (pathname === '/api/settings/save' && method === 'POST') {
      const body = await readJsonBody(input, init);
      signal?.throwIfAborted();
      return saveStSettings(deps, body);
    }
    if (pathname === '/api/extensions/update' || pathname.startsWith('/api/plugins/') || pathname === '/api/characters/import' || pathname === '/api/characters/delete') {
      return Response.json({
        ok: false,
        unsupported: true,
        isUpToDate: true,
        message: `TavernInAGY 暂未开放原生 SillyTavern 服务端接口 ${pathname}`,
      });
    }

    return original(input, init);
  };
}

export interface AutoCardUpdaterBridgeDeps {
  getApp: () => AppRpcClient | null;
  getCachedTables: () => Array<{ uid: string; name: string; content: string[][]; enable?: boolean }> | null;
  onRefreshTableDb?: () => void;
}

/**
 * Provides a shujuku/ACU-compatible `window.AutoCardUpdaterAPI` bridge backed by
 * TavernInAGY's built-in TableDB when the remote shujuku userscript is not active.
 * Scripts that install the real shujuku runtime can freely replace `window.AutoCardUpdaterAPI`.
 */
export function createAutoCardUpdaterBridge(deps: AutoCardUpdaterBridgeDeps) {
  let cachedExportJson: Record<string, unknown> = {};

  async function fetchFreshExport(): Promise<Record<string, unknown>> {
    const app = deps.getApp();
    if (!app) return cachedExportJson;
    try {
      const res = await callAppTool(app, 'story_app_export_table_db', { includeDataRows: true });
      const sc = (res?.structuredContent ?? {}) as { jsonText?: string };
      if (!res?.isError && typeof sc.jsonText === 'string' && sc.jsonText.trim()) {
        const parsed = JSON.parse(sc.jsonText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          cachedExportJson = parsed as Record<string, unknown>;
        }
      }
    } catch {
      // fall back to cached snapshot
    }
    return cachedExportJson;
  }

  function buildSyncSnapshot(): Record<string, unknown> {
    const sheets = deps.getCachedTables();
    // null 表示宿主尚未提供快照，空数组则明确表示当前档没有表，不能沿用上一档。
    if (!sheets) return cachedExportJson;
    if (sheets.length === 0) {
      cachedExportJson = {};
      return cachedExportJson;
    }
    const out: Record<string, unknown> = {};
    for (const s of sheets) {
      out[s.uid] = {
        uid: s.uid,
        name: s.name,
        enable: s.enable !== false,
        content: s.content,
      };
    }
    out.mate = { type: 'chatSheets', version: 1 };
    cachedExportJson = out;
    return out;
  }

  return {
    __tavernInAgyBridge: true,
    version: 'tavern-in-agy-tabledb-bridge',
    isReady: () => true,
    exportTableAsJson: () => buildSyncSnapshot(),
    exportTableAsJsonAsync: () => fetchFreshExport(),
    getTableData: () => buildSyncSnapshot(),
    getAllTables: () => {
      const snap = buildSyncSnapshot();
      return Object.values(snap).filter(
        (v): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && 'content' in (v as Record<string, unknown>)),
      );
    },
    getTableByName: (name: string) => {
      const needle = String(name || '').trim();
      const snap = buildSyncSnapshot();
      return (
        Object.values(snap).find(
          (v): v is Record<string, unknown> =>
            Boolean(v && typeof v === 'object' && (v as Record<string, unknown>).name === needle),
        ) ?? null
      );
    },
    importTableFromJson: async (json: unknown) => {
      const app = deps.getApp();
      if (!app) return false;
      const jsonText = typeof json === 'string' ? json : JSON.stringify(json);
      const res = await callAppTool(app, 'story_app_import_table_db_template', { jsonText, templateName: 'ACU Bridge Import' });
      if (!res?.isError) deps.onRefreshTableDb?.();
      return !res?.isError;
    },
    refresh: () => {
      deps.onRefreshTableDb?.();
      return fetchFreshExport();
    },
  };
}
