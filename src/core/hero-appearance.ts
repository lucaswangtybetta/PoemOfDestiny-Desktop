// The template is a starting point, never a persisted profile until the player
// saves it. Both the form and the builder use the same field order and labels.
export const appearanceGroups = [
  { title: '整体轮廓', fields: [
    ['gender', '性别', '男性'],
    ['age', '外观年龄', '约 25 岁'],
    ['race', '种族', '人类'],
    ['build', '体型', '肩背挺拔，身形修长'],
    ['skin', '肤色', '自然浅肤色，略偏暖'],
    ['face', '脸型', '椭圆脸，下颌线清晰'],
  ] },
  { title: '五官细节', fields: [
    ['brows', '眉形', '平直浓眉，眉尾微挑'],
    ['eyes', '眼睛', '狭长杏眼，外眼角微扬'],
    ['iris', '瞳色', '深棕色，虹膜边缘较深'],
    ['nose', '鼻子', '鼻梁挺直，鼻尖略圆'],
    ['lips', '嘴唇', '唇峰清晰，上唇略薄'],
    ['ears', '耳朵', '耳廓分明，耳垂贴面'],
  ] },
  { title: '发型与装束', fields: [
    ['hairColor', '发色', '深栗棕色'],
    ['hair', '发型', '侧分短发，碎发落在眉上'],
    ['expression', '神态', '目光沉静，嘴角微扬'],
    ['clothes', '上衣', '深蓝立领外套，内搭白衬衫'],
    ['accessories', '配饰', '领口别一枚银色胸针'],
    ['marks', '面部标记', '左眼下方一颗浅痣'],
  ] },
] as const;

export type AppearanceKey = typeof appearanceGroups[number]['fields'][number][0];
export type HeroAppearance = Record<AppearanceKey, string>;
export type HeroProfile = { fields: HeroAppearance; saved: boolean; built: boolean };
export const appearanceFields = appearanceGroups.flatMap(group => [...group.fields]);
export const appearanceMax = 120;
export const appearanceRequired = (key: AppearanceKey) => key === 'eyes' || key === 'nose' || key === 'lips';

export function appearanceTemplate() {
  return Object.fromEntries(appearanceFields.map(([key, , example]) => [key, example])) as HeroAppearance;
}

export function appearanceIssue(key: AppearanceKey, value: string) {
  if (appearanceRequired(key) && !value.trim()) return '请填写这一项';
  if (value.length > appearanceMax) return '请控制在 ' + appearanceMax + ' 字以内';
  if (/[<>\x00-\x1f]|\$\s*\{/.test(value)) return '请使用普通文字，去掉标签或变量';
  return '';
}
