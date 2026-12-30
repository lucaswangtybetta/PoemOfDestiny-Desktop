import { local } from '../../compat/embedded/resources';

// The local atlas is a presentation layer for the 1.2.2 status widget.
// Never save it in the card: importing, updating the card or changing a core
// can regenerate the full list of rules. Leave custom widgets intact.
export function mountStatusAtlas(html: string) {
  const encoded = local.statusPanel;
  if (!encoded) return html;
  const hook = 'var found = await resolve(config, "frontend/status/index.html");';
  if (!html.includes(hook) || !html.includes('"key":"命定之诗"') ||
      !html.includes('"version":"1.2.2"') || !html.includes('destiny:resource-root') ||
      html.includes('STAR_ATLAS_V2')) return html;
  return html.replace(hook, () => `/* STAR_ATLAS_V2 */
    try {
      const selected = typeof getVariables === 'function'
        ? String(getVariables({type:'character'})?.[config.variable]?.[config.key] || '').trim().replace(/^v/i,'')
        : '';
      if (!selected || selected === config.version) {
        const root = config.roots[0].split('{version}').join(config.version);
        window.__destinyAssetBase = root + '/frontend';
        try {
          sessionStorage.setItem(config.loadedPrefix + config.key, JSON.stringify({
            version:config.version, defaultVersion:config.version, root
          }));
        } catch {}
        const bytes = Uint8Array.from(atob("${encoded}"), ch => ch.charCodeAt(0));
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        let [styles, program] = await new Response(stream).json();
        const unpack = async value => {
          const bytes = Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
          return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
        };
        const data = "${local.atlasData || ''}", portraits = "${local.atlasPortraits || ''}";
        if (data && portraits) {
          const table = await unpack(data);
          const images = await unpack(portraits);
          const fallback = window.__destinyAssetBase + '/images/avatar.png';
          try {
            const response = await fetch(fallback, {signal:AbortSignal.timeout(8000)});
            if (response.ok) images[fallback] = URL.createObjectURL(await response.blob());
          } catch { /* keep the card's fallback in builds without the local asset */ }
          window.__podAtlasRead = (key, read) => Object.hasOwn(table,key) ? JSON.parse(table[key]) : read(key);
          window.__podAtlasImage = url => Object.hasOwn(images,url) ? images[url] : url;
          program = program.replace('let s=await ZD(n);','let s=await window.__podAtlasRead(n,ZD);')
            .replace('src:R,alt:"","aria-hidden"','src:window.__podAtlasImage(R),alt:"","aria-hidden"')
            .replace('src:o,alt:e,referrerPolicy','src:window.__podAtlasImage(o),alt:e,referrerPolicy');
        }
        if (window.__podAtlasStore) {
          for (const [fn,kind] of [['ac','avatars'],['Kf','gallery']]) {
            const start = fn+'=async(n,e)=>{';
            program = program.replace(start, () => start + 'return window.__podAtlasStore("'+kind+'",n,e);');
          }
        }
        const app = document.createElement('div');
        app.id = 'app';
        app.dataset.podStatus = 'star-atlas';
        document.body.replaceChildren(app);
        document.head.insertAdjacentHTML('beforeend', styles);
        const main = document.createElement('script');
        main.textContent = window.__podMapProgram ? window.__podMapProgram(program) : program;
        document.body.appendChild(main);
        return;
      }
    } catch (error) { console.warn('[星轨秘典] 无法读取内置状态栏，尝试原版',error); }
    ${hook}`);
}
