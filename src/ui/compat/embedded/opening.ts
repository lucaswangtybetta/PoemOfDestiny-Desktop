import json5 from 'json5';
import lodash from 'lodash';
import { klona } from 'klona';
import OpenSeadragon from 'openseadragon';

// The pinned opening template imports these packages from a public CDN.
let definitions: Record<string,string> = {};
async function prepare(data: string) {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  definitions = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

async function read(url: string, init?: RequestInit) {
  const target = new URL(url);
  const prefix = '/assets/1.2.2/frontend/assets/data/';
  const key = target.pathname.slice(prefix.length);
  if (target.origin !== 'https://cdn.poem-of-destiny.com' || !target.pathname.startsWith(prefix)
      || !Object.hasOwn(definitions, key) || (init?.method && init.method !== 'GET')) return fetch(url, init);
  // Preserve live agreement updates. No acknowledgement is stored here.
  if (key === 'agreement.json') {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(3500) });
      if (res.ok) return res;
    } catch { /* The bundled agreement remains readable offline. */ }
  }
  return new Response(definitions[key], { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
Object.assign(window, { _: lodash, __podOpening: { json5, klona, OpenSeadragon, prepare, read } });
