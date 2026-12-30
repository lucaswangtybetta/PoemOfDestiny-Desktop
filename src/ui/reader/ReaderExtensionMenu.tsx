import React, { useEffect, useRef } from 'react';

// 插件会长期持有 #extensionsMenu 和子节点。切换页签只关闭外层浮层，保留入口和原有事件。
export function ReaderExtensionMenu({ inChat, onItemsChange }: {
  inChat: boolean;
  onItemsChange: (hasItems: boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = panel.current!;
    const items = slot.current!;
    const sync = () => {
      const populated = !!(items.childElementCount || items.textContent?.trim());
      onItemsChange(populated);
      if ((!inChat || !populated) && menu.matches(':popover-open')) menu.hidePopover();
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(items, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [inChat, onItemsChange]);

  return (
    <div ref={panel} id="reader-extensions" className="reader-menu reader-menu-extensions" popover="auto"
      aria-label="扩展菜单"
      onBeforeToggle={event => {
        // 部分扩展用 jQuery.hide() 关闭酒馆菜单。重新打开时清除其内联隐藏。
        if (event.newState === 'open' && slot.current?.style.display === 'none') slot.current.style.removeProperty('display');
      }}
      onKeyDown={event => {
        // 酒馆有些菜单项是可聚焦的 div，原生键盘激活只对链接和按钮生效。
        const item = event.target as HTMLElement;
        if (event.defaultPrevented || event.repeat || !['Enter', ' '].includes(event.key) ||
            !item.matches('.extension_container[tabindex], div.list-group-item[tabindex]')) return;
        event.preventDefault();
        (item.querySelector<HTMLElement>('.list-group-item, button, a') ?? item).click();
      }}
      onClickCapture={event => {
        const target = event.target as Element;
        if (!target.closest('.list-group-item, .extension_container, button, a, [role="menuitem"]') ||
            target.closest('input, select, label, textarea, [role="switch"]')) return;
        // 有的插件会阻止冒泡，或在自己的点击处理里再次触发菜单按钮。等它们处理完再收起。
        const menu = event.currentTarget;
        window.setTimeout(() => {
          if (menu.matches(':popover-open')) menu.hidePopover();
        }, 0);
      }}>
      <div ref={slot} id="extensionsMenu" />
    </div>
  );
}
