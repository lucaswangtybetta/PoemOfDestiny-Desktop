import type { Typeface } from '../../../core/reader-typography';
import { loadedFont } from './font-loader';

// Only the reader's isolated *prose* stage subscribes. Character cards and
// their dedicated dialogue surfaces keep every part of their own typography.
type Sheet = { type:'pod:prose-style'; css:string; fonts:{name:string;file:Blob}[] };
let sheet:Sheet={type:'pod:prose-style',css:'',fonts:[]};
const frames=new Set<HTMLIFrameElement>();

export function bindProseFrame(frame:HTMLIFrameElement) {
  const send=()=>frame.contentWindow?.postMessage(sheet,'*');
  frames.add(frame);
  frame.addEventListener('load',send);
  send();
  return ()=>{frames.delete(frame);frame.removeEventListener('load',send);};
}

export function updateFrameTypography(vars: Record<string,string>,prose:Typeface,speech:Typeface){
  const fonts:Sheet['fonts']=[];
  for(const id of new Set([prose,speech])){
    if(id==='skin')continue;
    const file=loadedFont(id);
    if(file)fonts.push({name:'POD-'+id,file});
  }
  const rule=(part:string,selector:string)=>{
    const body=[['size','font-size'],['face','font-family'],['ink','color']].map(([key,property])=>{
      const token=vars['--pod-'+part+'-'+key];
      return token?property+':'+token+'!important;':'';
    }).join('');
    return body ? selector+'{'+body+'}' : '';
  };
  const css=rule('prose','#chat .mes .mes_text > p')+
    rule('speech','#chat .mes .mes_text > p q, #chat .mes .mes_text > .story-quote:not([data-core-speaker]), #chat .mes .mes_text > .story-quote:not([data-core-speaker]) q');
  sheet={type:'pod:prose-style',css,fonts};
  for(const frame of frames)frame.contentWindow?.postMessage(sheet,'*');
}

// This compact script is used only in the sandboxed prose template.
export const proseStyleReceiver = `(function(){
  var sheet=document.createElement('style'), loaded=new Set();
  document.head.appendChild(sheet);
  window.addEventListener('message',function(event){
    var message=event.data;
    if(event.source!==window.parent || message?.type!=='pod:prose-style')return;
    if(typeof message.css!=='string' || message.css.length>1400 || !Array.isArray(message.fonts))return;
    sheet.textContent=message.css;
    for(const item of message.fonts){
      if(loaded.has(item.name) || !(item.file instanceof Blob))continue;
      loaded.add(item.name);
      item.file.arrayBuffer().then(bytes=>new FontFace(item.name,bytes).load()).then(face=>document.fonts.add(face))
        .catch(()=>loaded.delete(item.name));
    }
  });
})();`;
