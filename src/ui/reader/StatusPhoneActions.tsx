import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Props {
  doc?: Document;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
  closePicker: () => void;
  readOnly: boolean;
}

const bar = '#status-window [class*="TitleBar-module__actions"]';
const tools = (doc?: Document) => {
  const group = doc?.querySelector<HTMLElement>(bar);
  const refresh = group?.querySelector<HTMLButtonElement>('button[title="刷新数据"]');
  const settings = group?.querySelector<HTMLButtonElement>('button[title="设置"]');
  if (!group || !refresh || !settings || !group.querySelector('button[title$="全屏"]')) return;
  return { group, refresh, settings };
};

// The status card re-creates its title bar on a data refresh. Keep its real
// listeners and disabled states, and replace only this known group on phones.
export function StatusPhoneActions({doc,expanded,setExpanded,closePicker,readOnly}:Props) {
  const [state,setState] = useState('');
  const ownsScreen = useRef(false);
  useLayoutEffect(() => {
    if (!doc?.defaultView || !doc.defaultView.frameElement?.isConnected) {setState('');return;}
    let active:HTMLElement|undefined;
    let before = '';
    const restore = () => {
      if (active) {
        if (before) active.style.display = before;
        else active.style.removeProperty('display');
        active = undefined;
      }
    };
    const update = () => {
      const actions = tools(doc);
      if (actions?.group !== active) {
        restore();
        if (actions) {
          active = actions.group;
          before = active.style.display;
          active.style.setProperty('display','none','important');
        }
      }
      setState(actions ? (actions.refresh.disabled ? 'busy' : 'ready') : '');
    };
    const observer = new MutationObserver(update);
    observer.observe(doc.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
    update();
    return () => {observer.disconnect();restore();};
  },[doc]);

  // Expand the containing page, not the inner frame, so X and settings
  // remain reachable. iPhone browsers without the full-screen API use 100dvh.
  useEffect(() => {
    const changed = () => {
      if (ownsScreen.current && !document.fullscreenElement) {
        ownsScreen.current = false;
        setExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange',changed);
    return () => {
      document.removeEventListener('fullscreenchange',changed);
      if (ownsScreen.current && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(()=>{});
    };
  },[setExpanded]);
  function expand() {
    closePicker();
    setExpanded(!expanded);
    if (expanded) {
      if (ownsScreen.current && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(()=>{});
      ownsScreen.current = false;
    } else if (document.fullscreenEnabled && !document.fullscreenElement) {
      ownsScreen.current = true;
      void document.documentElement.requestFullscreen().catch(()=>{ownsScreen.current=false;});
    }
  }

  if (!state && !expanded) return null;
  const label = expanded ? '退出全屏' : '进入全屏';
  return <div className="status-phone-tools" role="group" aria-label="状态栏工具">
    <button type="button" aria-label={label} title={label} aria-pressed={expanded} onClick={expand}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={expanded
        ? 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6'
        : 'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6'} /></svg>
    </button>
    <button type="button" aria-label="刷新数据" title="刷新数据" disabled={state!=='ready'}
      aria-busy={state==='busy'} onClick={()=>{closePicker();tools(doc)?.refresh.click();}}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4v6h-6m6 0a8.2 8.2 0 1 0-.7 6" /></svg>
    </button>
    <button type="button" aria-label="设置" title={readOnly?'历史记录只读':'设置'} disabled={readOnly||!state}
      onClick={()=>{closePicker();tools(doc)?.settings.click();}}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 3.7 10 2h4l.5 1.7 2 1.2 1.9-.5 2 3.4-1.3 1.5v3.9l1.6 1.7-2 3.6-2.1-.5-2 1.2L14 22h-4l-.6-2.8-2-1.2-2.1.5-2-3.6 1.6-1.7V9.3L3.6 7.8l2-3.4 1.9.5Z"/><circle cx="12" cy="11.8" r="3.4"/></svg>
    </button>
  </div>;
}
