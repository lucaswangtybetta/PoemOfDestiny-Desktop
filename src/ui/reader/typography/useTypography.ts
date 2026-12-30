import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { AppClient, AppToolCall, TavernConfig } from '../../app-model';
import type { UiTheme } from '../../../core/types';
import { fontLabels, type ReadingStyle } from '../../../core/reader-typography';
import { loadFont, loadedFont } from './font-loader';
import { safeStyle, readingVariables } from './palette';
import { updateFrameTypography } from './frames';

export function useTypography(config:TavernConfig|undefined,theme:UiTheme,
  appRef:RefObject<AppClient|null>,callTool:AppToolCall) {
  // undefined means closed. null previews a return to the reader defaults.
  const [draft,edit]=useState<ReadingStyle|null>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState('');
  const [retry,setRetry]=useState(0);
  const saved=config?.readerTypography;
  const choice=draft===undefined?saved:draft;
  const base=config?.proseFontSize ?? 14;
  const value=useMemo(()=>safeStyle(choice,base),[choice,base]);
  const active=!!choice;
  const variables=useMemo(()=>active?readingVariables(value,theme):{},[active,value,theme]);
  const prose=value.prose.family;
  const speech=value.speech.family;
  const [fontError,setFontError]=useState('');
  useEffect(()=>{
    const app=appRef.current;
    if(!app)return;
    let stopped=false;
    setFontError('');
    void (async()=>{
      for(const face of new Set([prose,speech])){
        if(face==='skin'|| loadedFont(face))continue;
        setLoading(fontLabels[face]);
        try { await loadFont(app,face); }
        catch {
          if(!stopped)setFontError(fontLabels[face]+' 加载失败，暂时使用系统字体。');
        }
        if(stopped)return;
      }
      setLoading('');
    })();
    return ()=>{stopped=true;};
  },[prose,speech,appRef,retry,!!config]);

  useEffect(()=>{
    updateFrameTypography(variables,prose,speech);
  },[variables,loading,prose,speech]);
  useEffect(()=>()=>updateFrameTypography({},'skin','skin'),[]);
  const open=()=>{setError('');edit(saved?safeStyle(saved,base):null);};
  async function save(){
    if(busy||draft===undefined||loading||fontError)return;
    setBusy(true);setError('');
    try{
      const result=await callTool('story_app_update_config',{readerTypography:draft},{throwOnError:true});
      if(!result || (draft ? !result.config.readerTypography : result.config.readerTypography))
        throw Error('请更新桌面版后再保存字体设置。');
      edit(undefined);
    } catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。');}
    finally{setBusy(false);}
  }
  return {open,value,theme,visible:draft!==undefined,variables,edit,save,busy,error,loading,fontError,
    retry:()=>setRetry(n=>n+1)};
}
export type TypographyControls = ReturnType<typeof useTypography>;
