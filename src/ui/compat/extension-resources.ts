/// <reference types="vite/client" />
import { name as markedName, version as markedVersion } from 'marked/package.json';
import markedSource from 'marked/marked.min.js?raw';
import markedLicense from '../../../node_modules/marked/LICENSE.md?raw';
import { rewriteClassicHostImports } from './extension-rewrite';
import { trackExtensionEffect } from './extension-effects';
import { blobToBase64 } from './binary';
import { isUserImageRequest, matchManagedExtensionStaticRoute } from '../st-api-proxy';

// 固定版本的公共依赖与随包文件一样进入加载器。只响应完全一致的资源 URL。
const bundled = new Map([
  [`https://cdn.jsdelivr.net/npm/${markedName}@${markedVersion}/marked.min.js`, '/*' + markedLicense + '*/\n' + markedSource],
]);

interface Owner {
  modules: Record<string, string>;
  libraries: ReadonlyMap<string, string>;
  assets: Map<string, Promise<string>>;
  urls: Set<string>;
  styles: Set<WeakRef<HTMLStyleElement>>;
  abort: AbortController;
}

// fetch 适配无法接管浏览器自身发起的资源请求。只接管已进入激活流程的扩展目录。
export class ExtensionResources {
  private owners = new Map<string, Owner>();
  private pending = new WeakMap<Element, object>();

  readLibrary(url: string) {
    if (!bundled.has(url)) return;
    for (const owner of this.owners.values()) {
      if (owner.libraries.has(url)) return owner.libraries.get(url);
    }
  }

  register(id: string, modules: Record<string, string>) {
    const sources = Object.values(modules);
    const libraries = new Map([...bundled].filter(([url]) => sources.some(code => code.includes(url))));
    const owner: Owner = { modules, libraries, assets: new Map(), urls: new Set(), styles: new Set(), abort: new AbortController() };
    this.owners.set(id, owner);
    const dispose = () => {
      if (this.owners.get(id) === owner) this.owners.delete(id);
      if (!this.owners.size) this.pending = new WeakMap();
      owner.abort.abort();
      for (const url of owner.urls) URL.revokeObjectURL(url);
      for (const style of owner.styles) style.deref()?.remove();
    };
    return { dispose, libraries };
  }

  private resolve(raw: string) {
    if (!this.owners.size || raw.startsWith('data:') || !raw.includes('/extensions/')) return;
    const route = matchManagedExtensionStaticRoute(raw, window.location.href);
    if (!route || route.badRequest) return;
    const owner = this.owners.get(route.extId);
    if (owner) return { owner, path: route.relPath };
  }

  private asset(owner: Owner, raw: string, css = false): Promise<string> {
    const route = this.resolve(raw);
    if (route?.owner !== owner) return Promise.reject(Error('扩展资源不属于当前扩展'));
    const key = (css ? 'style:' : 'asset:') + route.path;
    const cached = owner.assets.get(key);
    if (cached) return cached;
    const { signal } = owner.abort;
    const task = (async () => {
      const response = await fetch(raw, { signal });
      const mime = response.headers.get('Content-Type') || '';
      if (!response.ok || !(css ? /^text\/css\b/i : /^(image|font)\//i).test(mime)) {
        throw new Error('无效的扩展资源 ' + raw);
      }
      if (css) return response.text();
      const blob = await response.blob();
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      owner.urls.add(url);
      return url;
    })().catch(error => { owner.assets.delete(key); throw error; });
    owner.assets.set(key, task);
    return task;
  }

  async stylesheet(id: string, file: string, text: string) {
    const owner = this.owners.get(id);
    if (!owner || !file || !/url\(|@import/i.test(text)) return text;
    const raw = '/scripts/extensions/third-party/' + id + '/' + file.replace(/^(?:\.\/|\/)+/, '');
    return this.inlineCss(owner, raw, text);
  }

  private async inlineCss(owner: Owner, raw: string, text: string, seen = new Set<string>()): Promise<string> {
    // 在原文件目录下解析相对资源，避免内联后访问宿主根目录。只展开包内的普通 @import。
    const base = new URL(raw, 'https://tavern.local/');
    const pattern = /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*)?["']?([^'"\s;)]+)["']?\s*\)?\s*;|url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)'"]+))\s*\)/gi;
    const replacements = new Map<string, string>();
    for (const [match, imported, a, b, c] of text.matchAll(pattern)) {
      const value = imported || a || b || c;
      if (!value || value.startsWith('#') || replacements.has(match)) continue;
      try {
        const url = new URL(value, base);
        const route = this.resolve(url.href);
        if (route?.owner !== owner) continue;
        if (imported) {
          replacements.set(match, '');
          if (seen.has(route.path) || seen.size >= 128) continue;
          seen.add(route.path);
          const css = await this.asset(owner, url.href, true);
          replacements.set(match, await this.inlineCss(owner, url.href, css, seen));
        } else {
          const asset = await this.asset(owner, url.href);
          replacements.set(match, 'url("' + asset + url.hash + '")');
        }
      } catch { /* 单个缺图不应阻止整张表 */ }
    }
    return text.replace(pattern, (match, imported) => {
      const value = replacements.get(match);
      // 多次导入同一文件时只展开一次，避免嵌套引用成倍放大。
      if (imported && value) replacements.set(match, '');
      return value ?? match;
    });
  }

  // 图库路径由宿主代理读取，浏览器无法直接加载。不可缓存可覆盖的用户文件。
  private prepareUserImage(el: HTMLImageElement, raw: string) {
    if (!this.owners.size || raw.startsWith('data:') || !/(?:user|characters)\//.test(raw) || !isUserImageRequest(raw, window.location.href)) return false;
    const token = {};
    this.pending.set(el, token);
    el.removeAttribute('src');
    // 用户媒体路径不含扩展 id。另一个扩展仍在运行时，也要丢弃本次发起者停用后的回执。
    const controller = new AbortController();
    const release = trackExtensionEffect(() => controller.abort());
    const current = () => !controller.signal.aborted && this.pending.get(el) === token && !el.hasAttribute('src') && this.owners.size;
    void fetch(raw, { signal: controller.signal }).then(async res => {
      if (!current()) return;
      if (!res.ok || !res.headers.get('Content-Type')?.startsWith('image/')) throw new Error('无效的图片');
      const blob = await res.blob();
      const data = await blobToBase64(blob);
      if (current()) el.setAttribute('src', 'data:' + blob.type + ';base64,' + data);
    }).catch(() => {
      if (current()) el.dispatchEvent(new Event('error'));
    }).finally(release);
    return true;
  }

  private prepareElement(el: Element) {
    const script = el instanceof HTMLScriptElement;
    const link = el instanceof HTMLLinkElement;
    if (link && !el.relList.contains('stylesheet')) return;
    const attr = link ? 'href' : 'src';
    const raw = el.getAttribute(attr);
    if (!raw) return;
    if (el instanceof HTMLImageElement && this.prepareUserImage(el, raw)) return;
    const resource = this.resolve(raw);
    if (!resource) return;
    const { owner, path } = resource;
    if (script) {
      // AGY 只允许内联脚本。保留经典脚本的全局作用域和插入顺序，不接管模块或带完整性约束的请求。
      const type = el.type.trim();
      if (el.integrity || el.noModule || !Object.hasOwn(owner.modules, path)) return;
      if (type && !/^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i.test(type)) return;
      el.removeAttribute('src');
      el.text = rewriteClassicHostImports(owner.modules[path]) + '\n//# sourceURL=tavern-ext:///' + encodeURI(path);
      queueMicrotask(() => {
        if (el.isConnected && !owner.abort.signal.aborted) el.dispatchEvent(new Event('load'));
      });
      return;
    }
    if (link && el.integrity) return;
    el.removeAttribute(attr);
    this.load(el, attr, owner, raw);
  }

  private load(el: Element, attr: string, owner: Owner, raw: string) {
    const token = {};
    this.pending.set(el, token);
    const current = () => !owner.abort.signal.aborted && this.pending.get(el) === token && !el.hasAttribute(attr);
    const link = el instanceof HTMLLinkElement;
    this.asset(owner, raw, link).then(async value => {
      if (!current()) return;
      if (!link) return el.setAttribute(attr, value);
      const css = await this.inlineCss(owner, raw, value);
      if (!current()) return;
      // 样式跟随原节点移动和移除，也适用于 ShadowRoot。WebView 不允许 blob: 样式表。
      const style = document.createElement('style');
      style.media = el.media;
      style.textContent = css;
      owner.styles.add(new WeakRef(style));
      el.appendChild(style);
      el.dispatchEvent(new Event('load'));
    }).catch(() => {
      if (current()) el.dispatchEvent(new Event('error'));
    });
  }

  prepare(node: Node) {
    if (!this.owners.size) return;
    if (node instanceof HTMLScriptElement || node instanceof HTMLImageElement || node instanceof HTMLLinkElement) {
      this.prepareElement(node);
    } else if (node instanceof Element || node instanceof DocumentFragment) {
      node.querySelectorAll('script[src],link[href],img[src]').forEach(el => this.prepareElement(el));
    }
  }

  // 脚本必须在插入前处理。模板可能直接生成头像，图库也会复用已有的 img 切换资源。
  // 这里只观察新增节点和 src 变更，不改写 innerHTML、setAttribute 或重新扫描兄弟节点。
  private observeMarkup() {
    const watch = new MutationObserver(records => {
      if (!this.owners.size) return;
      const selector = 'img[src*="user/"],img[src*="characters/"],img[src*="/extensions/"],link[href*="/extensions/"]';
      for (const record of records) {
        if (record.type === 'attributes') {
          const image = record.target;
          // 加载中会移除 src，完成后写入 data: 或 blob:。这两步都不用再次接管。
          if (!(image instanceof HTMLImageElement)) continue;
          const src = image.getAttribute('src');
          if (src && !/^(?:data|blob):/i.test(src) && image.matches(selector)) this.prepareElement(image);
          continue;
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(selector)) this.prepareElement(node);
          if (node.childElementCount) node.querySelectorAll(selector).forEach(el => this.prepareElement(el));
        }
      }
    });
    const options = { childList: true, subtree: true, attributeFilter: ['src'] };
    watch.observe(document, options);
    // 文档的 observer 看不到 Shadow DOM。只观察启用期间创建的开放根。
    const attach = Element.prototype.attachShadow;
    let active = true;
    function attachShadow(this: Element, init: ShadowRootInit) {
      const root = attach.call(this, init);
      if (active && this.ownerDocument === document && root.mode === 'open') watch.observe(root, options);
      return root;
    }
    Element.prototype.attachShadow = attachShadow;
    return () => {
      active = false;
      watch.disconnect();
      if (Element.prototype.attachShadow === attachShadow) Element.prototype.attachShadow = attach;
    };
  }

  install() {
    // new Image() 可以始终不挂入文档，必须在浏览器发出请求前识别宿主管理的路径。
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    const resources = this;
    let active = true;
    function set(this: HTMLImageElement, value: string) {
      if (!active || this.ownerDocument !== document || typeof value !== 'string') return descriptor.set!.call(this, value);
      if (resources.prepareUserImage(this, value)) return;
      const resource = resources.resolve(value);
      resources.pending.delete(this);
      if (!resource) return descriptor.set!.call(this, value);
      this.removeAttribute('src');
      resources.load(this, 'src', resource.owner, value);
    }
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...descriptor, set });
    const stop = this.observeMarkup();
    return () => {
      active = false;
      stop();
      resources.pending = new WeakMap();
      if (Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')?.set === set) {
        Object.defineProperty(HTMLImageElement.prototype, 'src', descriptor);
      }
    };
  }
}
