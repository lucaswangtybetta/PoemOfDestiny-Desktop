import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AppToolCall } from '../../app-model';
import { writerLabel, type PlatformWriter, type ReaderWriterSettings } from '../../../core/reader-writer';
import { ReaderIcon } from '../../ReaderMenu';
import { ConnectionSteps, pluginAction, type ClientRef, type PluginInfo } from './PluginConnection';

const platforms = ['codex','antigravity'] as const;
type Props = {appRef:ClientRef; callTool:AppToolCall; settings?:ReaderWriterSettings; disabled:boolean; onApi:()=>void};

export function PluginManager({appRef,callTool,settings,disabled,onApi}:Props) {
  const [info,setInfo]=useState<Partial<Record<PlatformWriter,PluginInfo>>>({});
  const [busy,setBusy]=useState('');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const revision=useRef(0);
  const refresh=useCallback(async()=>{
    const ticket=++revision.current;
    try {
      const [codex,antigravity]=await Promise.all(platforms.map(p=>pluginAction(appRef,p,'status')));
      if(ticket===revision.current) setInfo({codex,antigravity});
    } catch(e) {
      if(ticket===revision.current)setError(e instanceof Error?e.message:'无法读取插件状态。');
    }
  },[appRef]);
  useEffect(()=>{
    void refresh();
    return ()=>{revision.current++;};
  },[refresh,settings?.codexOnline,settings?.antigravityOnline]);
  const state=info.codex?.state ?? info.antigravity?.state;
  async function configure(platform:PlatformWriter) {
    if(busy || !settings)return;
    if(settings.provider===platform){onApi();return;}
    setError('');setMessage('');
    setBusy('正在切换到 '+writerLabel(platform)+'…');
    try {
      const result=await callTool('story_app_select_saved_writer',{
        provider:platform,revision:settings.revision,
      },{throwOnError:true});
      if(result?.readerWriterSettings?.provider!==platform)throw Error('切换未完成，请刷新连接状态。');
      onApi();
    } catch(e) {setError(e instanceof Error?e.message:'未能切换写手，请重试。');}
    finally {setBusy('');}
  }
  async function perform(platform:PlatformWriter,operation:'install'|'remove'|'connect'|'refresh') {
    if(busy)return;
    setError('');setMessage('');
    const name=writerLabel(platform);
    setBusy(operation==='refresh'?'正在刷新…':'请在电脑上确认 '+name+' 插件请求。');
    try {
      if(operation!=='refresh'){
        const result=await pluginAction(appRef,platform,operation);
        if(result.canceled){setMessage('操作已取消。');return;}
        setMessage(result.removed?name+' 插件已卸载。已打开的旧侧栏需关闭后才能完全断开。':
          result.connected?name+' 已连接，可在 API 设置中选择写手。':'尚未连接，请确认已登录对应的平台。');
      }
      await Promise.all([refresh(),callTool('story_app_bootstrap',{})]);
    } catch(e) {setError(e instanceof Error?e.message:'插件操作失败。');}
    finally {setBusy('');}
  }

  return <section className="pod-management" aria-label="插件管理">
    <div className="pod-mgmt-panel pod-connection-state">
      <strong>连接状态</strong>
      <span>桌面版 · {state?(state.desktop?'运行中':'未启动'):'检测中'}</span>
      <span>手机 · {state?(state.phone?'已连接':'未连接'):'检测中'}</span>
      <span>任务 · {state?(state.writing?'生成中':'空闲'):'检测中'}</span>
      {state?.url && <code>{state.url}</code>}
      <button type="button" className="btn" disabled={!!busy} onClick={()=>void perform('codex','refresh')}>
        <ReaderIcon name="refresh"/>刷新状态
      </button>
    </div>
    {(busy || message) && <p role="status">{busy || message}</p>}
    {error && <div role="alert">{error}</div>}
    <div className="pod-plugin-grid">
      {platforms.map(platform=>{
        const row=info[platform];
        const online=platform==='codex'?settings?.codexOnline:settings?.antigravityOnline;
        const connected=online ?? row?.connected;
        const name=writerLabel(platform);
        const locked=disabled || !!busy || !!state?.writing;
        return <section className="pod-mgmt-panel" key={platform} aria-label={name+' 插件'}>
          <div className="pod-connect-heading">
            <h3>{name}</h3>
            <span className="pod-link-state" data-online={!!connected}>{connected?'已连接':'未连接'}</span>
          </div>
          <p>{row?.note || (row?.installed===undefined ? (state && !state.desktop?'安装时将打开电脑端确认。':'正在检测安装状态…')
            :row.installed ? (row.enabled?'插件已安装并启用':'插件已安装，尚未启用'):'未检测到已安装的插件')}</p>
          <div className="pod-management-actions">
            <button type="button" className="btn" disabled={locked} onClick={()=>void perform(platform,'install')}>
              {row?.installed?'更新插件':'安装插件'}
            </button>
            {!connected && <button type="button" className="btn pod-action-primary" disabled={locked}
              onClick={()=>void perform(platform,'connect')}>连接</button>}
            {connected && <button type="button" className="btn pod-action-primary"
              disabled={locked||!settings} onClick={()=>void configure(platform)}>
              {settings?.provider===platform?'写手设置':'启用并设置'}
            </button>}
            <button type="button" className="btn pod-remove" disabled={locked||row?.installed===false}
              onClick={()=>void perform(platform,'remove')}>卸载插件</button>
          </div>
          <ConnectionSteps platform={platform}/>
        </section>;
      })}
    </div>
    <p>两个平台可以同时连接，共用当前资料库。卸载插件会保留游戏进度和已保存的 API 设置。</p>
  </section>;
}
