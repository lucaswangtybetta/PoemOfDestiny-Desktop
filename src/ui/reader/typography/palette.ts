import { defaultReadingStyle, TYPEFACES, TYPE_SIZE, type InkPair, type ReadingStyle } from '../../../core/reader-typography';
import type { UiTheme } from '../../../core/types';

// Each pair is art-directed for the two paper brightnesses. Do not convert
// user-picked colors when the user changes from night to daylight.
export const palettes = [
  ['月白流金', '#ede9df', '#ffd484', '#352e30', '#895100'],
  ['晨星海蓝', '#e2edff', '#84d5ff', '#1e3554', '#005e91'],
  ['松间清泉', '#dbefe8', '#82e4c6', '#253c36', '#006457'],
  ['暮紫丁香', '#ece4ff', '#cca4ff', '#332744', '#6e399e'],
  ['桃花笺',   '#ffebe9', '#ffa9be', '#462c33', '#9a3555'],
  ['琥珀灯火', '#fbe8ce', '#ffa875', '#403025', '#993c09'],
  ['青瓷竹影', '#e1eddc', '#beea8a', '#2a3628', '#426415'],
  ['霜雪银灰', '#ffffff', '#bacce9', '#181f2c', '#485c7b'],
  ['霞光玫瑰', '#e5edfb', '#ffac91', '#243448', '#a13b39'],
  ['星河薄荷', '#f1e4ff', '#76e6e4', '#423452', '#00646a'],
] as const;

const skin:Record<UiTheme,readonly [string,string]>={
  classic:['#eaedf8','#c7d4ff'],day:['#242c47','#424f93'],agy:['#eaedf8','#c7d4ff'],
  parchment:['#213632','#16585b'],pine:['#d9ebe0','#f1d79f'],
};
export const modeOf=(theme:UiTheme)=>theme==='day'||theme==='parchment'?'light':'dark';
export const isColor=(value:unknown):value is string=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
export function safeStyle(saved: ReadingStyle|null|undefined, base?:number):ReadingStyle {
  const value=defaultReadingStyle(base);
  if(!saved)return value;
  if(Number.isInteger(saved.palette) && saved.palette>=0 && saved.palette<=palettes.length)value.palette=saved.palette;
  for(const key of ['prose','speech'] as const){
    const input=saved[key];
    if(TYPEFACES.includes(input?.family))value[key].family=input.family;
    if(Number.isInteger(input?.size) && input.size>=TYPE_SIZE.min && input.size<=TYPE_SIZE.max)value[key].size=input.size;
    for(const mode of ['light','dark'] as const){
      const color=saved[mode]?.[key];
      if(isColor(color)) (value[mode]??={})[key]=color;
    }
  }
  return value;
}
export function colorsFor(value:ReadingStyle,theme:UiTheme):Required<InkPair> {
  const palette=palettes[value.palette-1];
  const mode=modeOf(theme);
  const [prose,speech]=!palette ? skin[theme] ?? skin.classic :
    mode==='dark'?[palette[1],palette[2]]:[palette[3],palette[4]];
  return {prose,speech,...value[mode]};
}
export function readingVariables(value:ReadingStyle,theme:UiTheme) {
  const pair=colorsFor(value,theme);
  const vars:Record<string,string>={};
  for(const key of ['prose','speech'] as const){
    const face=value[key];
    vars['--pod-'+key+'-size']=face.size+'px';
    if(face.family!=='skin')vars['--pod-'+key+'-face']='"POD-'+face.family+'"';
    if(value.palette || value[modeOf(theme)]?.[key])vars['--pod-'+key+'-ink']=pair[key];
  }
  return vars;
}
