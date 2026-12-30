import type { PresetSummary } from './app-model';

// 扩展缓存了宿主传给它的对象和数组引用。刷新同一预设时就地更新，保留脚本追加的提示词。
// 切换预设时清除上一个预设留下的采样参数和扩展数据，防止它们进入下一次生成。
export function syncCompletionSettings(
  target: Record<string, unknown>, activePreset: PresetSummary | null, switchedRealPreset: boolean,
) {
  if (switchedRealPreset) {
    for (const k of Object.keys(target)) {
      delete target[k];
    }
  }
  if (activePreset?.samplingMeta && typeof activePreset.samplingMeta === 'object') {
    Object.assign(target, activePreset.samplingMeta);
  }
  target.preset_settings_openai = activePreset?.name ?? 'Default';

  const presetPrompts = activePreset?.prompts ?? [];
  const presetIds = new Set(presetPrompts.map((p) => p.identifier));
  const prevPrompts =
    !switchedRealPreset && Array.isArray(target.prompts)
      ? (target.prompts as Array<Record<string, unknown>>)
      : [];
  const existingById = new Map<string, Record<string, unknown>>();
  const extraRuntimePrompts: Array<Record<string, unknown>> = [];
  for (const item of prevPrompts) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.identifier === 'string' ? item.identifier : '';
    if (id && presetIds.has(id)) {
      existingById.set(id, item);
    } else {
      extraRuntimePrompts.push(item);
    }
  }
  const nextPrompts: Array<Record<string, unknown>> = presetPrompts.map((p) => {
    const existing = existingById.get(p.identifier);
    if (existing) {
      existing.name = p.name;
      existing.role = p.role || (typeof existing.role === 'string' && existing.role ? existing.role : 'system');
      existing.enabled = p.enabled;
      existing.marker = p.marker;
      if (!('system_prompt' in existing)) existing.system_prompt = false;
      if (typeof existing.content !== 'string') existing.content = '';
      return existing;
    }
    return {
      identifier: p.identifier,
      name: p.name,
      role: p.role || 'system',
      enabled: p.enabled,
      marker: p.marker,
      system_prompt: false,
      content: '',
    };
  });
  nextPrompts.push(...extraRuntimePrompts);
  if (Array.isArray(target.prompts)) {
    (target.prompts as Array<Record<string, unknown>>).splice(
      0,
      (target.prompts as Array<Record<string, unknown>>).length,
      ...nextPrompts,
    );
  } else {
    target.prompts = nextPrompts;
  }

  const baseOrder = presetPrompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled }));
  const prevPromptOrder =
    !switchedRealPreset && Array.isArray(target.prompt_order)
      ? (target.prompt_order as Array<{ character_id?: number; order?: Array<{ identifier: string; enabled: boolean }> }>)
      : [];
  const prevGlobalSlot = prevPromptOrder.find((entry) => entry && entry.character_id === 100001);
  const extraOrderItems = (Array.isArray(prevGlobalSlot?.order) ? prevGlobalSlot!.order! : []).filter(
    (o) => o && typeof o.identifier === 'string' && !presetIds.has(o.identifier),
  );
  const mergedOrder = [...baseOrder, ...extraOrderItems];
  if (Array.isArray(target.prompt_order) && target.prompt_order.length >= 2) {
    const arr = target.prompt_order as Array<Record<string, unknown>>;
    if (!arr[0] || typeof arr[0] !== 'object') arr[0] = { character_id: 100000, order: [] };
    if (!Array.isArray(arr[0].order)) arr[0].order = [];
    if (!arr[1] || typeof arr[1] !== 'object') arr[1] = { character_id: 100001, order: mergedOrder };
    else {
      arr[1].character_id = 100001;
      arr[1].order = mergedOrder;
    }
  } else {
    target.prompt_order = [
      { character_id: 100000, order: [] },
      { character_id: 100001, order: mergedOrder },
    ];
  }

  if (
    switchedRealPreset ||
    !target.extensions ||
    typeof target.extensions !== 'object' ||
    Array.isArray(target.extensions)
  ) {
    target.extensions = { regex_scripts: [] };
  } else {
    const extObj = target.extensions as Record<string, unknown>;
    if (!Array.isArray(extObj.regex_scripts)) {
      extObj.regex_scripts = [];
    }
  }
}
