// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useId } from 'react';
import type { ReaderHeaderProps } from '../app-model';
import { ReaderIcon } from '../ReaderMenu';
import { ThemeChoices, type ThemeChoiceProps } from '../settings/ThemeChoices';
import { readerSettingsFor } from './reader-settings';
import { readerEnglishName, readerStatus, readerToggleLabel } from './reader-brand';
import sigil from './welcome/sigil.svg';

type Props = ReaderHeaderProps & ThemeChoiceProps & { onHome?: () => void; onTypography?: () => void; children?: React.ReactNode };

// The trigger and each item target the same native popover. Keep Escape and Tab native.
function moveMenuFocus(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const button = event.target;
  if (!(button instanceof HTMLButtonElement)) return;
  const menu = button.popoverTargetElement;
  if (!menu) return;
  event.preventDefault();
  if (!menu.matches(':popover-open')) button.click();
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
  if (!items.length) return;
  const index = items.indexOf(button);
  const next = event.key === 'ArrowDown' ? index + 1 : Math.max(index, 0) - 1;
  items.at(next % items.length)?.focus();
}

function closeOnFocusExit(event: React.FocusEvent<HTMLElement>) {
  if (!(event.target instanceof HTMLButtonElement)) return;
  const menu = event.target.popoverTargetElement;
  const next = event.relatedTarget;
  if (!(menu instanceof HTMLElement) || !next || menu.contains(next)) return;
  if (next instanceof HTMLButtonElement && next.popoverTargetElement === menu) return;
  if (menu.matches(':popover-open')) menu.hidePopover();
}

export function ReaderHeader({
  tab, onSelectTab, cardName, avatarDataUrl, rpEnabled, localReader, turnCount, cardCount, uiTheme, updateFlowLocked, selectTheme,
  userName, presetCount, lorebookCount, memoryActive, onRefresh, onToggleRp, onHome, onTypography, children,
}: Props) {
  const menuId = useId();
  const skinId = useId();
  const titles = {
    cards: `角色卡 · ${cardCount} 张`, personas: `玩家人设：${userName}`,
    lorebooks: `世界书 · ${lorebookCount} 本`, presets: `预设 · ${presetCount} 个`,
    memory: memoryActive ? '记忆已开启' : '记忆未开启', illustration: '生图设置', lan: '局域网设置', state: '状态与设置',
    api: 'API设置', breakline: '破线发送', plugins:'插件管理', desktop:'桌面管理', about:'关于',
  };
  const readerSettings = readerSettingsFor(localReader);
  const selected = readerSettings.find(([key]) => key === tab);

  return (
    <header className="reader-header">
      <div className="reader-identity">
        {localReader && onHome ? (
          <button type="button" className="reader-home destiny-brand" title={`返回欢迎页 · ${cardName}`} aria-label="返回欢迎页" onClick={onHome}>
            <img src={sigil} alt="" />
            <span><strong>命定之诗</strong><small lang="en">{readerEnglishName}</small></span>
          </button>
        ) : (
          <>
            {onHome && <button type="button" className="reader-home" title="返回欢迎页" aria-label="返回欢迎页" onClick={onHome}>
              <ReaderIcon name="home" />
            </button>}
            {avatarDataUrl && <img src={avatarDataUrl} alt="" />}
            <div>
              <strong title={cardName}>{cardName}</strong>
              <span className="reader-connection" data-enabled={rpEnabled}>
                {readerStatus(rpEnabled)}
              </span>
            </div>
          </>
        )}
      </div>

      <nav className="reader-nav" aria-label="主导航" onKeyDown={moveMenuFocus} onBlur={closeOnFocusExit}>
        <button type="button" title={`正文 · ${turnCount} 轮`} aria-current={tab === 'chat' ? 'page' : undefined}
          onClick={() => onSelectTab('chat')}>
          <ReaderIcon name="chat" />正文
        </button>
        <button type="button" className="reader-skin-trigger" popoverTarget={skinId}
          aria-controls={skinId} disabled={updateFlowLocked}>
          <ReaderIcon name="palette" />皮肤<ReaderIcon name="down" />
        </button>
        <div id={skinId} popover="auto" role="group" aria-label="皮肤菜单" className="reader-menu reader-skin-menu">
          <ThemeChoices localReader={localReader} uiTheme={uiTheme} updateFlowLocked={updateFlowLocked}
            selectTheme={selectTheme} menuId={skinId} />
        </div>
        {onTypography && <button type="button" className="reader-type-trigger" aria-haspopup="dialog"
          disabled={updateFlowLocked} onClick={onTypography} title="字体与配色">
          <ReaderIcon name="typography"/>字体
        </button>}
        <button type="button" className="reader-settings-trigger" popoverTarget={menuId}
          aria-controls={menuId} aria-current={selected ? 'true' : undefined} title={selected?.[1]}>
          <ReaderIcon name="settings" />设置<ReaderIcon name="down" />
        </button>
        <div id={menuId} popover="auto" role="group" aria-label="设置菜单" className="reader-menu reader-settings-menu">
          {readerSettings.map(([key, label]) => (
            <button type="button" key={key} title={key === 'state' ? label : titles[key]} aria-current={tab === key ? 'page' : undefined}
              popoverTarget={menuId} popoverTargetAction="hide" onClick={() => onSelectTab(key)}>
              <ReaderIcon name={key} />{label}
              {tab === key && <ReaderIcon name="check" />}
            </button>
          ))}
        </div>
      </nav>

      <div className="reader-actions">
        {children}
        {localReader && onHome && <span className="reader-connection" data-enabled={rpEnabled} title={cardName}>
          {readerStatus(rpEnabled)}
        </span>}
        <button type="button" aria-label="刷新" title="刷新 · 同步最新楼层与状态" onClick={onRefresh}>
          <ReaderIcon name="refresh" />
        </button>
        <button type="button" aria-label={rpEnabled ? '暂停' : '启用'} title={readerToggleLabel(rpEnabled)}
          onClick={onToggleRp}>
          <ReaderIcon name={rpEnabled ? 'pause' : 'play'} />
        </button>
      </div>
    </header>
  );
}
