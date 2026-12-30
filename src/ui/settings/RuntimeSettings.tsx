// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React from 'react';
import { DEFAULT_WRITER_CONTEXT_TOKENS } from '../../core/types';
import { DeleteSlotButton } from '../reader/DeleteHistoryButton';
import { ReaderWriterControls } from '../reader/ReaderWriterControls';
import type { BootstrapData } from '../app-model';
import type { SettingsActions } from './useSettingsDrafts';

interface RuntimeSettingsProps {
  data: Pick<BootstrapData, 'config' | 'chatSlots' | 'activeChatSlot' | 'readerWriter' | 'readerWriterSettings'>;
  activeCard: Pick<BootstrapData['cards'][number], 'name'> | null;
  actions: Pick<SettingsActions, 'appRef' | 'callTool' | 'setStatusMsg'>;
  pendingSend: boolean;
  localReader?: boolean;
  updateFlowLocked: boolean;
  writerSwitchLocked: boolean;
  handleSelectDirectorSubagent: (value: string) => Promise<void>;
}

export function RuntimeSettings({
  data, activeCard, actions, pendingSend, updateFlowLocked, writerSwitchLocked, handleSelectDirectorSubagent, localReader,
}: RuntimeSettingsProps) {
  const { callTool, setStatusMsg } = actions;
  const slotsLocked = pendingSend || updateFlowLocked;
  return (
    <>
      {activeCard && (data.chatSlots?.length ?? 0) > 0 && (
        <div className="card-box">
          <div className="row">
            <strong>多周目存档管理（{activeCard.name}）</strong>
            <button
              className="btn btn-xs btn-primary"
              disabled={slotsLocked}
              onClick={async () => {
                const ok = await callTool('story_app_new_chat_slot', {});
                if (ok) setStatusMsg('已开启新周目（旧周目记录完好保留）');
              }}
            >
              + 开启新周目
            </button>
          </div>
          {(data.chatSlots ?? []).map((slot) => {
            const isCurrent = (data.activeChatSlot || 'default') === slot.slotId;
            return (
              <div key={slot.slotId} className="row">
                <span className={isCurrent ? '' : 'muted'}>
                  {isCurrent ? '● ' : ''}
                  {slot.label}
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {!isCurrent && (
                    <button
                      className="btn btn-xs"
                      disabled={slotsLocked}
                      onClick={() =>
                        callTool('story_app_switch_chat_slot', { slotId: slot.slotId })
                      }
                    >
                      切换
                    </button>
                  )}
                  <DeleteSlotButton slot={slot} disabled={slotsLocked} callTool={callTool} setStatusMsg={setStatusMsg} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {localReader ? (
        <div className="card-box">
          <strong>侧栏发送与写手</strong>
          <p>点击「发送」或按 Enter 续写，Shift + Enter 换行。单条回复自动保存，多条回复选中后保存。所有角色卡共用此设置。</p>
          <ReaderWriterControls settings={data.readerWriterSettings} appRef={actions.appRef} config={data.config} status={data.readerWriter} disabled={writerSwitchLocked || pendingSend}
            callTool={callTool} setStatusMsg={setStatusMsg} />
        </div>
      ) : (
      <div className="card-box">
        <strong>运行架构（单窗口导演模式）</strong>
        <div className="row runtime-setting-row">
          <div>
            <div>单窗口导演模式（已启用 · 推荐默认 Agent + <code>/pod</code>）</div>
            <div className="muted">
              主窗口零注入、不刷屏左侧列表；写手子智能体跨轮复用，只在用满轮数、上下文超限或故事上下文变更（换卡、换人设、改楼层、回滚）时才销毁重建。后台分析子智能体仍然用完即毁。
            </div>
          </div>
          <span className="mem-badge full" style={{ flexShrink: 0 }}>
            {data.config.directorSubagentType === 'self'
              ? '内置 self'
              : data.config.directorSubagentType === 'story-writer-enhanced'
                ? '加强版子智能体'
                : 'story-writer'}
          </span>
        </div>
        <div className="row runtime-setting-row" style={{ marginTop: 8 }}>
          <div>
            <div>写作子智能体类型</div>
            <div className="muted">
              默认使用插件纯净子智能体 <code>story-writer</code>（无破甲词、无编程助手系统提示干扰）；可选切换为加强版子智能体（同步联动写作与后台分析子体）或内置 <code>self</code>。
            </div>
          </div>
          <select
            className="input runtime-setting-select"
            value={data.config.directorSubagentType ?? 'story-writer'}
            disabled={writerSwitchLocked}
            onChange={(e) => {
              void handleSelectDirectorSubagent(e.target.value);
            }}
          >
            <option value="story-writer">插件 story-writer（默认 · 纯净隔离）</option>
            <option value="story-writer-enhanced">插件 加强版子智能体（内置破甲词）</option>
            <option value="self">内置 self（可选备选）</option>
          </select>
        </div>
        <div className="row runtime-setting-row" style={{ marginTop: 8 }}>
          <div>
            <div>子智能体落盘方式</div>
            <div className="muted">
              默认使用「纯文本直出 + Stop 钩子自动落盘」：子智能体全程零工具调用，直接流式输出纯文本正文，由本地 Stop 钩子自动落盘至侧边栏再返回极简 1 行回执；也可随时切回经典 <code>story_commit_turn</code> 工具提交。跨轮复用的写手在两种方式下都同样有效。
            </div>
          </div>
          <select
            className="input runtime-setting-select"
            value={data.config.writerCommitMode ?? 'plain_text_stop_hook'}
            disabled={pendingSend}
            onChange={async (e) => {
              const nextMode =
                e.target.value === 'mcp_tool'
                  ? 'mcp_tool'
                  : 'plain_text_stop_hook';
              const ok = await callTool('story_app_update_config', {
                writerCommitMode: nextMode,
              });
              setStatusMsg(
                ok
                  ? nextMode === 'plain_text_stop_hook'
                    ? '已切换为「纯文本直出 + Stop 钩子自动落盘」（默认 · 零工具调用）'
                    : '已切换为「MCP 工具提交（story_commit_turn）」'
                  : '切换子智能体落盘方式失败',
              );
            }}
          >
            <option value="plain_text_stop_hook">纯文本直出 + Stop 钩子自动落盘（默认 · 零工具调用）</option>
            <option value="mcp_tool">MCP 工具提交（经典 · story_commit_turn）</option>
          </select>
        </div>
        <div className="row runtime-setting-row" style={{ marginTop: 8 }}>
          <div>
            <div>写手模型档位</div>
            <div className="muted">
              传给 <code>invoke_subagent</code> 的 <code>Model</code>：默认 <code>inherit</code> 跟随主窗口所选模型；也可让写手单独用 <code>pro</code> / <code>flash</code> / <code>flash_lite</code>，主窗口保持轻量模型。内置 <code>self</code> 始终跟随主窗口，此项不生效。
            </div>
          </div>
          <select
            className="input runtime-setting-select"
            value={data.config.writerModel ?? 'inherit'}
            disabled={
              writerSwitchLocked ||
              data.config.directorSubagentType === 'self'
            }
            onChange={(e) => {
              void callTool('story_app_update_config', { writerModel: e.target.value });
            }}
          >
            <option value="inherit">inherit（默认 · 跟随主窗口）</option>
            <option value="pro">pro（强推理）</option>
            <option value="flash">flash（轻量快速）</option>
            <option value="flash_lite">flash_lite（极速低耗）</option>
          </select>
        </div>
        <div className="row runtime-setting-row" style={{ marginTop: 8 }}>
          <div>
            <div>写手复用上限（轮）</div>
            <div className="muted">
              同一个写手子智能体最多连续服务多少轮。达到上限后，下一轮会销毁旧写手、重新派发一个干净写手（上下文全量重拼）。
            </div>
          </div>
          <select
            className="input runtime-setting-select"
            value={String(data.config.writerLeaseMaxTurns ?? 8)}
            disabled={writerSwitchLocked}
            onChange={(e) => {
              void callTool('story_app_update_config', { writerLeaseMaxTurns: Number(e.target.value) });
            }}
          >
            <option value="1">关闭复用（每轮新建）</option>
            <option value="2">2 轮</option>
            <option value="4">4 轮</option>
            <option value="8">8 轮（默认）</option>
            <option value="16">16 轮</option>
            <option value="32">32 轮</option>
          </select>
        </div>
        <div className="row runtime-setting-row" style={{ marginTop: 8 }}>
          <div>
            <div>写手复用上限（上下文）</div>
            <div className="muted">
              写手子智能体的上下文占用上限（token）。达到上限后，下一轮同样销毁重建，避免上下文越滚越厚拖慢落笔。
            </div>
          </div>
          <select
            className="input runtime-setting-select"
            value={String(data.config.writerLeaseMaxContextTokens ?? DEFAULT_WRITER_CONTEXT_TOKENS)}
            disabled={writerSwitchLocked}
            onChange={(e) => {
              void callTool('story_app_update_config', {
                writerLeaseMaxContextTokens: Number(e.target.value),
              });
            }}
          >
            <option value="50000">5 万 token</option>
            <option value="100000">10 万 token</option>
            <option value="200000">20 万 token（默认）</option>
            <option value="400000">40 万 token</option>
          </select>
        </div>
      </div>
      )}
    </>
  );
}
