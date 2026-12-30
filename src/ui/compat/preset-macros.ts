import type { PresetMacroSnapshot } from '../../core/types';
import type { TavernPreset } from '../../core/tavern-helper-compat';

type Replace = (context: string, match: string, ...groups: string[]) => unknown;
type SlotPart = {type: 'text'; text: string; slot: number};
type SlotRow = {role: 'system'; content: SlotPart[]; presetSlots: true};

// Embedded in the helper frame via toString(). Call the original registered callbacks
// in that realm. Only literal results for active template slots cross the bridge.
export function createPresetMacroRegistry() {
  const entries = new Set<{ regex: RegExp; replace: Replace }>();
  const variables = new Map<string, string>();
  const running = new Set<Replace>();
  let ready = new Map<string, string>();

  function registerMacroLike(regex: RegExp, replace: Replace) {
    if (!regex || typeof regex.source !== 'string' || typeof replace !== 'function') {
      throw new TypeError('Invalid macro registration');
    }
    const entry = {regex, replace};
    entries.add(entry);
    return { unregister: () => entries.delete(entry) };
  }

  function unregisterMacroLike(regex: RegExp) {
    for (const entry of entries) {
      if (entry.regex === regex || String(entry.regex) === String(regex)) entries.delete(entry);
    }
  }

  function apply(text: string, context = 'prompt') {
    for (const {regex, replace} of entries) {
      if (running.has(replace)) continue;
      running.add(replace);
      try {
        text = text.replace(new RegExp(regex.source, regex.flags), (match, ...args) => {
          const result = replace(context, match, ...args);
          return result == null ? match : String(result);
        });
      } finally {
        running.delete(replace);
      }
    }
    return text;
  }

  function activeTokens(preset: TavernPreset) {
    const tokens = new Set<string>();
    for (const prompt of preset.prompts) {
      if (!prompt.enabled || !prompt.content) continue;
      for (const [token] of prompt.content.matchAll(/<\|[^<>\r\n|]{1,128}\|>|<(?:user|char|bot|group|charIfNotGroup)>|\{\{[^{}\r\n]{1,160}\}\}/giu)) {
        tokens.add(token);
      }
    }
    return tokens;
  }

  // A helper may also fill slots in CHAT_COMPLETION_PROMPT_READY. Supply only
  // unresolved token strings during that single local event. Remove the carrier
  // before comparing chat edits or notifying the host, even if a listener cloned it.
  function exposeSlots(preset: TavernPreset | undefined, payload?: {chat: unknown[]}) {
    if (!preset?.prompts || !Array.isArray(payload?.chat)) return;
    const tokens = [...activeTokens(preset)].filter(t => t.startsWith('<'));
    if (!tokens.some(t => t.startsWith('<|'))) return;
    const frame = ready;
    const content: SlotPart[] = [];
    tokens.forEach((token, slot) => {
      const text = apply(token);
      if (text === token) content.push({type:'text', text, slot});
      else frame.set(token, text);
    });
    if (!content.length) return;
    const carrier: SlotRow = {role:'system', content, presetSlots:true};
    const chat = payload.chat;
    chat.unshift(carrier);
    return () => {
      for (const rows of new Set([chat, payload.chat])) {
        if (!Array.isArray(rows)) continue;
        for (let i=rows.length-1; i>=0; i--) {
          const row = rows[i] as SlotRow;
          if (!row?.presetSlots) continue;
          rows.splice(i,1);
          if (!Array.isArray(row.content)) continue;
          for (const part of row.content) {
            const token = tokens[part?.slot];
            if (token && typeof part?.text === 'string' && part.text !== token) frame.set(token, part.text);
          }
        }
      }
    };
  }

  function capture(presetId: string, preset?: TavernPreset, native?: (token: string) => string): PresetMacroSnapshot | undefined {
    if (!presetId || !preset?.prompts) return;
    const resolved = new Map<string,string>();
    const reads = new Map<string,string>();
    for (const token of activeTokens(preset)) {
      const key = /^\{\{\s*getvar::([^{}]+)\}\}$/i.exec(token)?.[1].trim();
      if (key && variables.has(key)) reads.set(key, variables.get(key)!);
      if (token.startsWith('{{') && !/^\{\{[\w.-]+(?::[^{}]*)?\}\}$/.test(token)) continue;
      let value = ready.get(token) ?? apply(token);
      if (value === token && native && token.startsWith('{{')) value = native(token);
      if (value !== token) resolved.set(token, value);
    }
    if (!resolved.size && !reads.size) return;
    return { presetId, values: [...resolved], variables: [...reads] };
  }
  return { registerMacroLike, unregisterMacroLike, apply, capture, variables, exposeSlots,
    begin: () => { ready = new Map(); } };
}
