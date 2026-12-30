// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { getCompanionBootMeta } from '../companion-client';
import { WriterDraftCard } from './WriterDraft';
import React, { useCallback, useLayoutEffect, type Ref } from 'react';
import { renderFloorEditor } from './FloorEditor';
import { AstrolabeIcons } from './AstrolabeIcons';
import type { AppClient, TabKey } from '../app-model';
import { OpeningFloor, type OpeningProps } from './OpeningFloor';
import { TurnList, type TurnListProps } from './TurnList';
import type { FloorView } from './floor-view';

interface ReaderStreamProps {
  visible: boolean;
  localReader: boolean;
  app: AppClient | null;
  view: FloorView;
  opening: Omit<OpeningProps, 'visible' | 'showOpeningChrome'> & { hasOpening: boolean };
  history: {
    hiddenFloors: number;
    visibleFloorLimit: number;
    loadingEarlier: boolean;
    loadEarlierFloors: () => void;
  };
  turns: TurnListProps;
  pendingSend: string | null;
  hasSubmission: boolean;
  staging?: boolean;
  restorePendingInput: () => void;
  chatEndRef: Ref<HTMLDivElement>;
  setTab: (tab: TabKey) => void;
}

// 只挂载当前可见的楼层列表。切出正文时 OpeningFloor 仍需保留脚本挂载点，
// 放在独立的稳定位置，不能随翻页、等待提示或编辑器一起卸载。
export function ReaderStream({
  visible, localReader: reader, app, view, opening, history, turns, pendingSend, hasSubmission, staging, restorePendingInput, chatEndRef, setTab,
}: ReaderStreamProps) {
  const { data, activeCard } = view;
  const boot = getCompanionBootMeta();
  const openPersonas = useCallback(() => setTab('personas'), [setTab]);
  const writer = !staging && data.readerWriter?.submissionId === data.readerInput?.id ? data.readerWriter : undefined;
  const keepMessages = visible || Boolean(view.extensionRows);
  const { hiddenFloors, visibleFloorLimit, loadingEarlier, loadEarlierFloors } = history;
  const showOpeningChrome = keepMessages && hiddenFloors === 0 && opening.hasOpening;
  const editor = visible ? renderFloorEditor(view, turns, showOpeningChrome ? opening.openingGreetingIdx : null) : null;
  const editing = Boolean(editor);
  const { editTrigger } = view.edits;
  useLayoutEffect(() => {
    if (!visible || editing) return;
    editTrigger.current?.focus({ preventScroll: true });
    editTrigger.current = null;
  }, [visible, editing, editTrigger]);

  const transcript = (
    <div id={view.extensionRows ? 'chat' : undefined} className="chat-stream" inert={editing}>
      {visible && !activeCard && (
        <div className={reader ? 'story-paper destiny-empty' : 'story-paper'}>
          <div className="story-prose">
            {reader ? <>
              <h2>旅人，故事从这里开始</h2>
              <p>{boot?.lanReader ? '请先在电脑上选择角色卡。' : '选择或导入「命定之诗」角色卡，即可开启旅程。'}</p>
            </> : <p>欢迎来到暖墨书房。请先导入角色卡与社区预设，即可在此直接落笔开演。</p>}
          </div>
          {!boot?.lanReader && <div className="row" style={{ justifyContent: 'flex-start' }}>
            <button className="btn btn-primary" onClick={() => setTab('cards')}>
              {reader ? '打开角色卡' : '去导入角色卡'}
            </button>
            <button className="btn" onClick={() => setTab('presets')}>
              {reader ? '选择预设' : '去导入社区预设'}
            </button>
          </div>}
        </div>
      )}

      {visible && hiddenFloors > 0 && (
        <button
          className="load-more-floors-btn"
          disabled={loadingEarlier}
          onClick={loadEarlierFloors}
        >
          ↑ 点击加载更早的 {Math.min(visibleFloorLimit, hiddenFloors)} 楼（还有 {hiddenFloors} 楼未显示）
        </button>
      )}

      <OpeningFloor
        view={view}
        {...opening}
        onOpenPersonas={reader ? openPersonas : undefined}
        visible={visible}
        showOpeningChrome={showOpeningChrome}
      />
      {keepMessages && <TurnList view={view} turns={turns} />}
      {visible && (
        <>
          {pendingSend && (
            <>
              <div className="user-bubble">
                <span className="muted">{data.config.userName || 'User'}：</span>
                {pendingSend}
              </div>
              {reader ? <WriterDraftCard key={writer?.submissionId} writer={writer} staging={staging}
                app={app} callTool={view.callTool} restore={restorePendingInput} /> : (
                <div className="story-paper">
                  <div className="muted" role="status">
                    🕯️ {activeCard?.name ?? '角色'} 正在落笔构思中……（若主界面已回复完，可点右上角「刷新」）
                  </div>
                  <button className="btn btn-xs" type="button" onClick={() => void restorePendingInput()}>
                    {hasSubmission ? '取消等待并恢复输入' : '结束侧栏等待'}
                  </button>
                </div>
              )}
            </>
          )}
          <div ref={chatEndRef} />
        </>
      )}
    </div>
  );
  return (
    <div className="reader-stage" style={visible ? undefined : { display: 'none' }}>
      {view.quickEdit && <AstrolabeIcons/>}
      {transcript}
      {editor}
    </div>
  );
}
