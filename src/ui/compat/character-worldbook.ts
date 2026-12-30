// CharInfo imports a sheet under its plain name, but its own library indexes only
// [DLC][角色] titles. Keep this convention local to that viewer's copy of the book.
export const characterWorldbookScript = String.raw`
  function isCharacterLibraryCall() {
    return /\/char_info_viewer_runtime\/index\.m?js(?:[?#]|$)/i.test(window.__tavernModuleSource?.() || '');
  }
  function characterLibraryTitle(entry) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    if (!name || name.startsWith('[') || typeof entry.content !== 'string') return;
    // The import action wraps the original sheet in a YAML document. Skill tags
    // may be nonstandard YAML, so inspect only its top-level character fields.
    // The profile editor prepends a managed visual block on first save.
    // Skip only a complete, matching block. Never evaluate its script.
    const sheet = entry.content.trimStart().replace(
      /^<%# char-info-ejs-builder:start:(v[12]) %>[\s\S]*?<%# char-info-ejs-builder:end:\1 %>\s*/, '',
    );
    if (!/^---[ \t]*\r?\n/.test(sheet)) return;
    const header = sheet.split(/^---[ \t]*\r?$/m, 2)[1];
    function field(key) {
      const value = header.match(new RegExp('^' + key + '[ \\t]*[:：][ \\t]*(.+)$', 'm'))?.[1].trim();
      return value?.replace(/^(["'])(.*)\1$/, '$2');
    }
    if (field('姓名') !== name) return;
    const race = field('种族');
    const role = field('职业') || field('身份');
    if (!(race && role) && !/^(?:生命层级|等级|属性|资源|技能|装备|背景故事)[ \t]*[:：]/m.test(header)) return;
    const summary = race && role && !/[<>|{}\[\]]/.test(race + role) && role.length <= 64 && race.length <= 40
      ? '（' + race + '，' + role + '）' : '';
    return '[DLC][角色]' + name + summary;
  }
  function characterLibraryView(entries) {
    for (const entry of entries) {
      const title = characterLibraryTitle(entry);
      if (title) entry.name = title;
    }
    return entries;
  }
`;
