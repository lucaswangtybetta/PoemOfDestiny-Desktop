import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {READER_FONTS,defaultReadingStyle,fontFile,type ReaderFont,type ReadingStyle} from '../src/core/reader-typography';
import {colorsFor,palettes,readingVariables,safeStyle} from '../src/ui/reader/typography/palette';
import {readFontPart} from '../src/agy/reader-font';
import {isPhoneAction} from '../src/agy/reader-lan';

describe('reader typography',()=>{
  it('leaves original theme colors untouched until a color is picked',()=>{
    const initial=defaultReadingStyle(17);
    expect(initial.speech).not.toBe(initial.prose);
    expect(readingVariables(initial,'classic')).toEqual({'--pod-prose-size':'17px','--pod-speech-size':'17px'});
    expect(palettes).toHaveLength(10);
    expect(new Set(palettes.map(row=>row[0])).size).toBe(10);
    palettes.forEach((row,i)=>{
      const style={...initial,palette:i+1};
      for(const theme of ['classic','pine','agy'] as const)expect(colorsFor(style,theme)).toEqual({prose:row[1],speech:row[2]});
      for(const theme of ['day','parchment'] as const)expect(colorsFor(style,theme)).toEqual({prose:row[3],speech:row[4]});
    });
  });
  it('keeps speech, narration and brightness overrides independent',()=>{
    const style=safeStyle({palette:3,prose:{family:'notoserifsc',size:18},speech:{family:'wenkai',size:22},
      dark:{speech:'#eeeeff'},light:{prose:'#222333'}});
    expect(colorsFor(style,'pine')).toEqual({prose:palettes[2][1],speech:'#eeeeff'});
    expect(colorsFor(style,'day')).toEqual({prose:'#222333',speech:palettes[2][4]});
    expect(readingVariables(style,'classic')).toMatchObject({'--pod-prose-size':'18px','--pod-speech-size':'22px',
      '--pod-prose-face':'"POD-notoserifsc"','--pod-speech-face':'"POD-wenkai"'});
  });
  it('never converts an imported CSS string into a style or resource path',()=>{
    const invalid={palette:23,prose:{family:'../../file',size:33},speech:{family:'__proto__',size:null},
      dark:{speech:'#aaa;background:url(x)'},light:{prose:'red'}} as unknown as ReadingStyle;
    expect(safeStyle(invalid,16)).toEqual(defaultReadingStyle(16));
    expect(safeStyle(null,1)).toEqual(defaultReadingStyle(12));
    expect(safeStyle(null,Infinity)).toEqual(defaultReadingStyle());
  });
  it('only serves allowlisted, bounded font chunks to readers',async()=>{
    expect(isPhoneAction('story_app_reader_font')).toBe(true);
    for(const id of ['../LICENSE','toString','__proto__','skin'])
      await expect(readFontPart(id as ReaderFont,0)).rejects.toThrow();
    for(const index of [-1,0.5,Infinity,69])await expect(readFontPart('wenkai',index)).rejects.toThrow();
    for(const id of READER_FONTS){
      const file=readFileSync('plugin/assets/pod/fonts/'+fontFile(id));
      const first=await readFontPart(id,0),last=await readFontPart(id,first.total-1);
      const bytes=Buffer.from(first.data,'base64');
      expect(first.data.length).toBeLessThanOrEqual(245760);
      expect(bytes.equals(file.subarray(0,bytes.length))).toBe(true);
      expect(Buffer.from(last.data,'base64').equals(file.subarray(bytes.length*last.index))).toBe(true);
      await expect(readFontPart(id,first.total)).rejects.toThrow();
    }
  });
});
