// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React from 'react';
import { READING_WIDTH_PERCENTAGES } from '../../core/types';
import type { AppToolCall, BootstrapData } from '../app-model';
import type { SettingsDrafts } from './useSettingsDrafts';
import { ThemeChoices } from './ThemeChoices';

interface AppearanceProps {
  onTypography?: () => void;
  localReader?: boolean;
  config: BootstrapData['config'];
  drafts: SettingsDrafts['appearance'];
  visibleFloorLimit: number;
  updateFlowLocked: boolean;
  callTool: AppToolCall;
  fullscreenSettings: React.ReactNode;
}

export function AppearanceSettings({
  config, drafts, visibleFloorLimit, updateFlowLocked, callTool, fullscreenSettings, localReader, onTypography,
}: AppearanceProps) {
  const {
    uiTheme, selectTheme, uiScale, proseFontSize, proseLineHeight, maxReadingWidth, readingWidth,
    draftUiScale, setDraftUiScale, draftFontSize, setDraftFontSize, draftLineHeight, setDraftLineHeight,
    authorsNoteDraft, setAuthorsNoteDraft, visibleFloorLimitDraft, setVisibleFloorLimitDraft,
  } = drafts;
  const enableRegexBeautify = config.enableRegexBeautify !== false;
  const unknownTagMode = config.unknownTagMode ?? 'fold';

  // 预览立即更新，松开鼠标或键盘后才写配置，避免拖动期间连续刷新侧栏。
  const commitScale = () => {
    if (draftUiScale === null) return;
    setDraftUiScale(null);
    void callTool('story_app_update_config', { uiScale: draftUiScale });
  };
  const commitFont = () => {
    if (draftFontSize === null) return;
    setDraftFontSize(null);
    void callTool('story_app_update_config', { proseFontSize: draftFontSize });
  };
  const commitLineHeight = () => {
    if (draftLineHeight === null) return;
    setDraftLineHeight(null);
    void callTool('story_app_update_config', { proseLineHeight: draftLineHeight });
  };

  return (
    <>
      {fullscreenSettings}
      <div className="card-box">
        <div className="row">
          <strong>外观与页面尺寸</strong>
          <button
            className="btn btn-xs"
            onClick={() => {
              setDraftUiScale(null);
              setDraftFontSize(null);
              setDraftLineHeight(null);
              selectTheme('classic', {
                uiScale: 100,
                proseFontSize: 14,
                ...(onTypography ? {readerTypography:null} : {}),
                proseLineHeight: 1.7,
                maxReadingWidth: 0,
                scrollToReplyStart: false,
              });
            }}
          >
            恢复默认
          </button>
        </div>
        <div className="theme-picker" role="group" aria-label="界面皮肤">
          <ThemeChoices localReader={localReader} uiTheme={uiTheme}
            updateFlowLocked={updateFlowLocked} selectTheme={selectTheme} />
        </div>
        <div className="row">
          <span className="muted">页面整体缩放：{uiScale}%</span>
          <input
            type="range"
            min={80}
            max={130}
            step={5}
            value={uiScale}
            onChange={(e) => setDraftUiScale(Number(e.target.value))}
            onPointerUp={commitScale}
            onKeyUp={commitScale}
          />
        </div>
        {onTypography ? <div className="row">
          <button className="btn" type="button" onClick={onTypography} disabled={updateFlowLocked}>字体与配色</button>
          <span className="muted">正文 {config.readerTypography?.prose?.size ?? proseFontSize} px · 角色对白 {config.readerTypography?.speech?.size ?? proseFontSize} px</span>
        </div> : <div className="row">
          <span className="muted">正文字号：{proseFontSize}px</span>
          <input
            type="range"
            min={12}
            max={22}
            step={1}
            value={proseFontSize}
            onChange={(e) => setDraftFontSize(Number(e.target.value))}
            onPointerUp={commitFont}
            onKeyUp={commitFont}
          />
        </div>}
        <div className="row">
          <span className="muted">正文行距：{proseLineHeight.toFixed(1)}</span>
          <input
            type="range"
            min={1.4}
            max={2.2}
            step={0.1}
            value={proseLineHeight}
            onChange={(e) => setDraftLineHeight(Number(Number(e.target.value).toFixed(1)))}
            onPointerUp={commitLineHeight}
            onKeyUp={commitLineHeight}
          />
        </div>
        <div className="row">
          <label htmlFor="reading-width" className="muted">阅读版心宽度</label>
          <select
            id="reading-width"
            className="input"
            style={{ width: 150 }}
            value={readingWidth}
            onChange={(e) =>
              callTool('story_app_update_config', {
                maxReadingWidth: e.target.value,
              })
            }
          >
            {typeof maxReadingWidth === 'number' && (
              <option value={readingWidth} disabled>原设置（{readingWidth}）</option>
            )}
            {READING_WIDTH_PERCENTAGES.map(width => (
              <option key={width} value={width}>{width}</option>
            ))}
          </select>
        </div>
        <div className="muted reading-width-note">窄侧栏自动用满宽度，展开后按所选比例显示。</div>
        <div className="row">
          <label htmlFor="reply-start">新回复定位到正文开头</label>
          <label className="st-switch">
            <input
              id="reply-start"
              type="checkbox"
              checked={Boolean(config.scrollToReplyStart)}
              disabled={updateFlowLocked}
              onChange={e => callTool('story_app_update_config', { scrollToReplyStart: e.target.checked })}
            />
            <span className="st-slider" />
          </label>
        </div>
        <div className="muted">收到新回复或重 Roll 结果时，从正文首行开始阅读。短回复下方会留白。</div>
      </div>

      <div className="card-box">
        <div className="row">
          <strong>作者注释（Author&apos;s Note）</strong>
          <label className="st-switch">
            <input
              type="checkbox"
              checked={Boolean(config.authorsNoteEnabled)}
              onChange={(e) =>
                callTool('story_app_update_config', {
                  authorsNoteEnabled: e.target.checked,
                })
              }
            />
            <span className="st-slider" />
          </label>
        </div>
        <div className="muted">
          不改角色卡或预设原文，随时注入短期导演提醒/文风微调（自动置于历史楼层末尾，支持宏与 EJS）。
        </div>
        <textarea
          className="textarea"
          placeholder="例如：接下来几轮保持舒缓温馨的日常互动节奏，重点刻画细节与眼神交流..."
          value={authorsNoteDraft}
          onChange={(e) => setAuthorsNoteDraft(e.target.value)}
          onBlur={() =>
            callTool('story_app_update_config', { authorsNote: authorsNoteDraft })
          }
        />
      </div>

      <div className="card-box">
        <strong>剧情渲染与世界书设置</strong>
        <div className="row">
          <span className="muted">启用预设/角色卡正则美化（持久化）</span>
          <label className="st-switch">
            <input
              type="checkbox"
              checked={enableRegexBeautify}
              onChange={(e) =>
                callTool('story_app_update_config', {
                  enableRegexBeautify: e.target.checked,
                })
              }
            />
            <span className="st-slider" />
          </label>
        </div>
        <div className="row">
          <div>
            <div>漏网未知标签兜底</div>
            <div className="muted">
              作者正则始终最先执行；仅当某自定义标签未被任何正则匹配时，按此策略兜底。
            </div>
          </div>
          <select
            className="input"
            style={{ width: 130, flexShrink: 0 }}
            value={unknownTagMode}
            onChange={(e) =>
              callTool('story_app_update_config', {
                unknownTagMode: e.target.value as 'fold' | 'keep' | 'hide',
              })
            }
          >
            <option value="fold">自动折叠（推荐）</option>
            <option value="keep">原样保留</option>
            <option value="hide">静默隐藏</option>
          </select>
        </div>
        <div className="row">
          <span className="muted">默认渲染最近楼层数（点击顶部按此步长加载更早楼层）</span>
          <input
            type="number"
            className="input"
            style={{ width: 72 }}
            min={2}
            max={200}
            step={1}
            value={visibleFloorLimitDraft}
            onChange={(e) => setVisibleFloorLimitDraft(e.target.value)}
            onBlur={() => {
              const v = parseInt(visibleFloorLimitDraft, 10);
              if (Number.isFinite(v)) {
                const clamped = Math.max(2, Math.min(200, v));
                setVisibleFloorLimitDraft(String(clamped));
                if (clamped !== visibleFloorLimit) {
                  callTool('story_app_update_config', { visibleFloorLimit: clamped });
                }
              } else {
                setVisibleFloorLimitDraft(String(visibleFloorLimit));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        <div className="row">
          <span className="muted">世界书触发冷却回合（0 = 每次命中均触发）</span>
          <input
            type="number"
            className="input"
            style={{ width: 72 }}
            min={0}
            max={50}
            value={config.cooldownTurns}
            onChange={(e) =>
              callTool('story_app_update_config', {
                cooldownTurns: Math.max(0, Number(e.target.value) || 0),
              })
            }
          />
        </div>
      </div>
    </>
  );
}
