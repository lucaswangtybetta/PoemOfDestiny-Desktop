// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { type Dispatch, type RefObject, type SetStateAction } from 'react';
import { ComposerShortcuts, type CardShortcuts } from './ComposerShortcuts';
import { ReaderToolbar, type ToolbarProps } from './ReaderToolbar';
import { ReaderIcon } from '../ReaderMenu';
import { isReaderPhone } from '../companion-client';
import './phone-composer.css';
import type { ReaderControls } from './reader-controls';

interface ReaderComposerProps {
  visible: boolean;
  controls: ReaderControls;
  readOnly: boolean;
  companionMode: boolean;
  mobileToolsOpen: boolean;
  setMobileToolsOpen: Dispatch<SetStateAction<boolean>>;
  draft: {
    composerRef: RefObject<HTMLTextAreaElement | null>;
    composerTextRef: RefObject<string>;
    composerText: string;
    setComposerText: (value: string) => void;
    sendTextToChat: (text: string) => void;
  };
  shortcuts: CardShortcuts;
  statusLauncher?: React.ReactNode;
  generationReceipt?: { status?: number; time: string; excerpt: string };
  toolbar: ToolbarProps;
  breakline?: {
    model?: string;
    configured?: boolean;
    send: (draft: string) => void;
  };
  onRestore: () => void;
}

export function ReaderComposer({
  visible, controls, readOnly, companionMode, mobileToolsOpen, setMobileToolsOpen, draft, shortcuts,
  statusLauncher, generationReceipt, toolbar, breakline, onRestore,
}: ReaderComposerProps) {
  const { canMessage, waiting } = controls;
  const phone = isReaderPhone();
  const menuId = React.useId();
  const menu = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!visible && menu.current?.matches(':popover-open')) menu.current.hidePopover();
  }, [visible]);
  const { composerRef, composerTextRef, composerText, setComposerText, sendTextToChat } = draft;

  function sendDraft() {
    if (!visible) return;
    // 卡片脚本能通过 #send_textarea 写入后立刻点击 #send_but，React 此时可能尚未更新。
    setMobileToolsOpen(false);
    sendTextToChat(composerRef.current?.value ?? composerTextRef.current);
  }

  // Keep the same script mounts and controls in the drawer. Duplicating them
  // would leave two #qr--bar targets and execute helper actions twice.
  const tools = <ComposerShortcuts {...shortcuts} localReader={Boolean(toolbar.localReader)} waiting={waiting}
    statusLauncher={!phone && visible && statusLauncher} />;
  const footer = <ReaderToolbar {...toolbar} companionMode={companionMode} controls={controls} onRestore={onRestore} />;
  const specialSend = breakline && <button type="button" className="btn breakline-send" id="breakline_send_but"
    aria-label="破线发送"
    title={phone ? '破线发送 · 使用电脑端破线 API' : breakline.model ? '仅使用破线 API · ' + breakline.model : '打开破线发送设置'}
    disabled={!visible || (breakline.configured ? controls.blockSend : controls.blockSlots)}
    onClick={() => breakline.send(composerRef.current?.value ?? composerTextRef.current)}>
    {phone ? <><svg className="phone-breakline-heart" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24">
      <path fill="currentColor" d="M12 21.3C10 19.65 2 14.2 2 8.45 2 5.3 4.4 3 7.45 3 9.38 3 11 3.94 12 5.5 13 3.94 14.62 3 16.55 3 19.6 3 22 5.3 22 8.45c0 5.75-8 11.2-10 12.85Z"/>
    </svg><span>破线发送</span></> : <><ReaderIcon name="breakline" />破线发送</>}
  </button>;
  const receipt = generationReceipt && (
    <details className="muted">
      <summary>最近一次副模型返回 · {generationReceipt.status ? `HTTP ${generationReceipt.status}` : '转发工具未返回'} · {generationReceipt.time}</summary>
      <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{generationReceipt.excerpt || '没有可显示的模型回复正文。'}</div>
    </details>
  );

  return (
    <div id="send_form" style={visible ? undefined : { display: 'none' }} className={companionMode
      ? `composer-dock${mobileToolsOpen ? ' cm-tools-open' : ''}`
      : 'composer-dock desktop-composer' + (phone ? ' phone-composer' : '')}>
      {!phone && tools}
      {controls.showRestore && !phone && (
        <div style={{ marginBottom: 4 }}>
          <button className="btn btn-xs" onClick={onRestore}>← 恢复原回复</button>
        </div>
      )}
      {!phone && receipt}
      {phone && <div className="phone-tools-line" role="group" aria-label="快捷操作">
        {visible && statusLauncher}
        <button type="button" className="phone-more" aria-label="更多工具" title="更多工具"
          aria-haspopup="dialog" popoverTarget={menuId}><ReaderIcon name="floor" /></button>
        {specialSend}
      </div>}
      <div className="composer-row">
        {companionMode && (
          <button
            type="button"
            className={`cm-tools-toggle ${mobileToolsOpen ? 'is-open' : ''}`}
            onClick={() => setMobileToolsOpen((v) => !v)}
            title={mobileToolsOpen ? '收起工具栏' : '展开存档 / 重Roll / 模式工具栏'}
            aria-label={mobileToolsOpen ? '收起工具栏' : '展开工具栏'}
            aria-expanded={mobileToolsOpen}
          >
            {mobileToolsOpen ? '✕' : '⚙'}
          </button>
        )}
        <textarea
          id="send_textarea"
          ref={composerRef}
          className="composer-input"
          rows={1}
          placeholder={
            canMessage
              ? phone ? '输入行动…' : toolbar.localReader ? (toolbar.data.readerWriterSettings?.provider === 'openai'
                ? '输入行动，回车发送给 API 写手' : '输入行动，回车发送给独立写手') : companionMode ? '输入对话或行动...' : '输入对话或行动…'
              : readOnly
                ? '只读预览中，重开面板并点「载入酒馆」即可编辑'
                : '请从已有对话打开酒馆侧栏以发送消息'
          }
          value={composerText}
          disabled={controls.blockDraft}
          onChange={(e) => {
            composerTextRef.current = e.target.value;
            setComposerText(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (controls.blockEnter || controls.waiting) return;
              sendDraft();
            }
          }}
        />
        {!phone && specialSend}
        <button
          id="send_but"
          className="btn btn-primary composer-send"
          disabled={!visible || controls.blockSend}
          style={companionMode ? { opacity: composerText.trim() ? 1 : 0.65 } : undefined}
          onClick={sendDraft}
        >
          {toolbar.localReader && <ReaderIcon name="send" />}发送
        </button>
      </div>
      {phone ? (
        <div ref={menu} id={menuId} popover="auto" className="phone-tools" role="dialog" aria-label="更多工具"
          onClick={e => {
            const action = (e.target as Element).closest('#qr--bar button, .composer-replay');
            if (action && !action.hasAttribute('disabled') && e.currentTarget.matches(':popover-open')) {
              e.currentTarget.hidePopover();
            }
          }}>
          <div className="phone-tools-heading">
            <strong>更多工具</strong>
            <button type="button" popoverTarget={menuId} popoverTargetAction="hide" aria-label="收起工具">
              <ReaderIcon name="down" />
            </button>
          </div>
          {tools}
          {footer}
          {receipt}
        </div>
      ) : footer}
    </div>
  );
}
