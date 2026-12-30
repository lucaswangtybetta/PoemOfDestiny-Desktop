// Only identifiers are saved. CSS family names and packaged filenames never
// come from an imported save, an extension or a paired device.
export const READER_FONTS = ['notoserifsc','notosanssc','wenkai','zcoolxiaowei','mashanzheng'] as const;
export type ReaderFont = typeof READER_FONTS[number];
export const TYPEFACES = ['skin', ...READER_FONTS] as const;
export type Typeface = typeof TYPEFACES[number];
export const fontLabels:Record<Typeface,string> = {
  skin:'跟随皮肤', notoserifsc:'Noto 宋体', notosanssc:'Noto 黑体', wenkai:'霞鹜文楷',
  zcoolxiaowei:'站酷小薇', mashanzheng:'马善政毛笔楷书',
};
export const fontFile = (font:ReaderFont) => font+(font==='wenkai'?'.woff':'.woff2');
export const TYPE_SIZE = {min:12,max:32};
export type InkPair = { prose?:string; speech?:string };
export type ReadingStyle = {
  palette:number;
  prose: { size:number; family:Typeface };
  speech: { size:number; family:Typeface };
  light?: InkPair;
  dark?: InkPair;
};

export function defaultReadingStyle(size=14):ReadingStyle {
  const px=Number.isFinite(size)?Math.min(TYPE_SIZE.max,Math.max(TYPE_SIZE.min,Math.round(size))):14;
  return { palette:0,prose:{size:px,family:'skin'},speech:{size:px,family:'skin'} };
}
