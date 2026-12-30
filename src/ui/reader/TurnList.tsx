import React, { type ComponentProps } from 'react';
import type { FloorWindowSplit } from '../../core/memory-engine';
import { applyRegexScripts } from '../../core/regex-engine';
import type { RegexScript } from '../../core/types';
import type { StoryTurnItem } from '../app-model';
import { FloorRenderer } from '../FloorRenderer';
import { ReaderMenu } from '../ReaderMenu';
import { FloorArt } from '../illustration/FloorArt';
import { StoryFloor } from '../StoryFloor';
import { DeleteHistoryButton } from './DeleteHistoryButton';
import { EditIcon } from './EditIcon';
import type { FloorView } from './floor-view';
import type { ReaderControls } from './reader-controls';

export interface TurnListProps {
  latestReplyRef: React.Ref<HTMLDivElement>;
  entries: FloorWindowSplit<StoryTurnItem>['fullEntries'];
  recentCount: number;
  companionMode: boolean;
  controls: ReaderControls;
  hasDraft: boolean;
  userDisplayRegexScripts: RegexScript[];
  floorStatMap: ReadonlyMap<string, Record<string, unknown>>;
  storedChat: ReadonlyArray<{ is_user: boolean; tavernTurnIndex?: number }>;
  loadFloorSnapshot: ComponentProps<typeof StoryFloor>['loadSnapshot'];
  submitPlayerEdit: (turn: StoryTurnItem, later: number) => void;
  prepareReplay: (turn: StoryTurnItem) => void;
}

export function TurnList({ view, turns }: { view: FloorView; turns: TurnListProps }) {
  const { data, activeCard, renderer, callTool, setStatusMsg, onFill } = view;
  const { editingNarrativeId, setPlayerEdit, setEditingTurnId, textDraft, editTrigger } = view.edits;
  const {
    entries, recentCount, companionMode, controls, userDisplayRegexScripts,
    floorStatMap, loadFloorSnapshot, prepareReplay,
  } = turns;
  const { canMessage } = controls;
  // 加载历史页只扩展列表。允许自动挂载脚本的窗口仍按原始最近楼层计算。
  const iframeLimit = Math.min(10, recentCount);
  return entries.map(({ turn: t, includeUserFull }, idx, arr) => {
    const later = arr.length - idx - 1;
    const depth = later;
    const assistantId = view.extensionRows?.get('assistant:' + t.turnId);
    const userId = view.extensionRows?.get('user:' + t.turnId);
    const userDisplayName = t.userName || data.config.legacyUserName || data.config.userName || 'User';
    const userBlock = userId != null ? view.blocks?.get(userId) : undefined;
    const replyBlock = assistantId != null ? view.blocks?.get(assistantId) : undefined;
    const editLabel = view.quickEdit ? '编辑整楼原文' : '编辑本层正文';
    const userText = userBlock?.text ?? t.userMessage ?? '';
    const userRegexHit =
      includeUserFull &&
      renderer.enableRegex &&
      userText.length > 0 &&
      userDisplayRegexScripts.length > 0 &&
      applyRegexScripts(userText, userDisplayRegexScripts, {
        placement: 1,
        target: 'display',
        depth,
        macroCtx: {
          char: activeCard?.name ?? '角色',
          user: userDisplayName,
          vars: {},
          statData: floorStatMap.get(t.turnId) ?? data.statData ?? {},
        },
      }) !== userText;
    const removeFloor = (
      <DeleteHistoryButton key={data.storyRevision ?? data.storyTurns.at(-1)?.turnId}
        label={later ? '删除本楼及之后' : '删除本楼'}
        detail={later ? `将删除第 #${t.index} 楼及后续 ${later} 楼。` : `将删除第 #${t.index} 楼。`}
        disabled={controls.blockSlots || Boolean(data.pendingSwipe) || Boolean(editingNarrativeId)}
        onConfirm={async () => {
          const ok = await callTool('story_app_rollback_turn', {
            turnId: t.turnId, inclusive: false,
            expected: {
              cardId: data.config.activeCardId, chatSlot: data.activeChatSlot || 'default',
              lastTurnId: data.storyTurns.at(-1)?.turnId, userMessage: t.userMessage ?? '', revision: data.storyRevision,
            },
          });
          if (ok) setStatusMsg(`已删除第 #${t.index} 楼${later ? '及后续楼层' : ''}`);
        }}
      />
    );
    return (
      <React.Fragment key={t.turnId}>
        {includeUserFull && (
          <div className={(canMessage ? 'user-bubble editable-player-message' : 'user-bubble') + (userId != null ? ' mes' : '')}
            {...(userId != null && { mesid: String(userId), is_user: 'true', is_system: 'false', ch_name: userDisplayName })}>
            {canMessage && (
              <button className="pencil-btn" title="编辑我的发言" aria-label="编辑我的发言"
                disabled={controls.blockPlayerEdit}
                onClick={e => {
                  editTrigger.current = e.currentTarget;
                  setPlayerEdit({
                    turnId: t.turnId, original: t.userMessage ?? '', text: t.userMessage ?? '',
                    lastTurnId: data.storyTurns.at(-1)?.turnId ?? t.turnId, confirm: false,
                  });
                }}>
                <EditIcon />
              </button>
            )}
            {t.userOnly && removeFloor}
            <span className="muted">{userDisplayName}：</span>
            {userRegexHit ? (
              <FloorRenderer
                {...renderer}
                key={userBlock?.revision}
                extensionMessage={userId != null}
                narrative={userText}
                placement={1}
                messageId={t.index}
                depth={depth}
                allowSandboxIframe={depth < iframeLimit}
                widgetsReady
                unknownTagMode="keep"
                charName={activeCard?.name ?? '角色'}
                userName={userDisplayName}
                statData={floorStatMap.get(t.turnId) ?? data.statData ?? {}}
                onSetInput={(txt) => onFill(txt, 'user')}
              />
            ) : (
              userId == null ? t.userMessage : <span className="mes_block"><span key={userBlock?.revision} className="mes_text">{userText}</span></span>
            )}
          </div>
        )}
        {!t.userOnly && <div className={assistantId != null ? 'story-paper mes' : 'story-paper'}
          ref={depth === 0 ? turns.latestReplyRef : undefined}
          {...(assistantId != null && { mesid: String(assistantId), is_user: 'false', is_system: 'false', ch_name: activeCard?.name })}>
          <div className="row">
            <span className="muted">
              #{t.index} · {activeCard?.name ?? '角色'}
              {t.statsSnapshot?.location ? ` · ${t.statsSnapshot.location}` : ''}
            </span>
            <div className="floor-actions floor-actions-visible">
              <button
                className="pencil-btn"
                title={editLabel}
                aria-label={editLabel}
                disabled={controls.blockHistory}
                onClick={e => {
                  editTrigger.current = e.currentTarget;
                  textDraft.current = t.displayNarrative ?? t.narrative;
                  setEditingTurnId(t.turnId);
                }}
              >
                <EditIcon />
              </button>
              <ReaderMenu kind="floor" inline={companionMode} title="楼层操作">
                <button
                  className="btn btn-xs"
                  disabled={controls.blockHistory}
                  onClick={async () => {
                    const ok = await callTool('story_app_rollback_turn', {
                      turnId: t.turnId,
                      inclusive: true,
                    });
                    if (ok) setStatusMsg(`已保留至第 #${t.index} 楼（可点分支续写）`);
                  }}
                >
                  保留至此
                </button>
                <button
                  className="btn btn-xs btn-danger"
                  disabled={controls.blockSend}
                  title={canMessage ? '撤回本楼及后续楼层，把本楼原指令填回输入框' : '在已绑定对话的可写酒馆中重发'}
                  onClick={() => prepareReplay(t)}
                >
                  重Roll
                </button>
                {removeFloor}
              </ReaderMenu>
            </div>
          </div>
          <StoryFloor
            {...renderer}
            key={replyBlock?.revision}
            artRef={'t:' + t.turnId}
            extensionMessage={assistantId != null}
            turnId={t.turnId}
            loadSnapshot={loadFloorSnapshot}
            narrative={replyBlock?.text ?? t.narrative}
            displayNarrative={replyBlock?.text === undefined ? t.displayNarrative : undefined}
            messageId={t.index}
            depth={depth}
            proseBeautifierScripts={view.proseBeautifierScripts}
            allowSandboxIframe={depth < iframeLimit}
            unknownTagMode={view.unknownTagMode}
            fieldControls={view.quickEdit && replyBlock?.text === undefined ? {
              disabled:controls.blockSlots || !!data.pendingSwipe || !data.storyRevision || !data.config.activeCardId,
              previous:idx>0 ? floorStatMap.get(arr[idx-1].turn.turnId) : undefined,
              previousId:arr[idx-1]?.turn.turnId,
              loadSnapshot:loadFloorSnapshot,
              open(field,button,selection,path){
                if (!data.config.activeCardId || !data.storyRevision) return;
                editTrigger.current=button;
                textDraft.current=field.raw;
                view.edits.setFieldEdit({
                  turnId:t.turnId, kind:field.kind, ordinal:field.ordinal, original:field.raw, selection, path,
                  expected:{cardId:data.config.activeCardId,chatSlot:data.activeChatSlot||'default',
                    index:t.index,revision:data.storyRevision},
                });
              },
            } : undefined}
            memorySummary={t.memorySummary}
            memorySummaryDisplayMode={data.config.memoryPlugin?.summaryDisplayMode ?? 'fold'}
            charName={activeCard?.name ?? '角色'}
            userName={userDisplayName}
            statData={floorStatMap.get(t.turnId) ?? data.statData ?? {}}
            onSetInput={(txt) => onFill(txt, 'option')}
          />
          <FloorArt floorRef={'t:' + t.turnId} index={t.index} />
        </div>}
      </React.Fragment>
    );
  });
}
