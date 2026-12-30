import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TYPEFACES, TYPE_SIZE, fontLabels, type InkPair } from '../../../core/reader-typography';
import { colorsFor, isColor, modeOf, palettes } from './palette';
import type { TypographyControls } from './useTypography';
import './typography.css';

function ColorPicker({label,color,change}:{label:string;color:string;change:(v:string)=>void}){
  const [text,setText]=useState(color);
  useEffect(()=>setText(color),[color]);
  return <div className="pod-color">
    <label style={{background:color}} title="选择颜色">
      <input type="color" aria-label={label+'颜色'} value={color} onChange={e=>change(e.target.value)}/>
    </label>
    <input aria-label={label+'色值'} type="text" spellCheck={false} autoComplete="off" maxLength={7}
      value={text} required pattern="#[0-9a-fA-F]{6}" title="请输入 # 加六位十六进制颜色值" onChange={e=>{
        const raw=e.target.value.trim();
        const hex=/^[0-9a-f]{6}$/i.test(raw)?'#'+raw:raw;
        setText(hex);
        if(isColor(hex))change(hex);
      }}/>
  </div>;
}

function FaceControl({id,controls}:{id:keyof InkPair;controls:TypographyControls}) {
  const {value,edit,theme}=controls;
  const row=value[id];
  const label=id==='prose'?'正文':'角色对白';
  const mode=modeOf(theme);
  const size=(n:number)=>edit({...value,[id]:{...row,size:n}});
  return <fieldset className="pod-face">
    <legend>{label}</legend>
    <div className="pod-face-select">
      <select className="input" aria-label={label+'字体'} value={row.family} onChange={e=>
        edit({...value,[id]:{...row,family:e.target.value}})}>
        {TYPEFACES.map(f=><option value={f} key={f}>{fontLabels[f]}</option>)}
      </select>
      <ColorPicker label={label} color={colorsFor(value,theme)[id]} change={color=>
        edit({...value,[mode]:{...value[mode],[id]:color}})}/>
    </div>
    <div className="pod-size">
      <button type="button" aria-label={'缩小'+label} disabled={row.size===TYPE_SIZE.min} onClick={()=>size(row.size-1)}>−</button>
      <input aria-label={label+'字号'} type="range" value={row.size} min={TYPE_SIZE.min} max={TYPE_SIZE.max} step="1"
        onChange={e=>size(e.target.valueAsNumber)}/>
      <button type="button" aria-label={'放大'+label} disabled={row.size===TYPE_SIZE.max} onClick={()=>size(row.size+1)}>＋</button>
      <output>{row.size} px</output>
    </div>
  </fieldset>;
}

export function TypographyDialog({controls}:{controls:TypographyControls}) {
  const {theme,value,busy,edit,error,loading,fontError}=controls;
  const modal=useRef<HTMLDialogElement>(null);
  const mode=modeOf(theme);
  const custom=!!(value[mode]?.prose || value[mode]?.speech);
  function select(palette:number) {
    const next={...value,palette};
    delete next[mode];
    edit(next);
  }
  useLayoutEffect(()=>{
    const dialog=modal.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const close=()=>{if(!busy)edit(undefined);};
  return <dialog className="pod-type-dialog" ref={modal} aria-labelledby="pod-type-title"
    onCancel={e=>{e.preventDefault();close();}}>
    <form onSubmit={e=>{e.preventDefault();void controls.save();}}>
      <header>
        <h2 id="pod-type-title">字体与配色</h2>
        <button type="button" disabled={busy} aria-label="关闭字体设置" onClick={close}>×</button>
      </header>
      <div className="pod-type-scroll">
        <div className="pod-type-sample" aria-label="排版预览">
          <span>星光掠过塔尖，旅人回过头。</span>
          <q>“走吧，天快亮了。”</q>
        </div>
        <div className="pod-palette-title">
          <strong>{custom?'自定义配色':'配色方案'}</strong>
          <button type="button" aria-pressed={!custom && value.palette===0} onClick={()=>select(0)}>跟随皮肤</button>
        </div>
        <div className="pod-inks" role="group" aria-label="配色方案">
          {palettes.map(([name,darkText,darkVoice,lightText,lightVoice],i)=>
            <button key={name} type="button" onClick={()=>select(i+1)} aria-label={name}
              aria-pressed={!custom && value.palette===i+1}>
              <span aria-hidden="true"><i style={{background:mode==='dark'?darkText:lightText}}/>
                <i style={{background:mode==='dark'?darkVoice:lightVoice}}/></span>
              {name}
            </button>)}
        </div>
        <div className="pod-face-grid">
          <FaceControl id="prose" controls={controls}/>
          <FaceControl id="speech" controls={controls}/>
        </div>
        <div className="pod-type-hint" role={fontError||error?'alert':'status'}>
          {error || fontError || (loading?'正在加载 '+loading+'…':'点色块自选颜色。深浅皮肤分别保存配色，核心的额外对白沿用原样。')}
          {fontError && <button type="button" className="btn" onClick={controls.retry}>重试</button>}
        </div>
      </div>
      <footer>
        <button type="button" className="pod-type-default" disabled={busy} onClick={()=>edit(null)}>恢复默认</button>
        <button type="button" className="btn" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="btn" disabled={busy||!!loading||!!fontError}>{busy?'正在保存…':'保存'}</button>
      </footer>
    </form>
  </dialog>;
}
