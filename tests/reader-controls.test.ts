import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/core/types';
import { ReaderComposer } from '../src/ui/reader/ReaderComposer';
import { OpeningFloor } from '../src/ui/reader/OpeningFloor';
import { useReaderEdits } from '../src/ui/reader/useReaderEdits';
import { readerControls } from '../src/ui/reader/reader-controls';

const idle = {
  canMessage: true, rollingBack: false, updateFlowLocked: false, waiting: false,
  editingPlayer: false, editingTurn: false, editingOpening: false, jumpingGreeting: false, pendingSwipe: false,
};
const noop = () => {};

function composer({ waiting = false, companionMode = false, extMenuHasItems = false } = {}) {
  const props: ComponentProps<typeof ReaderComposer> = {
    visible: true,
    controls: readerControls({ ...idle, waiting }),
    readOnly: false, companionMode, mobileToolsOpen: false, setMobileToolsOpen: noop, onRestore: noop,
    draft: {
      composerRef: { current: null }, composerTextRef: { current: '下一句' }, composerText: '下一句',
      setComposerText: noop, sendTextToChat: noop,
    },
    shortcuts: {
      runtimeReady: true, sendingRef: { current: false }, runtimeRef: { current: null }, buttonOverrides: new Map(),
    },
    toolbar: {
      extensionMenu: extMenuHasItems,
      data: { config: createDefaultConfig(), storyTurns: [] },
      hasCard: true, statusMsg: '已同步', setStatusMsg: noop, callTool: async () => undefined,
      handleImportChatHistory: noop, prepareReplay: noop, handleSelectDirectorSubagent: noop, switchingWriter: false,
    },
  };
  return renderToStaticMarkup(createElement(ReaderComposer, props));
}

describe('reader controls', () => {
  it('keeps the draft editable while waiting and blocks another send or slot switch', () => {
    const html = composer({ waiting: true });
    expect(html).toMatch(/<textarea id="send_textarea"[^>]*>下一句/);
    expect(html).not.toMatch(/<textarea[^>]*disabled/);
    expect(html).toMatch(/id="send_but"[^>]*disabled/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>新建存档/);
  });

  it('hides the host menu until it has items and leaves mobile tools inline', () => {
    const desktop = composer();
    expect(desktop).toMatch(/id="extensionsMenuButton"[^>]*hidden/);
    expect(desktop).toContain('popover="auto"');
    const mobile = composer({ companionMode: true, extMenuHasItems: true });
    expect(mobile).toContain('id="extensionsMenuButton"');
    expect(mobile).not.toMatch(/id="extensionsMenuButton"[^>]*hidden/);
    expect(mobile).not.toContain('popover="auto"');
    expect(mobile).toContain('展开工具栏');
  });

  it('allows confirming the current player edit but blocks sending the bottom draft and switching saves', () => {
    const controls = readerControls({ ...idle, editingTurn: true, editingPlayer: true });
    expect(controls).toMatchObject({
      blockSend: true, blockEnter: true, blockSlots: true, allowArrows: false,
      blockHistory: true, blockPlayerEdit: true, blockPlayerSubmit: false,
    });
  });

  it('retains the recovery action for a pending swipe until another operation starts', () => {
    const pending = { ...idle, pendingSwipe: true };
    expect(readerControls(pending)).toMatchObject({
      showRestore: true, allowArrows: true, blockPlayerEdit: true, blockPlayerSubmit: true,
    });
    for (const lock of [{ waiting: true }, { updateFlowLocked: true }, { rollingBack: true }, { canMessage: false }]) {
      expect(readerControls({ ...pending, ...lock })).toMatchObject({ showRestore: false, allowArrows: false });
    }
  });
});

function HiddenOpening({ visible }: { visible: boolean }) {
  return createElement(OpeningFloor, {
    visible, showOpeningChrome: false, panelScope: 'card/slot', compatMesTextRef: null,
    compatMesTextHasExternalUi: true, allOpeningGreetings: [], openingGreetingIdx: 0, onSelectGreeting: noop,
    view: {
      activeCard: null, data: { config: createDefaultConfig(), storyTurns: [] }, edits: useReaderEdits(),
      renderer: { regexScripts: [], enableRegex: false, onSendMessage: noop },
      unknownTagMode: 'fold', proseBeautifierScripts: [], callTool: async () => undefined, setStatusMsg: noop,
      onEdited: noop, onFill: noop,
    },
  });
}

it('retains the script target when the opening is outside the visible page or another tab is open', () => {
  for (const visible of [true, false]) {
    const html = renderToStaticMarkup(createElement(HiddenOpening, { visible }));
    expect(html).toContain('id="chat"');
    expect(html).toContain('mesid="0"');
    expect(html).toContain('class="mes_text"');
    expect(html.includes('display:none')).toBe(!visible);
  }
});
