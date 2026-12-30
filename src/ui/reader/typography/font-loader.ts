import type { AppClient } from '../../app-model';
import { callAppTool } from '../../app-rpc';
import type { ReaderFont } from '../../../core/reader-typography';

// Do not inflate the single-file reader with CJK fonts. All three transports
// read the same local files and only when a face has actually been selected.
const cache=new Map<ReaderFont,Promise<Blob>>();
const ready=new Map<ReaderFont,Blob>();
export function loadedFont(id:ReaderFont){return ready.get(id);}
export function loadFont(app:AppClient,id:ReaderFont):Promise<Blob> {
  const existing=cache.get(id);
  if(existing)return existing;
  const pending=fetchFont(app,id).then(async blob=>{
    const font=await new FontFace('POD-'+id,await blob.arrayBuffer()).load();
    document.fonts.add(font);
    ready.set(id,blob);
    return blob;
  }).catch(err=>{cache.delete(id);throw err;});
  cache.set(id,pending);
  return pending;
}

async function fetchFont(app:AppClient,font:ReaderFont) {
  const parts:Blob[]=[];
  let total=1,next=0;
  async function read(){
    while(next<total){
      const index=next++;
      const result=await callAppTool(app,'story_app_reader_font',{font,index},{timeout:30000});
      const row=result.structuredContent as {index:number; total:number; data:string} | undefined;
      if(result.isError || !row || !Number.isInteger(row.total) || row.index!==index || row.total<1 || row.total>69 ||
         (index && row.total!==total) || typeof row.data!=='string' || row.data.length>245760)
        throw Error('内置字体读取失败。');
      total=row.total;
      const binary=atob(row.data);
      const bytes=new Uint8Array(binary.length);
      for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
      parts[index]=new Blob([bytes]);
      if(index===0)break;
    }
  }
  await read();
  await Promise.all([read(),read(),read()]);
  return new Blob(parts,{type:font==='wenkai'?'font/woff':'font/woff2'});
}
