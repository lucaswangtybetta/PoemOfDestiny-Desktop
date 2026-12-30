import React, { useLayoutEffect, useRef } from 'react';
import type { InfoCardTag } from '../../core/story-panels';

const labels: Record<InfoCardTag, string> = {
  item_info: '物品与资产', task_info: '任务信息', scene_info: '场景信息',
};

// Only passive markup may enter the shadow tree. Parse in an inert template
// first so images, custom elements and scripts never mount in the reader.
const elements = new Set((
  'style div span section article aside header footer main figure figcaption blockquote ' +
  'h1 h2 h3 h4 h5 h6 p br hr wbr b i strong em small s u sub sup mark ins del abbr ' +
  'code pre kbd q cite ruby rt rp time details summary dl dt dd ul ol li ' +
  'table thead tbody tfoot tr th td caption col colgroup meter progress'
).split(' '));
const attributes = new Set('id class style title lang dir colspan rowspan scope open min max value aria-label'.split(' '));

function localStyle(text: string) {
  // Keep gradients, media queries and animation. Reject resource loads and
  // shadow-host selectors, including escaped identifiers and CSS comments.
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  return !/\\|:host|::slotted|@(?:import|font-face|namespace)|(?:url|image|image-set|src|paint|expression)\s*\(/i.test(css);
}

function cardContent(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const el of template.content.querySelectorAll('*')) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !elements.has(el.localName) || el.hasAttribute('is')
      || (el.localName === 'style' && !localStyle(el.textContent ?? ''))) {
      el.remove();
      continue;
    }
    for (const name of el.getAttributeNames()) {
      if (!attributes.has(name) || (name === 'style' && !localStyle(el.getAttribute(name) ?? ''))) {
        el.removeAttribute(name);
      }
    }
  }
  return template.content;
}

export function StoryInfoCard({ tag, html }: { tag: InfoCardTag; html: string }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const root = node.shadowRoot ?? node.attachShadow({ mode: 'open' });
    const base = document.createElement('style');
    base.textContent = ':host{display:flow-root} *{box-sizing:border-box} pre{white-space:pre-wrap}';
    root.replaceChildren(base, cardContent(html));
  }, [html]);
  return <div className="story-info-card" role="group" aria-label={labels[tag]} data-info-card={tag}>
    <div ref={host} />
  </div>;
}
