/// <reference types="vite/client" />
import jquerySource from 'jquery/dist/jquery.min.js?raw';
import jqueryLicense from 'jquery/LICENSE.txt?raw';
import { hasExtensionCapture, trackExtensionEffect } from './extension-effects';

// 共享面板和每个 iframe 的生命周期不同。卸载卡片只清理自己的挂载，保留宿主 jQuery 和其他卡片的监听。

const licensedJQuery = '/*' + jqueryLicense + '*/\n' + jquerySource;

interface HostTextareaValHook {
  get?: (elem: HTMLTextAreaElement) => unknown;
  set?: (elem: HTMLTextAreaElement, value: unknown) => unknown;
  __tavernOrigValHook?: HostTextareaValHook;
}

interface HostJQueryLike {
  (obj: Window | Document): { off(events?: string): void };
  noConflict(deep: boolean): void;
  valHooks?: {
    textarea?: HostTextareaValHook;
  };
  __tavernHostOwned?: boolean;
  __tavernComposerValHookInstalled?: boolean;
}

interface HostMutationObserverLike {
  prototype?: {
    observe?: (target: Node, options?: MutationObserverInit) => void;
    __tavernObserveProxyUnwrapInstalled?: boolean;
  };
}

function installComposerValHookOnJQuery(jquery: HostJQueryLike | undefined): void {
  if (!jquery || typeof jquery !== 'function' || !jquery.valHooks || jquery.__tavernComposerValHookInstalled) {
    return;
  }
  const curHook = jquery.valHooks.textarea;
  const prevHook = curHook && '__tavernOrigValHook' in curHook ? curHook.__tavernOrigValHook : curHook;
  const prevSet = prevHook && typeof prevHook.set === 'function' ? prevHook.set : null;
  jquery.valHooks.textarea = {
    ...prevHook,
    set(elem: HTMLTextAreaElement, value: unknown) {
      if (!elem || elem.id !== 'send_textarea') {
        return prevSet ? prevSet.call(this, elem, value) : undefined;
      }
      const res = prevSet ? prevSet.call(this, elem, value) : undefined;
      if (res === undefined) {
        elem.value = value == null ? '' : String(value);
      }
      if (typeof elem.dispatchEvent === 'function') {
        try {
          const EventCtor = elem.ownerDocument?.defaultView?.Event ?? Event;
          elem.dispatchEvent(new EventCtor('input', { bubbles: true }));
        } catch {
          // ignore dispatch error in mock environments
        }
      }
      return elem;
    },
  };
  Object.defineProperty(jquery, '__tavernComposerValHookInstalled', {
    value: true,
    configurable: true,
  });
}

function installMutationObserverProxyUnwrapOnHost(mo: HostMutationObserverLike | undefined): void {
  const proto = mo?.prototype;
  if (!proto || typeof proto.observe !== 'function' || proto.__tavernObserveProxyUnwrapInstalled) {
    return;
  }
  const curObserve = proto.observe as ((target: Node, options?: MutationObserverInit) => void) & {
    __tavernOrigObserve?: (target: Node, options?: MutationObserverInit) => void;
  };
  const origObserve = typeof curObserve.__tavernOrigObserve === 'function' ? curObserve.__tavernOrigObserve : curObserve;
  proto.observe = function (this: MutationObserver, targetNode: Node, options?: MutationObserverInit) {
    const raw =
      targetNode &&
      (typeof targetNode === 'object' || typeof targetNode === 'function') &&
      '__tavernRawTarget' in targetNode
        ? ((targetNode as unknown as { __tavernRawTarget?: Node }).__tavernRawTarget ?? targetNode)
        : targetNode;
    return origObserve.call(this, raw, options);
  };
  try {
    Object.defineProperty(proto, '__tavernObserveProxyUnwrapInstalled', {
      value: true,
      configurable: true,
    });
  } catch {
    // ignore non-extensible prototype
  }
}

function createHostMemoryStorage(): Storage {
  const memStore = new Map<string, string>();
  return {
    getItem(k: string) {
      return memStore.has(String(k)) ? (memStore.get(String(k)) ?? null) : null;
    },
    setItem(k: string, v: string) {
      memStore.set(String(k), String(v));
    },
    removeItem(k: string) {
      memStore.delete(String(k));
    },
    clear() {
      memStore.clear();
    },
    key(i: number) {
      return Array.from(memStore.keys())[i] ?? null;
    },
    get length() {
      return memStore.size;
    },
  };
}

function ensureHostMemoryStorage(targetHost: Record<string, unknown>): Storage {
  if (!targetHost.__TAVERN_MEM_LOCAL_STORAGE__) {
    Object.defineProperty(targetHost, '__TAVERN_MEM_LOCAL_STORAGE__', {
      value: createHostMemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
  return targetHost.__TAVERN_MEM_LOCAL_STORAGE__ as Storage;
}

function ensureHostSharedGlobals(targetHost: Record<string, unknown>): {
  sharedGlobals: Map<string, unknown>;
  sharedPendingGlobals: Map<string, { promise: Promise<unknown>; resolve: (val: unknown) => void; waiters?: number }>;
} {
  if (!(targetHost.__TAVERN_SHARED_GLOBALS__ instanceof Map)) {
    Object.defineProperty(targetHost, '__TAVERN_SHARED_GLOBALS__', {
      value: new Map<string, unknown>(),
      configurable: true,
      writable: true,
    });
  }
  if (!(targetHost.__TAVERN_PENDING_GLOBALS__ instanceof Map)) {
    Object.defineProperty(targetHost, '__TAVERN_PENDING_GLOBALS__', {
      value: new Map<string, { promise: Promise<unknown>; resolve: (val: unknown) => void; waiters?: number }>(),
      configurable: true,
      writable: true,
    });
  }
  return {
    sharedGlobals: targetHost.__TAVERN_SHARED_GLOBALS__ as Map<string, unknown>,
    sharedPendingGlobals: targetHost.__TAVERN_PENDING_GLOBALS__ as Map<
      string,
      { promise: Promise<unknown>; resolve: (val: unknown) => void; waiters?: number }
    >,
  };
}

function attachHostRuntimeHelpers(host: Record<string, unknown>): () => void {
  const entries: Array<[string, unknown]> = [
    ['__tavernEnsureComposerValHook', installComposerValHookOnJQuery],
    ['__tavernEnsureMutationObserverProxyUnwrap', installMutationObserverProxyUnwrapOnHost],
    ['__tavernEnsureMemLocalStorage', ensureHostMemoryStorage],
    ['__tavernEnsureSharedGlobals', ensureHostSharedGlobals],
  ];
  const installed: Array<[string, unknown]> = [];
  for (const [key, fn] of entries) {
    if (typeof host[key] === 'function') continue;
    try {
      Object.defineProperty(host, key, {
        value: fn,
        configurable: true,
        writable: true,
      });
      installed.push([key, fn]);
    } catch {
      // ignore non-extensible host mock
    }
  }
  return () => {
    for (const [key, fn] of installed) {
      if (host[key] === fn) {
        try {
          delete host[key];
        } catch {
          // ignore non-configurable mock property
        }
      }
    }
  };
}

/**
 * Ensure bundled jQuery is available on the host panel window so same-origin
 * regex/card widgets without helper scripts can still run parent.$('#send_textarea').
 */
export function ensureHostJQuery(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const host = window as unknown as Record<string, unknown>;
  attachHostRuntimeHelpers(host);
  installMutationObserverProxyUnwrapOnHost(host.MutationObserver as HostMutationObserverLike | undefined);
  if ('$' in host || 'jQuery' in host) {
    const existing = host.jQuery as HostJQueryLike | undefined;
    if (typeof existing === 'function' && existing.__tavernHostOwned) {
      installComposerValHookOnJQuery(existing);
    }
    return;
  }
  const script = document.createElement('script');
  script.textContent = licensedJQuery;
  document.head.appendChild(script);
  script.remove();
  const jquery = host.jQuery as HostJQueryLike | undefined;
  if (typeof jquery === 'function') {
    Object.defineProperty(jquery, '__tavernHostOwned', { value: true, configurable: true });
    installComposerValHookOnJQuery(jquery);
  }
}

// 扩展可以在启动时绑定世界书方法。每次新调用只使用当前窗口的缓存，已开始的操作仍留在原窗口。
// 只转发同卡、明确指定书名的条目操作，不能把旧聊天的消息、变量或默认书写入新档。
const bookEntryMethods = new Set([
  'getWorldbook', 'replaceWorldbook', 'updateWorldbookWith', 'createWorldbookEntries', 'deleteWorldbookEntries',
  'getLorebookEntries', 'setLorebookEntries', 'createLorebookEntries', 'deleteLorebookEntries',
]);

/** Only installed for a trusted helper stage. Never replace a host-owned library. */
export function installPanelBridge(frame: HTMLIFrameElement, currentFrame?: () => HTMLIFrameElement | null) {
  const host = window as unknown as Record<string, unknown>;
  const cleanup: (() => void)[] = [];
  cleanup.push(attachHostRuntimeHelpers(host));
  installMutationObserverProxyUnwrapOnHost(host.MutationObserver as HostMutationObserverLike | undefined);
  let trackedChildWin: Window | null = frame.contentWindow;
  if (typeof frame.addEventListener === 'function' && typeof frame.removeEventListener === 'function') {
    const onLoad = () => {
      if (frame.contentWindow) trackedChildWin = frame.contentWindow;
    };
    frame.addEventListener('load', onLoad);
    cleanup.push(() => frame.removeEventListener('load', onLoad));
  }
  cleanup.push(() => {
    try {
      const childWin = (frame.contentWindow ?? trackedChildWin) as (Window & {
        __tavernPagehideDispatched?: boolean;
        __tavernRunStageCleanup?: () => void;
        __TAVERN_SCRIPT_REGISTRY__?: { keys?: () => Iterable<unknown> };
        Event?: typeof Event;
      }) | null;
      if (!childWin) return;
      if (typeof childWin.dispatchEvent === 'function') {
        if (!childWin.__tavernPagehideDispatched) {
          childWin.__tavernPagehideDispatched = true;
          try {
            const EventCtor = childWin.Event ?? Event;
            childWin.dispatchEvent(new EventCtor('pagehide'));
          } catch {
            // ignore cross-origin or closed frame
          }
        }
        try {
          const hostJq = host.jQuery as ((target: unknown) => { off?: (ev?: string) => void }) | undefined;
          if (typeof hostJq === 'function') {
            hostJq(childWin)?.off?.();
            if (childWin.document) hostJq(childWin.document)?.off?.();
          }
        } catch {
          // ignore host jQuery detach failure
        }
      }
      try {
        childWin.__tavernRunStageCleanup?.();
      } catch {
        // ignore cross-origin or closed frame
      }
      const registry = childWin.__TAVERN_SCRIPT_REGISTRY__;
      if (registry && typeof registry.keys === 'function' && typeof document !== 'undefined' && document.head && typeof document.head.querySelectorAll === 'function') {
        const ids = new Set(Array.from(registry.keys(), (k) => String(k)));
        if (ids.size > 0) {
          for (const node of Array.from(document.head.querySelectorAll('div[script_id]'))) {
            const sid = node.getAttribute('script_id');
            if (sid !== null && ids.has(sid)) node.remove();
          }
        }
      }
    } catch {
      // ignore detached or cross-origin iframe
    }
  });
  if (!('$' in host) && !('jQuery' in host)) {
    const script = document.createElement('script');
    script.textContent = licensedJQuery;
    document.head.appendChild(script);
    script.remove();
    const jquery = host.jQuery as HostJQueryLike | undefined;
    if (typeof jquery === 'function') {
      installComposerValHookOnJQuery(jquery);
      cleanup.push(() => {
        // Only detach listeners from the private jQuery instance installed for this stage.
        jquery(window).off();
        jquery(document).off();
        jquery.noConflict(true);
        // noConflict restores undefined, but a later mount checks property ownership.
        for (const key of ['$', 'jQuery']) if (host[key] === undefined) delete host[key];
      });
    }
  } else {
    const existing = host.jQuery as HostJQueryLike | undefined;
    if (typeof existing === 'function' && existing.__tavernHostOwned) {
      installComposerValHookOnJQuery(existing);
      cleanup.push(() => {
        // Only detach namespaced listeners registered by card stages so managed ST extensions keep theirs intact.
        existing(window).off('.tavernCardStage');
        existing(document).off('.tavernCardStage');
      });
    }
  }
  // 宿主扩展可以借用当前助手的 injectPrompts。切卡后不能让清理句柄继续持有旧 iframe。
  const promptReleases = new Set<() => void>();
  cleanup.push(() => { for (const release of promptReleases) release(); promptReleases.clear(); });
  function trackedInject(inject: Function) {
    return function (this: unknown, ...args: unknown[]) {
      const handle = inject.apply(this, args);
      if (typeof handle?.releaseManaged === 'function' && !disposed && hasExtensionCapture()) {
        const release = trackExtensionEffect(() => {
          promptReleases.delete(release);
          handle.releaseManaged();
        });
        promptReleases.add(release);
      }
      return handle;
    };
  }
  // 扩展也可能在初始化回调结束后才保存 API。每个助手对象只创建一个视图，
  // 同一方法重复读取时保持引用不变。卡片自己的 iframe 仍使用原始 API。
  const helperViews = new WeakMap<object, object>();
  function helperView(api: object) {
    const previous = helperViews.get(api);
    if (previous) return previous;
    const methods = new Map<string, { original: Function; invoke: Function }>();
    const view = new Proxy(api, {
      get(target, key, receiver) {
        const member = Reflect.get(target, key, receiver);
        if (typeof member !== 'function') return member;
        if (key === 'injectPrompts' && hasExtensionCapture()) return trackedInject(member);
        if (!currentFrame || typeof key !== 'string' || !bookEntryMethods.has(key)) return member;
        const cached = methods.get(key);
        if (cached && cached.original === member) return cached.invoke;
        const invoke = (...args: unknown[]) => {
          const active = currentFrame();
          if (active === frame) return member.apply(target, args);
          if (!active || typeof args[0] !== 'string' || !args[0].trim()) {
            return Promise.reject(new Error('世界书操作的原窗口已关闭'));
          }
          const child = active.contentWindow as (Window & { TavernHelper?: Record<string, unknown> }) | null;
          const call = child?.TavernHelper?.[key];
          if (typeof call !== 'function') return Promise.reject(new Error('当前世界书接口尚未就绪'));
          return call.apply(child?.TavernHelper, args);
        };
        methods.set(key, { original: member, invoke });
        return invoke;
      },
    });
    helperViews.set(api, view);
    return view;
  }
  // EjsTemplate 由 App 持有。切档重建 iframe 时抢先安装只读 getter 会阻止宿主更新。
  for (const name of [
    'Mvu', 'z', '_', 'YAML',
    'TavernHelper', 'registerMvuSchema', 'registerVariableSchema', 'initializeGlobal', 'waitGlobalInitialized',
    'errorCatched', 'tavern_events', 'iframe_events', 'regex_placement', 'toastr',
    'triggerSlash', 'getVariables', 'getAllVariables', 'getVariable', 'replaceVariables',
    'insertVariables', 'insertOrAssignVariables', 'deleteVariable', 'updateVariablesWith', 'getChatMessages',
    'setChatMessages', 'refreshOneMessage', 'createChatMessages', 'deleteChatMessages', 'rotateChatMessages', 'getCurrentMessageId',
    'getLastMessageId', 'substitudeMacros', 'substituteMacros', 'eventOn', 'eventOnButton',
    'eventOnce', 'eventEmit', 'eventEmitAndWait', 'eventMakeLast', 'eventMakeFirst',
    'eventRemoveListener', 'eventClearEvent', 'eventClearListener', 'eventClearAll', 'injectPrompts',
    'uninjectPrompts', 'generate', 'generateRaw', 'formatAsTavernRegexedString', 'getWorldbookNames',
    'getCharWorldbookNames', 'getCharLorebooks', 'getCurrentCharPrimaryLorebook', 'getLorebookSettings', 'getTavernHelperVersion', 'getTavernVersion',
    'isVersionLessThan', 'POPUP_TYPE', 'POPUP_RESULT', 'callGenericPopup',
    'registerMacroLike', 'unregisterMacroLike',
    'getWorldbook', 'replaceWorldbook', 'updateWorldbookWith', 'createWorldbookEntries', 'deleteWorldbookEntries',
    'createWorldbook', 'deleteWorldbook', 'rebindCharWorldbooks', 'createLorebook', 'deleteLorebook', 'setCurrentCharLorebooks',
    'getGlobalWorldbookNames', 'rebindGlobalWorldbooks', 'getChatWorldbookName', 'rebindChatWorldbook', 'getOrCreateChatWorldbook',
    'setLorebookSettings', 'stopGenerationById', 'stopAllGeneration', 'saveChat', 'saveChatConditional',
    'executeSlashCommandsWithOptions', 'getScriptId', 'getScriptName', 'getScriptInfo', 'replaceScriptInfo',
    'getButtonEvent', 'getScriptButtons', 'replaceScriptButtons', 'appendInexistentScriptButtons', 'updateScriptButtonsWith', 'getIframeName',
    'isCharacterTavernRegexesEnabled', 'getTavernRegexes', 'replaceTavernRegexes', 'updateTavernRegexesWith',
    'getPresetNames', 'getLoadedPresetName', 'getPreset', 'replacePreset', 'updatePresetWith',
    'createPreset', 'createOrReplacePreset', 'loadPreset', 'deletePreset', 'renamePreset',
    'getCurrentCharacterName', 'getCharData',
  ]) {
    if (name in host) continue;
    const get = () => {
      const child = frame.contentWindow as unknown as Record<string, unknown> | null;
      const value = child?.[name] ?? (child?.TavernHelper as Record<string, unknown> | undefined)?.[name];
      if (name === 'injectPrompts' && typeof value === 'function' && hasExtensionCapture()) return trackedInject(value);
      if (name === 'TavernHelper' && value && typeof value === 'object' && (currentFrame || hasExtensionCapture())) {
        return helperView(value);
      }
      return value;
    };
    Object.defineProperty(host, name, { configurable: true, get });
    cleanup.push(() => {
      if (Object.getOwnPropertyDescriptor(host, name)?.get === get) delete host[name];
    });
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    cleanup.forEach(dispose => dispose());
    trackedChildWin = null;
  };
}

export function sandboxJQueryScript(opaque: boolean): string {
  // The Node-side DOM fixture uses the lightweight shim. In a browser every
  // library installation runs in the child document, before its card scripts.
  if (typeof window === 'undefined') return '';
  if (opaque) {
    // Opaque prose frames cannot read their parent or load a parent blob URL.
    return '<script>' + licensedJQuery.replace(/<\/script(?=[\s/>])/gi, '<\\/script') + '</script>';
  }
  const host = window as Window & { __TAVERN_JQUERY_SOURCE__?: string };
  host.__TAVERN_JQUERY_SOURCE__ = licensedJQuery;
  return `<script>(function(){
    const library = document.createElement('script');
    library.textContent = window.parent.__TAVERN_JQUERY_SOURCE__;
    document.head.appendChild(library);
    library.remove();
  })();</script>`;
}
