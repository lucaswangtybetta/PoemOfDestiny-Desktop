import type { HelperGenerationBridge } from './extension-generation';
import type { PresetMacroSnapshot, ScriptInjectedPrompt } from '../../core/types';
import { ST_EVENT_TYPES as events } from '../st-context';

// The sidebar can inherit an opaque origin from its host. Use a private reply
// port per operation so a retired frame (or a floor renderer) cannot answer
// a new request. Do not expose the reader's JS objects to helper scripts.
export function isolatedGeneration(target: Window, widgetId: string): HelperGenerationBridge {
  const request = <T>(method: string, data: unknown, ms = 195_000) =>
    new Promise<T>((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const timer = window.setTimeout(() => {
        port1.close();
        reject(new Error('等待预设助手超时，请重新打开侧栏后重试。'));
      }, ms);
      const stop = () => { window.clearTimeout(timer); port1.close(); };
      port1.onmessage = ({data}) => {
        stop();
        if (data?.ok) resolve(data.value as T);
        else reject(new Error(data?.error || '预设助手未能完成发送准备。'));
      };
      try {
        target.postMessage({ type: 'pod:generation', widgetId, method, data }, '*', [port2]);
      } catch (error) {
        stop();
        port2.close();
        reject(error);
      }
    });
  return {
    begin: text => request<number>('begin', text),
    prompts: () => request<ScriptInjectedPrompt[]>('prompts', null),
    presetMacros: id => request<PresetMacroSnapshot | undefined>('presetMacros', id, 8000),
    async emit(event, ...args) {
      const setup = event === events.GENERATION_STARTED || event === events.GENERATION_AFTER_COMMANDS;
      if (setup) args[1] = { ...args[1] as object, signal: undefined };
      const changes = await request<object | undefined>('emit', { event, args });
      if (changes && args[0] && typeof args[0] === 'object') Object.assign(args[0], changes);
    },
    cancel() {
      target.postMessage({ type: 'pod:generation', widgetId, method: 'cancel' }, '*');
    },
  };
}
