// 注入助手沙箱，复用同一份世界书缓存和写回队列。旧接口按 UID 传递局部字段。
export const legacyLorebookScript = String.raw`
  function mergeLorebookPatch(entry, patch) {
    const next = { ...entry, ...patch, uid: entry.uid };
    if (typeof patch.comment === 'string') next.name = patch.comment;
    else if (typeof patch.name === 'string') next.comment = patch.name;
    if (typeof patch.disable === 'boolean' && patch.enabled === undefined) next.enabled = !patch.disable;
    if (patch.position === 'before_character_definition') next.position = 'before_char';
    if (patch.position === 'after_character_definition') next.position = 'after_char';
    if (typeof patch.position === 'string' && patch.position.startsWith('at_depth_as_')) {
      next.position = 'in_chat';
      next.role = patch.position.slice(12);
    }
    const strategy = { ...entry.strategy, ...patch.strategy };
    if (patch.type === 'constant' || patch.type === 'selective') {
      strategy.type = patch.type;
      next.constant = patch.type === 'constant';
      next.selective = !next.constant;
    }
    if (Array.isArray(patch.keys)) strategy.keys = patch.keys;
    if (Array.isArray(patch.filters)) {
      next.secondary_keys = patch.filters;
      strategy.keys_secondary = { ...strategy.keys_secondary, keys: patch.filters };
    }
    if (patch.scan_depth !== undefined) strategy.scan_depth = patch.scan_depth;
    next.strategy = strategy;
    return next;
  }
  async function setLorebookEntries(name, patches) {
    if (!Array.isArray(patches)) throw new Error('setLorebookEntries requires an array');
    const byId = new Map();
    for (const patch of patches) {
      if (patch && patch.uid != null) byId.set(String(patch.uid), patch);
    }
    // 不认识的 UID 不能触发全量覆盖。插入和删除分别由独立接口处理。
    return updateWorldbookWith(name, entries => entries.map(entry => {
      const patch = byId.get(String(entry.uid));
      return patch ? mergeLorebookPatch(entry, patch) : entry;
    }));
  }
  async function createLorebookEntries(name, entries) {
    const current = await getWorldbook(name);
    const used = new Set(current.map(entry => String(entry.uid)));
    let next = 0;
    const added = (Array.isArray(entries) ? entries : []).map(patch => {
      while (used.has(String(next))) next++;
      const uid = patch?.uid != null && String(patch.uid) && !used.has(String(patch.uid)) ? patch.uid : next++;
      used.add(String(uid));
      return mergeLorebookPatch({ uid }, patch || {});
    });
    const saved = await replaceWorldbook(name, current.concat(added));
    return { entries: saved, new_uids: added.map(e => e.uid), worldbook: saved, new_entries: saved.slice(current.length) };
  }
  async function deleteLorebookEntries(name, ids) {
    const result = await deleteWorldbookEntries(name, ids);
    return { ...result, entries: result.worldbook, deleted_uids: result.deleted_entries.map(e => e.uid) };
  }
`;
