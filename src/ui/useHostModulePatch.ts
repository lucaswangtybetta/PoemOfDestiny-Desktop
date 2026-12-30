import { installIconFonts } from './compat/icon-fonts';
import { installCorePanels } from './reader/core-panels';
import localforage from 'localforage';
import { useLayoutEffect } from 'react';
import { rewriteStInternalModuleScript } from './st-api-proxy';
import type { ExtensionResources } from './compat/extension-resources';

export function useHostModulePatch(hostDomModulePatchEnabled: boolean, resources?: ExtensionResources) {
  useLayoutEffect(installIconFonts, []);
  useLayoutEffect(installCorePanels, []);

  useLayoutEffect(() => {
    if (!hostDomModulePatchEnabled) return;

    const releaseResources = resources?.install();
    const host = window as Window & { localforage?: typeof localforage };
    const attachStorage = resources && !('localforage' in host);
    if (attachStorage) host.localforage = localforage;
    // 有的模块先挂空标签，再填写源码。只保护该标签，保留脚本自己定义的属性。
    let active = true;
    const fields = ['textContent', 'text', 'innerHTML'] as const;
    const guarded = new Set<WeakRef<HTMLScriptElement>>();
    const installed = new WeakSet<object>();
    const guardDeferredScriptText = (el: HTMLScriptElement) => {
      if (!Object.isExtensible(el) || fields.every(key => Object.hasOwn(el, key))) return;
      guarded.add(new WeakRef(el));
      for (const key of fields) {
        if (Object.hasOwn(el, key)) continue;
        const proto = key === 'text' ? HTMLScriptElement.prototype : key === 'innerHTML' ? Element.prototype : Node.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, key);
        if (!desc?.get || !desc.set) continue;
        const set = (value: unknown) => {
          if (active && typeof value === 'string' && !el.hasAttribute('src') &&
              el.type.trim().toLowerCase() === 'module' && el.dataset.tavernManagedExtModule !== '1') {
            value = rewriteStInternalModuleScript(value) ?? value;
          }
          desc.set!.call(el, value);
        };
        installed.add(set);
        Object.defineProperty(el, key, { configurable: true, get: desc.get, set });
      }
    };
    const prepare = (parent: Node, node: Node): void => {
      // 离线文档和暂存容器尚不会执行脚本。提前剥掉 src 会导致真正挂载时漏发 load。
      if (!active || (parent !== document && parent.ownerDocument !== document)) return;
      // 例外是 ShadowRoot，挂载宿主元素时 querySelectorAll 不会再走进它。
      if (!parent.isConnected && !(parent.getRootNode() instanceof ShadowRoot)) return;
      resources?.prepare(node);
      const patchOne = (el: HTMLScriptElement) => {
        if (!(el instanceof HTMLScriptElement) || el.dataset.tavernManagedExtModule === '1' || el.hasAttribute('src')) return;
        const typeAttr = el.type.trim().toLowerCase();
        if (typeAttr && typeAttr !== 'module') return;
        const raw = el.textContent || el.text || '';
        if (!raw) {
          guardDeferredScriptText(el);
          return;
        }
        if (typeAttr !== 'module') return;
        const patched = rewriteStInternalModuleScript(raw);
        if (patched !== null) {
          el.textContent = patched;
        }
      };
      if (node.nodeName === 'SCRIPT') {
        patchOne(node as HTMLScriptElement);
        return;
      }
      if ((node.nodeType === 1 || node.nodeType === 11) && 'querySelectorAll' in node) {
        const scripts = (node as ParentNode).querySelectorAll('script');
        scripts.forEach((s) => patchOne(s as HTMLScriptElement));
      }
    };
    const origAppendChild = Node.prototype.appendChild;
    const origInsertBefore = Node.prototype.insertBefore;
    const origElementAppend = Element.prototype.append;
    const origElementPrepend = Element.prototype.prepend;
    const appendChild = Node.prototype.appendChild = function patchedAppendChild<T extends Node>(newChild: T): T {
      prepare(this, newChild);
      return origAppendChild.call(this, newChild) as T;
    };
    const insertBefore = Node.prototype.insertBefore = function patchedInsertBefore<T extends Node>(
      newNode: T,
      referenceNode: Node | null,
    ): T {
      prepare(this, newNode);
      return origInsertBefore.call(this, newNode, referenceNode) as T;
    };
    const append = Element.prototype.append = function patchedElementAppend(...nodes: (Node | string)[]): void {
      for (const n of nodes) {
        if (n instanceof Node) prepare(this, n);
      }
      return origElementAppend.apply(this, nodes);
    };
    const prepend = Element.prototype.prepend = function patchedElementPrepend(...nodes: (Node | string)[]): void {
      for (const n of nodes) {
        if (n instanceof Node) prepare(this, n);
      }
      return origElementPrepend.apply(this, nodes);
    };

    // ShadowRoot.append 插入的经典脚本也需要同步准备。模板中的图片和样式由 observer 处理。
    const original = ShadowRoot.prototype.append;
    const own = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'append');
    const appendShadow = function (this: ShadowRoot, ...nodes: (Node | string)[]) {
      for (const node of nodes) if (node instanceof Node) prepare(this, node);
      original.apply(this, nodes);
    };
    if (resources) ShadowRoot.prototype.append = appendShadow;

    return () => {
      active = false;
      if (ShadowRoot.prototype.append === appendShadow) {
        if (own) Object.defineProperty(ShadowRoot.prototype, 'append', own);
        else Reflect.deleteProperty(ShadowRoot.prototype, 'append');
      }
      for (const ref of guarded) {
        const el = ref.deref();
        if (!el) continue;
        for (const key of fields) {
          const setter = Object.getOwnPropertyDescriptor(el, key)?.set;
          if (setter && installed.has(setter)) Reflect.deleteProperty(el, key);
        }
      }
      guarded.clear();
      if (attachStorage && host.localforage === localforage) delete host.localforage;
      releaseResources?.();
      if (Node.prototype.appendChild === appendChild) Node.prototype.appendChild = origAppendChild;
      if (Node.prototype.insertBefore === insertBefore) Node.prototype.insertBefore = origInsertBefore;
      if (Element.prototype.append === append) Element.prototype.append = origElementAppend;
      if (Element.prototype.prepend === prepend) Element.prototype.prepend = origElementPrepend;
    };
  }, [hostDomModulePatchEnabled, resources]);
}
