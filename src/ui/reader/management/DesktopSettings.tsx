import React, { useEffect, useRef, useState } from 'react';
import { POD_RELEASE } from '../../../core/pod-release';
import { ReaderIcon } from '../../ReaderMenu';
import sigil from '../welcome/sigil.svg';
import guide from '../../../../使用说明.txt?raw';
import terms from '../../../../LICENSE?raw';
import apache from '../../../../LICENSES/Apache-2.0.txt?raw';
import serif from '../../../../plugin/assets/pod/fonts/notoserifsc-OFL.txt?raw';
import sans from '../../../../plugin/assets/pod/fonts/notosanssc-OFL.txt?raw';
import kai from '../../../../plugin/assets/pod/fonts/wenkai-OFL.txt?raw';
import xiao from '../../../../plugin/assets/pod/fonts/zcoolxiaowei-OFL.txt?raw';
import ma from '../../../../plugin/assets/pod/fonts/mashanzheng-OFL.txt?raw';
import './management.css';

type DesktopInfo = {
  active:string; libraries:Array<{library:string; name:string}>; zoom:number; tray:boolean;
  fullscreen:boolean; version:string; runtime:string; electron:string;
};
type DesktopAction = 'info'|'library'|'folder'|'import'|'fullscreen'|'smaller'|'larger'|'reset'|
  'minimize'|'tray'|'exit'|'help'|'licenses'|'refresh';

declare global {
  interface Window {
    podDesktop?: {run:(action:DesktopAction,id?:string)=>Promise<DesktopInfo|string|undefined>};
  }
}

function useDesktop() {
  const [info,setInfo]=useState<DesktopInfo>();
  const [busy,setBusy]=useState(false);
  const running=useRef(false);
  const revision=useRef(0);
  const [error,setError]=useState('');
  async function run(action:DesktopAction,id?:string) {
    if(!window.podDesktop || running.current)return;
    const ticket=++revision.current;
    if(action!=='info'){running.current=true;setBusy(true);setError('');}
    try {
      const value=await window.podDesktop.run(action,id);
      if(ticket!==revision.current)return;
      if(typeof value==='string') {if(value)setError(value);}
      else if(value)setInfo(value);
    } catch(e) {
      if(ticket===revision.current)setError(e instanceof Error?e.message:'操作失败，请稍后重试。');
    } finally {
      if(action!=='info'){running.current=false;setBusy(false);}
    }
  }
  useEffect(()=>{
    if(!window.podDesktop)return;
    const reload=()=>void run('info');
    reload();
    window.addEventListener('focus',reload);
    let frame=0;
    const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(reload);};
    window.addEventListener('resize',update);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('focus',reload);window.removeEventListener('resize',update);};
  },[]);
  return {info,busy,error,run};
}

export function DesktopSettings() {
  const {info,busy,error,run}=useDesktop();
  const command=(action:DesktopAction,label:string)=>
    <button type="button" className="btn" disabled={busy} onClick={()=>void run(action)}>{label}</button>;
  return <section className="pod-management" aria-label="桌面管理">
    {error && <div role="alert">{error}</div>}
    <section className="pod-mgmt-panel"><h3>资料库</h3>
      <p>导入旧版时创建独立副本。切换前请先保存修改，并等待生成结束。</p>
      {info && <label className="pod-library">当前资料库
        <select className="input" disabled={busy} value={info.active} onChange={e=>void run('library',e.target.value)}>
          {info.libraries.map(x=><option key={x.library} value={x.library}>{x.name}</option>)}
        </select>
      </label>}
      <div className="pod-management-actions">{command('import','导入旧版副本')}{command('folder','打开当前数据文件夹')}</div>
    </section>
    <section className="pod-mgmt-panel"><h3>视图</h3>
      <div className="pod-management-actions">{command('smaller','缩小')}<output>{info?.zoom ?? 100}%</output>
        {command('larger','放大')}{command('reset','恢复缩放')}{command('fullscreen',info?.fullscreen?'退出全屏':'全屏')}{command('refresh','刷新')}</div>
      <p>F5 刷新，F11 切换全屏，Ctrl + 0 恢复缩放。</p>
    </section>
    <section className="pod-mgmt-panel"><h3>窗口</h3>
      <div className="pod-management-actions">{command('minimize','最小化')}{info?.tray && command('tray','收起到托盘')}{command('exit','退出桌面版')}</div>
    </section>
  </section>;
}

const fontLicenses=[
  ['Noto 宋体 · Noto Serif SC',serif],['Noto 黑体 · Noto Sans SC',sans],['霞鹜文楷轻便版 · LXGW WenKai Lite',kai],
  ['站酷小薇 · ZCOOL XiaoWei',xiao],['马善政毛笔楷书 · Ma Shan Zheng',ma],
];
const sections=guide.trim().split(/\r?\n\s*\r?\n/).slice(1).map(text=>text.split(/\r?\n/));
const upstream='https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY';
const destinyTeam=[
  'Rhys_z_瑞','Yoyo514','快乐柠萌茶','Hilo(404/403)','十七','三饺初华','镜梦幻','lili','北游',
  '仰望星空','K1nn','白鸟弥音','Aoo','青砚','Allomerus','jy','Richardooo',
];

function Acknowledgements({info}:{info?:DesktopInfo}) {
  return <section className="pod-mgmt-panel pod-credits" aria-label="致谢">
    <h3>致谢</h3>
    <div>
      <h4>命定开发组</h4>
      <ul className="pod-credits-team">
        {destinyTeam.map(name=><li key={name}>{name}</li>)}
      </ul>
    </div>
    <div>
      <h4><a href={upstream} target="_blank" rel="noopener noreferrer">Tavern-In-AGY ↗</a></h4>
      <p>感谢 Tavern-In-AGY 的开发者与贡献者。</p>
    </div>
    <div>
      <h4>社区项目与开放标准</h4>
      <blockquote cite={upstream}>
        <p>本项目核心引擎为独立净室实现，仅兼容公开的数据格式与接口约定，特向以下社区项目与开放标准致谢。</p>
        <footer>—— Tavern-In-AGY · 致谢与生态参考</footer>
      </blockquote>
      <ul className="pod-credits-projects">
        <li>SillyTavern</li>
        <li>MagVarUpdate (MVU)</li>
        <li>ST-Prompt-Template (EJS)</li>
        <li>JS-Slash-Runner</li>
        <li><a href="https://github.com/AlbusKen/shujuku" target="_blank" rel="noopener noreferrer">玄黄数据 (shujuku) ↗</a>
          <span>结构化表格记忆设计参考</span></li>
        <li><a href="https://github.com/xm212617-code/RUBY" target="_blank" rel="noopener noreferrer">RUBY ↗</a>
          <span>周期档案分析与剧情导演设计参考</span></li>
        <li>Model Context Protocol (MCP / MCP Apps)</li>
      </ul>
    </div>
    <div>
      <h4>运行环境与界面</h4>
      <p>感谢 Electron{info && ' '+info.electron}、Chromium、Node.js{info && ' '+info.runtime} 和 React 的开发者与维护者。</p>
    </div>
  </section>;
}

export function AboutReader() {
  const {info,error,run}=useDesktop();
  return <section className="pod-management" aria-label="关于命定之诗">
    <section className="pod-mgmt-panel pod-about-hero">
      <img src={sigil} alt=""/>
      <div><h3>命定之诗与黄昏之歌</h3>
        <p>POEM OF DESTINY · Windows 独立版 · {info?.version ?? POD_RELEASE}</p>
      </div>
      <a href="https://poem-of-destiny.com/" target="_blank" rel="noopener noreferrer">官方网站 ↗</a>
    </section>
    <Acknowledgements info={info}/>
    <section className="pod-mgmt-panel">
      <div className="pod-connect-heading"><h3>使用说明</h3>
        {window.podDesktop && <button type="button" className="btn" onClick={()=>void run('help')}>打开完整说明</button>}</div>
      <p>展开下方条目即可离线查阅。桌面、侧栏和配对手机共用电脑上的资料库。</p>
      {sections.map(([title,...paragraphs])=><details key={title}>
        <summary><ReaderIcon name="down"/>{title}</summary>
        {paragraphs.map((p,i)=><p key={i}>{p}</p>)}
      </details>)}
    </section>
    <section className="pod-mgmt-panel">
      <div className="pod-connect-heading"><h3>开源与许可</h3>
        {window.podDesktop && <button type="button" className="btn" onClick={()=>void run('licenses')}>打开许可目录</button>}</div>
      <p>独立端新增代码仅供非商业使用，已有代码及第三方组件保留原许可。命定内容遵循原制作组的授权协议，超出范围须另获授权。</p>
      <details><summary><ReaderIcon name="down"/>独立端新增代码与内容授权</summary><pre>{terms}</pre></details>
      <details><summary><ReaderIcon name="down"/>Apache License 2.0</summary><pre>{apache}</pre></details>
      <details><summary><ReaderIcon name="down"/>开源字体 · SIL Open Font License 1.1</summary>
        {fontLicenses.map(([title,license])=><details key={title}><summary><ReaderIcon name="down"/>{title}</summary>
          <pre>{license}</pre></details>)}
      </details>
    </section>
    {error && <div role="alert">{error}</div>}
  </section>;
}
