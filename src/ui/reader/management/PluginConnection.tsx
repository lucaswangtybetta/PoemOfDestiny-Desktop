import React, { useEffect, useRef, useState } from 'react';
import type { AppClient } from '../../app-model';
import { callAppTool } from '../../app-rpc';
import { writerLabel, type PlatformWriter } from '../../../core/reader-writer';
import type { PluginOperation } from '../../../pod/plugin-management';
import './management.css';

export type ClientRef = React.RefObject<AppClient | null>;
export type PluginInfo = {
  connected: boolean; canceled?: boolean; removed?: boolean; installed?: boolean; enabled?: boolean; note?: string;
  state: { desktop:boolean; phone:boolean; writing:boolean; codex:boolean; antigravity:boolean; url:string };
};

export async function pluginAction(appRef:ClientRef,platform:PlatformWriter,operation:PluginOperation) {
  const app = appRef.current;
  if (!app) throw Error('尚未连接本机酒馆。');
  const response = await callAppTool(app, 'story_app_reader_plugin', {platform,operation}, {timeout:210000});
  if(response.isError || !response.structuredContent)
    throw Error(response.content?.find(c=>c.type==='text')?.text || '未能连接。请确认已打开最新版命定之诗。');
  return response.structuredContent as PluginInfo;
}

export function ConnectionSteps({platform}:{platform:PlatformWriter}) {
  const name=writerLabel(platform);
  return <ol className="pod-connect-steps">
    <li>在电脑安装并登录 {name}{platform==='antigravity'?'，确认已安装 Antigravity CLI':' 桌面版'}。</li>
    <li>首次使用点安装插件，在电脑确认后自动连接。装过插件可直接点连接。</li>
    <li>连上后选择模型和思考强度。要打开侧栏，可在 {name} 对话里输入 <code>/pod</code>。</li>
  </ol>;
}

export function PluginConnection({platform, appRef, disabled, online, activate, setBusy, phone}:{
  platform:PlatformWriter; appRef:ClientRef; disabled:boolean; online:boolean;
  activate:()=>Promise<unknown>; setBusy:(busy:boolean)=>void; phone?:boolean;
}) {
  const [action,setAction]=useState<'install'|'connect'>();
  const [info,setInfo]=useState<PluginInfo>();
  const [error,setError]=useState('');
  const handled=useRef(false);
  const name=writerLabel(platform);
  useEffect(()=>{
    if(online || action)return;
    let active=true;
    pluginAction(appRef,platform,'status').then(result=>{
      if(active)setInfo(result);
    }).catch(()=>{ /* Keep both actions and the offline steps available. */ });
    return ()=>{active=false;};
  },[platform,appRef,online,action]);
  const guidance=info?.note || (info?.installed
    ? info.enabled?'插件已安装，点连接即可使用。':'插件已安装但未启用，点连接可更新并启用。'
    : info?.installed===false?'尚未安装命定之诗插件，首次安装后将自动连接。'
    : info?.state?.desktop===false?'安装或连接时，会在电脑打开命定之诗进行确认。':'');
  // A newly opened /pod panel can bring this platform online without the
  // player having to select it a second time.
  useEffect(()=>{
    if(online && !disabled && !action && !handled.current) {
      handled.current=true;
      void activate();
    }
  },[online,disabled,action,activate]);

  async function request(op:'install'|'connect') {
    if(disabled || action)return;
    setError('');
    setAction(op);setBusy(true);
    try {
      const result=await pluginAction(appRef,platform,op);
      if(result.canceled) {setError('已取消。可以重新连接，或选择其他写手。');return;}
      if(!result.connected)throw Error('插件暂未上线，请确认已登录 '+name+' 再点连接。');
      handled.current=true;
      await activate();
    } catch(e){setError(e instanceof Error?e.message:'连接失败，请重试。');}
    finally {setAction(undefined);setBusy(false);}
  }
  return <section className="pod-connect" aria-label={name+' 连接指引'}>
    <div className="pod-connect-heading">
      <strong>{name} · {online?'已连接':'未连接'}</strong>
      <div className="pod-management-actions">
        <button type="button" className="btn" disabled={disabled||!!action} onClick={()=>void request('install')}>安装插件</button>
        <button type="button" className="btn pod-action-primary" disabled={disabled||!!action} onClick={()=>void request('connect')}>连接</button>
      </div>
    </div>
    {action?<p role="status">请在电脑确认{action==='install'?'安装':'连接'}，完成后将自动载入写手设置。</p>:<>
      {guidance && !online && <p>{guidance}</p>}
      <ConnectionSteps platform={platform}/>
    </>}
    {phone && !action && <p>安装和连接请求会发到配对的电脑。</p>}
    {error && <div role="alert">{error}</div>}
  </section>;
}
