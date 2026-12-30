declare const __POD_ENTRIES__: Record<string, string | undefined>;
declare const __POD_FRAMES__: Record<'card' | 'helper' | 'opening' | 'vendor', string>;
declare const __POD_MAP_NAV__: Record<string,Record<string,string>>;

export const local = typeof __POD_ENTRIES__ === 'undefined' ? {} : __POD_ENTRIES__;
const pinned = (source: string) => source.includes('"key":"命定之诗","roots":["https://cdn.poem-of-destiny.com/assets/{version}"],"version":"1.2.2"')
  && source.includes('destiny:resource-root');
const entries = [
  ['frontend/home/index.html', local.home, local.homeData],
  ['frontend/custom_start/index.html', local.creator, local.creatorData],
  ['frontend/data_schema/index.js', local.schema],
  ['automation/index.js', local.automation],
  ['geography/load_compact.js', local.geography],
] as const;

function localMapProgram(text: string) {
  // Only the two pinned viewers. An opaque iframe exposes "caches" even
  // when accessing it throws; the reader owns the local image cache instead.
  return text.replace(/['"]caches['"]in window/g,'false')
    .replace(/prefixUrl:['"]https:\/\/openseadragon\.github\.io\/openseadragon\/images\/['"]/g,
      'prefixUrl:"",navImages:window.__podMapNav')
    .replace(/window\.open\((u\.value\.url|D\.url),['"]_blank['"],['"]noopener,noreferrer['"]\)/g,
      'window.__podMapOpen($1)');
}

export function embeddedSupport(panel: boolean, helper: boolean, raw: string) {
  if (typeof __POD_FRAMES__ === 'undefined') return '';
  const script = (code: string) => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
  const frame = panel ? script(helper ? __POD_FRAMES__.helper : __POD_FRAMES__.card) : '';
  const opening = !helper && raw.includes('POD_PINNED_OPENING');
  const viewer = !helper && (opening || raw.includes('STAR_ATLAS_V2')) && typeof __POD_MAP_NAV__ !== 'undefined'
    ? script('window.__podMapNav=' + JSON.stringify(__POD_MAP_NAV__) +
      ';window.__podMapProgram=' + localMapProgram.toString() + ';') : '';
  const vendor = panel && (helper || raw.includes('STAR_ATLAS_V2') || /\b(?:z|YAML)\./.test(raw))
    ? script(__POD_FRAMES__.vendor) : '';
  return vendor + frame + viewer + (opening ? script(__POD_FRAMES__.opening) : '');
}

// Keep the original loader for other cards, explicitly selected resource
// versions and old browsers. Never rewrite stored regexes or helper sources.
export function withLocalEntry(source: string, helper: boolean) {
  if (typeof __POD_FRAMES__ === 'undefined' || !pinned(source)) return source;
  for (const [name, asset, definitions] of entries) {
    if (!asset || (!helper && !definitions) || helper !== name.endsWith('.js')) continue;
    const hook = 'var found = await resolve(config, "' + name + '");';
    if (!source.includes(hook)) continue;
    const data = asset;
    const install = helper ? `
      text = text.replace("import{registerMvuSchema as r}from'https://testingcf.jsdelivr.net/gh/StageDog/tavern_resource@v0.3.460/dist/util/mvu_zod.js';",
        "const r=window.registerMvuSchema;").replace('import{klona as t}from"https://testingcf.jsdelivr.net/npm/klona@2.0.6/+esm";',
        'const t=window.__podKlona||window._.cloneDeep;');
      // Switching the greeting also emits MESSAGE_UPDATED, before there is
      // a preceding floor for this automation to inspect.
      text = text.replace('At=()=>{const t=getVariables({type:"message",message_id:-2})',
        'At=()=>{if(getLastMessageId() < 1)return;const t=getVariables({type:"message",message_id:-2})');
      const url = URL.createObjectURL(new Blob([text], {type:'text/javascript'}));
      try { await import(url); } finally { URL.revokeObjectURL(url); }`
      : `/* POD_PINNED_OPENING */
      text = text.replace("import{default as e}from'https://testingcf.jsdelivr.net/npm/json5@2.2.3/+esm';",
        "const e=window.__podOpening.json5;").replace("import{klona as t}from'https://testingcf.jsdelivr.net/npm/klona@2.0.6/+esm';",
        "const t=window.__podOpening.klona;").replace("import{default as a}from'https://testingcf.jsdelivr.net/npm/openseadragon@6.0.2/+esm';",
        "const a=window.__podOpening.OpenSeadragon;");
      await window.__podOpening.prepare("${definitions}");
      if (window.__podMapProgram) text = window.__podMapProgram(text);
      text = text.replace('return await fetch(e,t)', 'return await window.__podOpening.read(e,t)');
      $('body').html(text);`;
    return source.replace(hook, () => `try {
    const selected = typeof getVariables === 'function'
      ? String(getVariables({type:'character'})?.[config.variable]?.[config.key] || '').trim().replace(/^v/i,'') : '';
    if ((!selected || selected === config.version) && typeof DecompressionStream === 'function') {
      const root = config.roots[0].replace('{version}', config.version);
      window.__destinyAssetBase = root + '/frontend';
      try { sessionStorage.setItem(config.loadedPrefix + config.key, JSON.stringify({
        version:config.version, defaultVersion:config.version, root
      })); } catch {}
      const bytes = Uint8Array.from(atob("${data}"), c => c.charCodeAt(0));
      let text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      ${install}
      return;
    }
  } catch (e) { console.warn('内置资源未能打开，将尝试原版加载方式。',e); }
  ${hook}`);
  }
  return source;
}
