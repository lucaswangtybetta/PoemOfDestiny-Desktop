import React, { type Ref } from 'react';
import { FloorRenderer } from '../FloorRenderer';
import { EditIcon } from './EditIcon';
import { FloorArt } from '../illustration/FloorArt';
import type { FloorView } from './floor-view';

export interface OpeningProps {
  visible: boolean;
  showOpeningChrome: boolean;
  panelScope?: string;
  compatMesTextRef: Ref<HTMLDivElement>;
  compatMesTextHasExternalUi: boolean;
  allOpeningGreetings: string[];
  openingGreetingIdx: number;
  onSelectGreeting: (index: number) => void;
}

export function OpeningFloor({
  view, visible, showOpeningChrome, panelScope, compatMesTextRef, compatMesTextHasExternalUi,
  allOpeningGreetings, openingGreetingIdx, onSelectGreeting, onOpenPersonas,
}: OpeningProps & { view: FloorView; onOpenPersonas?: () => void }) {
  const { data, activeCard, edits, renderer, onFill } = view;
  const {
    setEditingOpening, textDraft, editTrigger,
    showSavedOpening, setShowSavedOpening, jumpingGreeting, setJumpingGreeting,
    jumpGreetingInput, setJumpGreetingInput,
  } = edits;
  // 卡片脚本会在 #chat .mes_text 中挂自己的界面。离开正文或收起旧楼层时保留该 DOM，
  // 只在 panelScope 改变时重建，避免同一张卡切回正文后脚本失效。
  if (!showOpeningChrome && !panelScope) return null;
  const turnCount = renderer.storyTurns?.length ?? 0;
  const currentOpeningText = allOpeningGreetings[openingGreetingIdx] || activeCard?.firstMessage || '';
  const openingBlock = view.blocks?.get(0);
  const displayOpeningText = openingBlock?.text ?? activeCard?.renderedOpening ?? currentOpeningText;
  const hidePlaceholderOpening =
    compatMesTextHasExternalUi &&
    openingGreetingIdx === 0 &&
    (/\[开局占位符\]|请检测是否正确安装酒馆助手/.test(currentOpeningText) ||
      (currentOpeningText.length < 300 && /占位|酒馆助手/.test(currentOpeningText)));
  return (
    <div
      {...(view.extensionRows && { mesid: "0", is_user: "false", is_system: "false", ch_name: activeCard?.name })}
      className={(view.extensionRows ? "mes " : "") + (
        showOpeningChrome
          ? 'story-paper'
          : `st-compat-opening-shell${compatMesTextHasExternalUi ? ' has-external-ui' : ''}`
      )}
      style={visible ? undefined : { display: 'none' }}
    >
      {showOpeningChrome && activeCard && (
        <div className="row">
          <span className="muted">#0 · 开场白 · {activeCard.name}</span>
          <div className="floor-actions floor-actions-visible">
            <span className="badge">
              {allOpeningGreetings.length > 1
                ? `Opening ${openingGreetingIdx + 1}/${allOpeningGreetings.length}`
                : 'Opening'}
            </span>
            <button
              className="pencil-btn"
              title="编辑本层开场白正文"
              aria-label="编辑本层开场白正文"
              onClick={e => {
                editTrigger.current = e.currentTarget;
                textDraft.current = currentOpeningText;
                setEditingOpening(true);
              }}
            >
              <EditIcon />
            </button>
          </div>
        </div>
      )}

      <div className={view.extensionRows ? "st-opening-body mes_block" : "st-opening-body"}>
        {panelScope && (
          <div key={panelScope} id={view.extensionRows ? undefined : 'chat'} className="st-compat-chat-host">
            <div
              className={view.extensionRows ? undefined : "mes"}
              {...(!view.extensionRows && { mesid: '0', is_user: 'false', is_system: 'false', ch_name: activeCard?.name ?? '' })}
            >
              <div className="mes_block">
                <div ref={compatMesTextRef} className="mes_text" />
              </div>
            </div>
          </div>
        )}

        {showOpeningChrome && activeCard && (
          turnCount > 0 && !showSavedOpening ? (
            <button className="btn btn-xs" onClick={() => setShowSavedOpening(true)}>展开开场白</button>
          ) : hidePlaceholderOpening ? null : (
            <FloorRenderer
              extensionMessage={Boolean(view.extensionRows && !panelScope)}
              key={`opening-${activeCard.id}-${openingGreetingIdx}-${openingBlock?.revision ?? 0}`}
              {...renderer}
              narrative={displayOpeningText
                .replace(/\{\{char\}\}|<char>/gi, activeCard.name)
                .replace(/\{\{user\}\}|<user>/gi, data.config.userName || 'User')}
              messageId={0}
              artRef={'g:' + openingGreetingIdx}
              depth={turnCount}
              proseBeautifierScripts={view.proseBeautifierScripts}
              unknownTagMode={view.unknownTagMode}
              charName={activeCard.name}
              userName={data.config.userName || 'User'}
              statData={data.statData ?? {}}
              greetings={allOpeningGreetings}
              activeGreetingIndex={openingGreetingIdx}
              onSetInput={(txt) => onFill(txt, 'option')}
              onSelectGreeting={onSelectGreeting}
              onOpenPersonas={onOpenPersonas}
            />
          )
        )}
      </div>

      {showOpeningChrome && allOpeningGreetings.length > 1 && (
        <div className="greeting-swipe-bar">
          <button
            className="btn btn-xs"
            title="上一个开场白"
            onClick={() => void onSelectGreeting(openingGreetingIdx - 1)}
          >
            ‹
          </button>
          {jumpingGreeting ? (
            <form
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onSubmit={(e) => {
                e.preventDefault();
                const n = parseInt(jumpGreetingInput, 10);
                if (Number.isFinite(n) && n >= 1 && n <= allOpeningGreetings.length) {
                  void onSelectGreeting(n - 1);
                } else {
                  setJumpingGreeting(false);
                }
              }}
            >
              <input
                type="number"
                className="input"
                style={{ width: 54, height: 22, padding: '1px 5px', fontSize: 11, textAlign: 'center' }}
                min={1}
                max={allOpeningGreetings.length}
                autoFocus
                value={jumpGreetingInput}
                onChange={(e) => setJumpGreetingInput(e.target.value)}
                onBlur={() => setJumpingGreeting(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setJumpingGreeting(false);
                }}
              />
              <span className="muted">/ {allOpeningGreetings.length}</span>
            </form>
          ) : (
            <button
              className="greeting-counter-btn"
              title="点击输入序号直接跳转到指定开场白"
              onClick={() => {
                setJumpGreetingInput(String(openingGreetingIdx + 1));
                setJumpingGreeting(true);
              }}
            >
              {openingGreetingIdx + 1}/{allOpeningGreetings.length}
            </button>
          )}
          <button
            className="btn btn-xs"
            title="下一个开场白"
            onClick={() => void onSelectGreeting(openingGreetingIdx + 1)}
          >
            ›
          </button>
        </div>
      )}
      {showOpeningChrome && activeCard && <FloorArt floorRef={'g:' + openingGreetingIdx} index={0}
        reveal={() => setShowSavedOpening(true)} />}
    </div>
  );
}
