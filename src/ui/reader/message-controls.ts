import { sanitizeStaticHtml, type FloorSegment } from '../../core/regex-engine';

// The card's runtime delegates clicks and observes state changes on #chat.
// For its script-free message controls ST prefixes classes with "custom-".
// Keep documents, scripts, forms and unrelated card layouts in their frame.
const root = /^(?:qx[dec]?|amr|amy|llc)$/;
const prefix = /\.(qx[dec]?|amr|amy|llc|s[3-6]|open-hunt|open-shop|end)(?=[-\s.#:,>[){]|$)/g;
const tags = new Set('DIV SPAN B BR SMALL S P IMG DETAILS SUMMARY STYLE'.split(' '));
const attributes = new Set('class title alt src loading decoding referrerpolicy'.split(' '));

// These sibling scenes reuse the same replay switch, animation and colour
// selectors. Keep each complete, script-free scene in its own stylesheet realm.
export function prepareMessageSegment(segment: FloorSegment): FloorSegment[] {
  if (segment.kind === 'widget' && !/<(?:script|html|body|iframe)\b/i.test(segment.html) &&
      /class="revue-/.test(segment.html)) {
    const scenes = segment.html.split(/(?<=<\/style>)\s*(?=<div class="(?:revue-battle-container|revue-card|revue-ultimate-mech|opera-card)")/i);
    if (scenes.length > 1 && scenes.every(s => /<\/div>\s*<style>[\s\S]+<\/style>\s*$/i.test(s))) {
      return scenes.map(html => ({ kind: 'widget', html }));
    }
  }
  return [messageControls(segment)];
}

function messageControls(segment: FloorSegment): FloorSegment {
  if ((segment.kind !== 'widget' && segment.kind !== 'html') || typeof document === 'undefined') return segment;
  const html = segment.html;
  if (!/<div\s+class=["'](?:qx[dec]?|amr|amy|llc)[\s"']/.test(html) ||
      /<(?:script|link|iframe|html|body|object|form)\b|\son[a-z]+\s*=/i.test(html)) return segment;

  const template = document.createElement('template');
  template.innerHTML = sanitizeStaticHtml(html);
  const fragment = template.content;
  if (!fragment.firstElementChild || Array.from(fragment.children).some(el =>
    el.tagName !== 'STYLE' && !root.test(el.classList[0] ?? ''))) return segment;
  for (const el of fragment.querySelectorAll('*')) {
    if (!tags.has(el.tagName) || el.getAttributeNames().some(n => !attributes.has(n))) return segment;
    if (el.hasAttribute('src') && (el.tagName !== 'IMG' || !/^https:\/\//i.test(el.getAttribute('src')!))) return segment;
    if (el.tagName === 'STYLE') {
      const css = el.textContent ?? '';
      if (/@(?!media\b|keyframes\b)|position\s*:\s*fixed|<\/style/i.test(css)) return segment;
      // CSS @scope also prevents the card's generic selectors from reaching
      // host controls. Names added by the runtime use the same prefix.
      const scoped = '@scope (.tavern-message-controls) {' + css.replace(prefix, '.custom-$1') + '}';
      // A stray closing brace must not let a second rule escape to the reader.
      // Keep the original frame on older browsers that cannot parse @scope.
      if (typeof CSSStyleSheet === 'undefined' || !CSSStyleSheet.prototype.replaceSync) return segment;
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(scoped);
      if (sheet.cssRules.length !== 1 || !sheet.cssRules[0].cssText.startsWith('@scope ')) return segment;
      el.textContent = scoped;
    } else if (el.classList.length) {
      el.className = Array.from(el.classList, name => 'custom-' + name).join(' ');
    }
  }
  return {kind:'html', html:'<div class="tavern-message-controls">' + template.innerHTML + '</div>'};
}

// Some remote templates contain Markdown autolinks in CSS and HTML URL
// attributes, including inside a data: SVG. Only unwrap identical URLs.
export function normalizeCardAssets(html: string) {
  if (!html.includes('[http') && !html.includes('Zcool+KuaiLe')) return html;
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<(?:link|img)\b[^>]*>/gi, part => {
    if (/^<script\b/i.test(part)) return part;
    return part.replace(/\[(https?:\/\/[^\]\s<>]{1,2000})\]\(\1\)/gi, '$1')
      .replace(/(fonts\.googleapis\.com\/css2?\?family=)Zcool\+KuaiLe/g, '$1ZCOOL+KuaiLe');
  });
}
