import { executeManagedExtensionModuleGraph } from '../src/ui/compat/extension-graph';

async function exercise() {
  // 真实跨域父窗口和不可作为 URL 基址的文档。顶层测试页本身不应被插件改写。
  let blocked = false;
  try { void window.parent.document; } catch { blocked = true; }
  if (!blocked || !/^(about|blob):/.test(location.protocol)) throw Error('fixture not isolated');
  for (const urlMode of ['inline-script', 'blob'] as const) {
    const graph = await executeManagedExtensionModuleGraph({ id: 'sample', jsFile: 'index.js' }, {
      'index.js': `
        let warnings = 0;
        window.toastr = { warning() { warnings++; } };
        window.location.reload();
        location.reload();
        const localReload = location => location.reload();
        if (warnings !== 2 || localReload({ reload: () => 5 }) !== 5) throw Error('refresh handling');
        const host = window.parent || window;
        host.frameProbe = window.top.document.createElement('button');
        if (host !== window || window.frameProbe.ownerDocument !== document) throw Error('wrong window');
        document.body.append(window.frameProbe);
        window.frameProbe.onclick = () => { window.frameProbe.textContent = 'clicked'; };
        let frame = window;
        if (frame.parent !== frame) throw Error('wrong root');
        frame = { parent: 7 };
        if (frame.parent !== 7) throw Error('wrong alias');
        if (window.parent.postMessage === window.postMessage) throw Error('postMessage redirected');
        const local = window => window.parent;
        if (local({ parent: 'local' }) !== 'local' || 'window.top' !== ['window','top'].join('.')) throw Error('scope');
        export const load = () => import('./asset.js');
      `,
      'asset.js': `
        let calls = 0;
        const host = () => (++calls, window);
        if (new URL(host()?.location?.href).origin !== 'https://sidebar.test' || calls !== 1) throw Error('origin');
        const local = { location: { href: 'https://local.test/path/' } };
        if (new URL(local.location.href).href !== local.location.href) throw Error('local URL');
        if (new URL('asset', window.parent.location.href).pathname !== '/asset') throw Error('nested base');
        if (new URL('/image', window.location.origin).href !== 'https://sidebar.test/image') throw Error('origin base');
        export const url = new URL('/scripts/asset.js', window.location.href).href;
        export const other = new URL('file', 'https://other.test/path/').href;
      `,
    }, 'https://sidebar.test', { urlMode });
    try {
      const button = document.querySelector('button')!;
      button.click();
      if (button.textContent !== 'clicked') throw Error('button not active');
      button.remove();
      const result = await (graph.namespace.load as () => Promise<{ url: string; other: string }>)();
      if (result.url !== 'https://sidebar.test/scripts/asset.js' || result.other !== 'https://other.test/path/file') {
        throw Error('wrong asset base');
      }
    } finally { graph.dispose(); }
  }
}

if (window.parent !== window) {
  const report = (value: string) => window.parent.postMessage(value, '*');
  exercise().then(() => report('ok'), error => report(String(error)));
} else {
  const frame = document.createElement('iframe');
  frame.sandbox.add('allow-scripts');
  const src = new URL('/app.js', location.href).href;
  const html = '<!doctype html><body><script src="' + src + '"></script>';
  const blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  frame.srcdoc = html;
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow) return;
    const body = 'frameProbe' in window ? 'outer window changed' : String(event.data);
    if (body === 'ok' && frame.hasAttribute('srcdoc')) {
      frame.src = blobUrl;
      frame.removeAttribute('srcdoc');
      return;
    }
    URL.revokeObjectURL(blobUrl);
    void fetch('/result', { method: 'POST', body });
  });
  document.body.append(frame);
}
