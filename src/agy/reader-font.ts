import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { READER_FONTS, fontFile, type ReaderFont } from '../core/reader-typography.js';

// Kept below the RPC split threshold after base64 encoding. Fonts are public
// assets, but only an enumerated font and a bounded part can be requested.
const directory=fileURLToPath(new URL('../../plugin/assets/pod/fonts/',import.meta.url));
const partSize=180*1024;
export async function readFontPart(font:ReaderFont, index:number){
  if(!READER_FONTS.includes(font) || !Number.isSafeInteger(index) || index<0) throw Error('未知字体或分段。');
  const file=path.join(directory,fontFile(font));
  const stat=await fs.lstat(file).catch(()=>null);
  if(!stat?.isFile() || stat.size>12*1024*1024) throw Error('未找到内置字体。');
  const total=Math.ceil(stat.size/partSize);
  if(index>=total)throw Error('超出字体分段范围。');
  const offset=index*partSize;
  const handle=await fs.open(file,'r');
  try{
    const bytes=Buffer.alloc(Math.min(partSize,stat.size-offset));
    const {bytesRead}=await handle.read(bytes,0,bytes.length,offset);
    if(bytesRead!==bytes.length)throw Error('字体读取中断。');
    return {index,total,data:bytes.toString('base64')};
  } finally {await handle.close();}
}
