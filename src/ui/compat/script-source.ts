import vue from 'vue/dist/vue.global.prod.js?raw';
import vueRouter from 'vue-router/dist/vue-router.global.prod.js?raw';
import { deferOpeningMusic } from './opening-player';

// Chromium makes window.top non-configurable. This function is also serialized for scripts
// installed later by jQuery DOMEval and by the per-Helper module runner.
export function rewriteTop(code: string) {
  return code.replace(/\b(?:window|globalThis|self)\.top\b/g, '(window.__tavernTop||window)');
}

export function prepareWidgetScripts(html: string, opening = false) {
  return html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, (_, start, code: string, end) => {
    if (/&amp;&amp;|&amp;amp;/i.test(code)) code = code.replace(/&amp;/gi, '&');
    return start + rewriteTop(opening ? deferOpeningMusic(code) : code) + end;
  });
}

export function buildVueTag(html: string) {
  if (!/\b(?:Vue|VueRouter|createObjectURL)\b|\.load\s*\(|\bfetch\s*\(/.test(html)) return '';
  // Remote loaders do not mention their eventual framework. Embed the global builds synchronously,
  // before the loader, even when a CDN is unavailable. Leave explicit version pins alone.
  const inline = (code: string, name: string) =>
    '<script data-tavern-lib="' + name + '">' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
  let tags = '';
  if (!/<script\b[^>]*\bsrc\s*=\s*['"][^'"]*\/vue(?:@|[./])/i.test(html)) tags += inline(vue, 'vue.global.prod.js');
  if (!/<script\b[^>]*\bsrc\s*=\s*['"][^'"]*\/vue-router(?:@|[./])/i.test(html)) tags += inline(vueRouter, 'vue-router.global.prod.js');
  return tags;
}

// DOMEval copies type, nonce and noModule itself. Operate on the final script in the target
// document, so module tags, script attributes and the complete stock jQuery 3.7.1 stay intact.
export function buildDynamicScriptBridge(opening: boolean) {
  const source = opening ? '(' + deferOpeningMusic.toString() + ')(node.text)' : 'node.text';
  return `
  const rewriteTavernTop = ${rewriteTop.toString()};
  if (document.head && typeof document.head.appendChild === 'function') {
    const append = document.head.appendChild;
    document.head.appendChild = function(node) {
      if (node && node.tagName === 'SCRIPT' && !node.src && typeof node.text === 'string') {
        const code = rewriteTavernTop(${source});
        if (code !== node.text) node.text = code;
      }
      return append.call(this, node);
    };
  }`;
}
