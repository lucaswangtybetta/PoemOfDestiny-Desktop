// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { type ChangeEventHandler } from 'react';
import { callAppTool } from '../app-rpc';
import type { AppClient, AppToolCall, BootstrapData, StoryTurnItem } from '../app-model';
import { ReaderIcon, ReaderMenu } from '../ReaderMenu';
import { DeleteSlotButton } from './DeleteHistoryButton';
import type { ReaderControls } from './reader-controls';
import { SharedWriterPicker, writerName } from './SharedWriterPicker';
import { ApiSettings } from './ApiSettings';
import { isReaderPhone } from '../companion-client';

export interface ToolbarProps {
  data: Pick<BootstrapData, 'config' | 'chatSlots' | 'activeChatSlot' | 'storyTurns' | 'readerWriter' | 'readerWriterSettings'>;
  appRef: React.RefObject<AppClient | null>;
  hasCard: boolean;
  statusMsg: string;
  setStatusMsg: (message: string) => void;
  callTool: AppToolCall;
  handleImportChatHistory: ChangeEventHandler<HTMLInputElement>;
  prepareReplay: (turn: StoryTurnItem | undefined) => void;
  handleSelectDirectorSubagent: (value: string) => void;
  switchingWriter: boolean;
  extensionMenu?: boolean;
  localReader?: boolean;
}

export function ReaderToolbar({
  data, appRef, hasCard, statusMsg, setStatusMsg, callTool, handleImportChatHistory, prepareReplay,
  handleSelectDirectorSubagent, switchingWriter, extensionMenu, localReader, companionMode, controls, onRestore,
}: ToolbarProps & { companionMode: boolean; controls: ReaderControls; onRestore: () => void }) {
  const { canMessage, rollingBack } = controls;
  const phone = isReaderPhone();
  const activeSlot = data.chatSlots?.find(slot => slot.slotId === (data.activeChatSlot || 'default'));
  const activeSlotLabel = activeSlot?.label || '存档';
  const [exporting, setExporting] = React.useState(false);
  async function exportChat() {
    const app = appRef.current;
    if (!app || !activeSlot || exporting) return;
    setExporting(true);
    try {
      const action = (companionMode || localReader) ? 'story_app_export_chat_history' : 'story_app_save_chat_history';
      const result = await callAppTool(app, action, { storyKey: activeSlot.storyKey });
      const file = result.structuredContent as { savedPath?: string; jsonl?: string; filename?: string } | undefined;
      if (result.isError || !file) {
        const error = result.content?.find(item => item.type === 'text');
        throw new Error(error?.text || '未收到导出文件');
      }
      if (file.savedPath) {
        setStatusMsg(`聊天记录已保存到 ${file.savedPath}`);
      } else if (file.jsonl && file.filename) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([file.jsonl], { type: 'application/x-ndjson' }));
        link.download = file.filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        setStatusMsg(`已请求下载 ${file.filename}`);
      } else {
        throw new Error('未收到导出文件');
      }
    } catch (error) {
      setStatusMsg(`导出聊天记录失败，${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  }

  const writerLabel = data.config.directorSubagentType === 'self'
    ? 'self'
    : !data.config.writerModel || data.config.writerModel === 'inherit' ? '跟随主窗' : data.config.writerModel;
  const writerReuse = data.config.writerLeaseMaxTurns !== 1;
  const enableRegexBeautify = data.config.enableRegexBeautify !== false;
  const writerDisabled = controls.waiting || switchingWriter;
  const beautify = (
    <div className="reader-field">
      {!companionMode && <span>正则美化</span>}
      <button
        className="btn composer-tool-btn"
        aria-label="正则美化"
        aria-pressed={enableRegexBeautify}
        onClick={() =>
          callTool('story_app_update_config', {
            enableRegexBeautify: !enableRegexBeautify,
          })
        }
        title="切换全局、预设和角色卡的正则美化（已持久化）"
      >
        {companionMode ? (enableRegexBeautify ? '正则：开' : '正则：关') : (enableRegexBeautify ? '开启' : '关闭')}
      </button>
    </div>
  );
  return (
    <div className="composer-toolbar">
      <div className="composer-toolbar-group">
        {(companionMode || phone) && controls.showRestore && (
          <button className="btn composer-tool-btn" onClick={onRestore}>← 恢复原回复</button>
        )}
        {hasCard && (
          <ReaderMenu kind="save" inline={companionMode} title={`存档 · ${activeSlotLabel}`} label={activeSlotLabel}>
            {!!data.chatSlots?.length && (
              <label className="reader-field">
                {!companionMode && <span>当前存档</span>}
                <select
                  className="input composer-tool-select"
                  aria-label="当前存档"
                  style={companionMode ? { minWidth: 96 } : undefined}
                  value={data.activeChatSlot || 'default'}
                  disabled={controls.blockSlots}
                  onChange={(e) =>
                    callTool('story_app_switch_chat_slot', { slotId: e.target.value }).then(ok => {
                      if (ok) setStatusMsg('已切换至选定存档');
                    })
                  }
                  title="切换该角色卡的历史聊天存档（旧记录全部保留）"
                >
                  {(data.chatSlots ?? []).map((slot) => (
                    <option key={slot.slotId} value={slot.slotId}>
                      {slot.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              className="btn composer-tool-btn"
              disabled={controls.blockSlots}
              onClick={async () => {
                const ok = await callTool('story_app_new_chat_slot', {});
                if (ok) setStatusMsg('已开启新存档（旧记录完好保留，随时可在下拉栏切回）');
              }}
              title="保留旧聊天记录，新建一个干净存档并重置初始状态"
            >
              {companionMode ? '+ 新存档' : '新建存档'}
            </button>
            {!phone && <>
            <label
              className={`btn composer-tool-btn${controls.blockSlots ? ' is-disabled' : ''}`}
              title="导入 SillyTavern 导出的 .jsonl 聊天记录（当前存档非空时自动创建新存档，绝不覆盖旧记录）"
            >
              {companionMode ? '导入ST记录' : '导入 ST 记录'}
              <input
                type="file"
                accept={companionMode ? undefined : '.jsonl,.ndjson,.txt,application/x-ndjson,text/plain'}
                disabled={controls.blockSlots}
                style={{ display: 'none' }}
                onChange={handleImportChatHistory}
              />
            </label>
            <button className="btn composer-tool-btn" disabled={controls.blockSlots || exporting || !activeSlot}
              title="导出当前存档的完整 SillyTavern 聊天记录（.jsonl）" onClick={exportChat}>
              {exporting ? '导出中…' : '导出 ST 记录'}
            </button>
            {activeSlot && <DeleteSlotButton slot={activeSlot} disabled={controls.blockSlots}
              callTool={callTool} setStatusMsg={setStatusMsg} />}
            </>}
          </ReaderMenu>
        )}
        <button
          className="btn composer-tool-btn composer-replay"
          disabled={controls.blockSend || (data.storyTurns?.length ?? 0) === 0}
          onClick={() => prepareReplay(data.storyTurns.at(-1))}
          title={canMessage ? '撤回最新一楼并将原指令填回输入框，按 Enter 重发' : '在已绑定对话的可写酒馆中重发'}
        >
          {companionMode ? '↻ ' : <ReaderIcon name="replay" />}
          {rollingBack ? '撤回中...' : '重Roll本楼'}
        </button>
        {extensionMenu !== undefined && (
          <button type="button" id="extensionsMenuButton" className="reader-menu-trigger composer-extensions"
            title="扩展菜单" aria-label="扩展菜单" popoverTarget="reader-extensions" hidden={!extensionMenu}>
            <ReaderIcon name="extensions" />
            <span>扩展<span className="extension-menu-suffix">菜单</span></span>
            <ReaderIcon name="down" />
          </button>
        )}
      </div>

      <div className="composer-toolbar-group">
        <ReaderMenu kind={localReader ? 'api' : 'writer'} inline={companionMode}
          title={localReader ? 'API设置' : `写手 · ${writerLabel}`}
          label={localReader ? 'API设置' : <>写手<span className="writer-model"> · {writerLabel}</span></>}>
          {phone ? <SharedWriterPicker phone settings={data.readerWriterSettings} appRef={appRef} config={data.config}
            status={data.readerWriter} disabled={writerDisabled} callTool={callTool} setStatusMsg={setStatusMsg} /> : localReader ? (
            <ApiSettings settings={data.readerWriterSettings} appRef={appRef} config={data.config}
              status={data.readerWriter} disabled={writerDisabled} callTool={callTool} setStatusMsg={setStatusMsg}>
              {beautify}
            </ApiSettings>
          ) : <>
          <label className="reader-field">
            {!companionMode && <span>写手类型</span>}
            <select
              className="input composer-tool-select"
              aria-label="写作子智能体类型"
              value={data.config.directorSubagentType ?? 'story-writer'}
              disabled={writerDisabled}
              onChange={(e) => {
                void handleSelectDirectorSubagent(e.target.value);
              }}
              title="切换写作子智能体（同步联动后台分析子体）：纯净默认版 / 加强破甲版 / 内置 self"
            >
              <option value="story-writer">纯净子体</option>
              <option value="story-writer-enhanced">加强破甲</option>
              <option value="self">内置 self</option>
            </select>
          </label>
          <label className="reader-field">
            {!companionMode && <span>写手模型</span>}
            <select
              className="input composer-tool-select"
              aria-label="写手模型档位"
              value={data.config.writerModel ?? 'inherit'}
              disabled={writerDisabled || data.config.directorSubagentType === 'self'}
              onChange={(e) => {
                void callTool('story_app_update_config', { writerModel: e.target.value });
              }}
              title="写手子智能体的模型档位：inherit 跟随主窗口模型（默认）；内置 self 始终跟随主窗口，不受此项影响"
            >
              {['inherit', 'pro', 'flash', 'flash_lite'].map(model => (
                <option key={model} value={model}>
                  {companionMode && '写手 · '}{model === 'inherit' ? '跟随主窗' : model}
                </option>
              ))}
            </select>
          </label>
          <div className="reader-field">
            {!companionMode && <span>跨轮复用</span>}
            <button
              className="btn composer-tool-btn"
              aria-label="跨轮复用"
              aria-pressed={writerReuse}
              disabled={writerDisabled}
              onClick={() => {
                const currentMax = data.config.writerLeaseMaxTurns ?? 8;
                const nextMax = currentMax === 1 ? 8 : 1;
                void callTool('story_app_update_config', { writerLeaseMaxTurns: nextMax });
              }}
              title={
                !writerReuse
                  ? '当前已关闭写手复用（每轮新建干净写手）。点击开启跨轮复用（默认 8 轮，可在「状态与设置 → 运行与存档」调整上限）'
                  : `当前已开启写手跨轮复用（上限 ${(data.config.writerLeaseMaxTurns ?? 8) === 0 ? '不限' : `${data.config.writerLeaseMaxTurns ?? 8} 轮`}）。点击关闭并切回每轮新建`
              }
            >
              {companionMode ? (writerReuse ? '复用：开' : '复用：关') : (writerReuse ? '开启' : '关闭')}
            </button>
          </div>
          </>}
          {(!localReader || phone) && beautify}
        </ReaderMenu>
      </div>
      {!companionMode && <div className="composer-status" title={statusMsg} data-writer-id={data.readerWriter?.writer}
        data-writer-round={data.readerWriter?.round} data-writer-reused={String(!!data.readerWriter?.reused)}
        data-writer-state={data.readerWriter?.phase}>
        {localReader && writerName(data.readerWriterSettings) && <span>{writerName(data.readerWriterSettings)} · </span>}
        {localReader && !controls.waiting && data.readerWriter?.phase === 'complete' && data.readerWriter.retained
          ? '写手 ' + data.readerWriter.writer + ' · 已写 ' + data.readerWriter.round + ' 轮' : statusMsg}
      </div>}
    </div>
  );
}
