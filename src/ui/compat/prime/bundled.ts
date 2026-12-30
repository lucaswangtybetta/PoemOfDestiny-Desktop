import { local } from '../embedded/resources';

// Match the pinned loader only. Preserve the card, helper UUID, retry button,
// script bindings and the assistant's normal import and persistence path.
export function withBundledPrime(source: string, compiled: string, scriptId: string) {
  if (source.includes("key = '__destinedPrimeMessageProcessor'")) {
    return compiled.replace("const host = window.parent, key = '__destinedPrimeMessageProcessor'",
      "const host = window.__podLocalHelperRoot ? window : window.parent, key = '__destinedPrimeMessageProcessor'");
  }
  if (!source.includes("const version = '3.24.1'") ||
      !source.includes('/gh/rhys-3/destined-journey-assistant@v${version}/dist/destined-journey-assistant.js')) return compiled;
  const anchor = 'async function downloadAssistant(retry) {';
  if (!compiled.includes(anchor)) return compiled;
  const bytes = local.assistant;
  if (!bytes) return compiled;
  return compiled.replace(anchor, () => anchor + `
  if (typeof DecompressionStream==='function') {
    const packed = Uint8Array.from(atob("${bytes}"), c=>c.charCodeAt(0));
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
    let program = await new Response(stream).text();
    // 3.24.1 keeps two private copies after its first getVariables call. Apply
    // confirmed changes from other windows to both, without re-saving the
    // script, reopening its panel or restarting every other helper on the card.
    window.__podPrimeScriptId = ${scriptId};
    const registry = 'function cc(e){let t=null;';
    program=program.replace(registry, () => registry + [
      'window.__podSyncPrime=(id,settings)=>{',
      'if(id!==window.__podPrimeScriptId||!settings?.managed_values||!e.state?.config||!e.savedScriptConfig)return;',
      'const next=e.sanitizeManagedValues(settings.managed_values,e.state.preset);',
      'e.savedScriptConfig.managed_values=e.clone(next);',
      'e.state.config.managed_values=e.clone(next);',
      'if(e.shadow?.querySelector(".panel-slot .panel"))e.renderActiveContent(true);',
      '};'
    ].join(''));
    if (window.__podLocalHelperRoot) {
      program=program.replace(/\\bwindow\\.parent\\b/g,'window');
      window.__podStartPrime(${scriptId},window.__podLocalHelperRoot);
    }
    return new Blob([program],{type:'application/javascript'});
  }`);
}
