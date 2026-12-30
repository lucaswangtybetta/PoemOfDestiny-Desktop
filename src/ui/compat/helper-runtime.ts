// The same bindings are injected into both compiled Helpers and the inline modules they load.
// No mutable current-script slot survives an await, a ready callback or a delayed button click.
export const SCRIPT_BINDINGS = [
  'getScriptId', 'getScriptName', 'getScriptInfo', 'replaceScriptInfo', 'getButtonEvent',
  'getScriptButtons', 'replaceScriptButtons', 'appendInexistentScriptButtons', 'updateScriptButtonsWith',
  'getVariables', 'replaceVariables', 'insertVariables', 'insertOrAssignVariables', 'updateVariablesWith',
  'deleteVariable', 'eventOn', 'eventOnButton', 'eventOnce', 'eventMakeFirst', 'eventMakeLast', '$', 'jQuery', 'TavernHelper',
].join(', ');

// A qualified call should use exactly the same closure as its bare spelling, even after await.
// Keep unrelated host/window properties (and assignments to them) untouched.
export function bindQualifiedCalls(source: string) {
  return source.replace(/(?<![\w$.])(?:window|globalThis|self)\.(?=(?:getScriptId|getScriptName|getScriptInfo|replaceScriptInfo|getButtonEvent|getScriptButtons|replaceScriptButtons|appendInexistentScriptButtons|updateScriptButtonsWith|getVariables|replaceVariables|insertVariables|insertOrAssignVariables|updateVariablesWith|deleteVariable|eventOn|eventOnButton|eventOnce|eventMakeFirst|eventMakeLast)\s*\(|TavernHelper\.)/g, '');
}

export const SCRIPT_OWNERS = `
  window.__tavernBoundHelper = function(owner, id) {
    const scope = option => option?.type === 'script' && !option.script_id
      ? { ...option, script_id: id } : option;
    const api = {
      ...window.__tavernScriptCallbacks(owner, id),
      getScriptId: () => id, getScriptName: () => owner,
      getScriptInfo: () => scriptInfo(id),
      replaceScriptInfo: info => setScriptInfo(id, info),
      getButtonEvent: name => buttonEvent(id, name),
      getScriptButtons: () => scriptButtons(id),
      replaceScriptButtons: buttons => setButtons(id, buttons, false),
      appendInexistentScriptButtons: buttons => setButtons(id, buttons, true),
      updateScriptButtonsWith: updater => updateButtonsWith(id, updater),
      getVariables: option => getVariables(scope(option)),
      replaceVariables: (value, option) => replaceVariables(value, scope(option)),
      insertVariables: (value, option) => insertVariables(value, scope(option)),
      insertOrAssignVariables: (patch, value, option) => typeof patch === 'string'
        ? insertOrAssignVariables(patch, value, scope(option)) : insertOrAssignVariables(patch, scope(value)),
      updateVariablesWith: (updater, option) => updateVariablesWith(updater, scope(option)),
      deleteVariable: (path, option) => deleteVariable(path, scope(option)),
    };
    return { ...api, TavernHelper: Object.assign(Object.create(TavernHelper), api) };
  };
`;

export const DYNAMIC_MODULES = String.raw`
  const bindCalls = ${bindQualifiedCalls.toString()};
  const blobs = new Map();
  const tasks = new Map();
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL?.bind(URL);
    URL.createObjectURL = function(value) {
      const url = create(value);
      if (typeof value?.text === 'function') blobs.set(url, value);
      return url;
    };
    URL.revokeObjectURL = function(url) {
      blobs.delete(String(url));
      return revoke?.(url);
    };
  }
  window.__tavernFinishModule = token => tasks.get(token)?.();
  window.__tavernDynImport = async function(id, owner, specifier, options) {
    const url = String(specifier);
    if (!url.startsWith('blob:')) {
      if (url.startsWith('https:') && !options) return window.__tavernImportModule(url, id);
      return options ? import(url, options) : import(url);
    }
    const blob = blobs.get(url) || await (await fetch(url)).blob();
    const code = bindCalls(rewriteTavernTop(await blob.text()));
    const tag = document.createElement('script');
    const token = 'helper_' + Math.random().toString(36).slice(2) + Date.now();
    const source = 'tavern-' + token + '.mjs';
    const bind = 'const { ${SCRIPT_BINDINGS} } = window.__tavernBoundHelper(' +
      JSON.stringify(owner) + ',' + JSON.stringify(id) + ');\n';
    let timer, onError;
    try {
      return await new Promise((resolve, reject) => {
        tasks.set(token, () => resolve({default: window}));
        onError = event => {
          if (event.filename?.endsWith(source)) reject(event.error || new Error(event.message));
        };
        window.addEventListener('error', onError);
        timer = setTimeout(() => reject(new Error('Module timed out: ' + owner)), 60000);
        tag.type = 'module';
        tag.onerror = () => reject(new Error('Module could not be loaded: ' + owner));
        // Inline modules do not reliably fire load. Finish only after all top-level awaits.
        tag.textContent = bind + code + '\n;window.__tavernFinishModule(' + JSON.stringify(token) + ');\n//# sourceURL=' + source;
        document.head.appendChild(tag);
      });
    } finally {
      clearTimeout(timer);
      window.removeEventListener('error', onError);
      tasks.delete(token);
      tag.remove();
    }
  };
`;

export const FORWARD_HELPER_POPUPS = `
  if (IS_HELPER_RUNTIME && canProxyParent && typeof MutationObserver === 'function') {
    const mount = node => {
      if (node.nodeType !== 1 || node.style?.position !== 'fixed' || !node.isConnected || !isStageAlive()) return;
      node.setAttribute('data-th-stage-id', WID);
      originalParent.document.body.appendChild(node);
    };
    const watch = () => {
      if (!document.body || !isStageAlive()) return;
      const observer = new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) mount(node);
      });
      observer.observe(document.body, {childList: true});
      onStageImmediateTeardown(() => observer.disconnect());
      Array.from(document.body.children || []).forEach(mount);
    };
    if (document.body) watch();
    else document.addEventListener?.('DOMContentLoaded', watch, {once:true});
  }
`;
