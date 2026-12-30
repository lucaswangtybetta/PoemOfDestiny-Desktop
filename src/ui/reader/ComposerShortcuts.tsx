import React, { type RefObject } from 'react';
import type { TavernHelperScriptButton } from '../../core/types';
import type { MvuZodRuntimeHandle } from '../MvuZodRuntimeHost';
import type { CardFrontendPayload } from '../TavernFrontendHost';
import { StoryToolButton } from './StoryToolButton';
import type { DockedLauncher } from './useComposerClearance';

export interface CardShortcuts {
  launchers?: readonly DockedLauncher[];
  helperScripts?: CardFrontendPayload['helperScripts'];
  buttonOverrides: ReadonlyMap<string, TavernHelperScriptButton[]>;
  runtimeReady: boolean;
  sendingRef: RefObject<boolean>;
  runtimeRef: RefObject<MvuZodRuntimeHandle | null>;
}

interface Shortcut {
  key: string;
  label: string;
  title: string;
  ariaLabel?: string;
  panelOpen?: boolean;
  disabled: boolean;
  activate: () => void;
}

const toolOrder = ['角色列表', '预设助手', '创意工坊'] as const;
type Tool = typeof toolOrder[number];

// Card scripts and docked launchers can expose the same tool under different labels.
// Shorten only the visible label. The script bridge needs the exact original button name.
export function toolFor(label: string): Tool | undefined {
  const name = label.trim().replace(/^命定/, '');
  if (name === '角色资料库') return '角色列表';
  return toolOrder.find(tool => tool === name);
}

interface Props extends CardShortcuts {
  localReader: boolean;
  waiting: boolean;
  statusLauncher?: React.ReactNode;
}

export function ComposerShortcuts({
  localReader, waiting, statusLauncher, launchers = [], helperScripts, buttonOverrides, runtimeReady, sendingRef, runtimeRef,
}: Props) {
  const tools = new Map<Tool, Shortcut>();
  const other: Shortcut[] = [];
  function add(action: Shortcut) {
    const tool = localReader && toolFor(action.label);
    if (!tool) other.push(action);
    else if (!tools.has(tool)) tools.set(tool, action);
  }

  for (const script of helperScripts ?? []) {
    const id = script.id;
    if (!script.enabled || script.button?.enabled === false || !id) continue;
    const buttons = buttonOverrides.get(id) ?? script.button?.buttons ?? [];
    buttons.forEach(({ name, visible }, index) => {
      if (!visible) return;
      add({
        key: JSON.stringify([id, name, index]), label: name, title: script.name,
        disabled: !runtimeReady || waiting || sendingRef.current,
        activate: () => {
          if (runtimeReady && !waiting && !sendingRef.current) runtimeRef.current?.clickButton(id, name);
        },
      });
    });
  }
  launchers.forEach(({ source, title, label, activate, disabled, panelOpen }, index) => {
    if (other.some(action => action.label === label)) return;
    add({
      key: title + index, title, label, ariaLabel: title, panelOpen, disabled: disabled || waiting,
      activate: () => { if (source.isConnected && !disabled && !waiting && !sendingRef.current) activate(); },
    });
  });

  return (
    <div id="qr--bar" className="script-shortcuts">
      {(statusLauncher || tools.size > 0) && (
        <div className="story-tools" role="group" aria-label="故事工具">
          {statusLauncher}
          {toolOrder.map(tool => {
            const action = tools.get(tool);
            return action && (
              <StoryToolButton key={tool} tool={tool} disabled={action.disabled} onClick={action.activate}
                aria-label={action.ariaLabel ?? action.label}
                aria-haspopup={tool === '创意工坊' ? undefined : 'dialog'}
                aria-expanded={tool === '预设助手' ? action.panelOpen : undefined}
                title={tool === '角色列表' ? '打开角色资料库' : action.title} />
            );
          })}
        </div>
      )}
      {other.map(action => (
        <button type="button" key={action.key} className="btn btn-xs" title={action.title}
          aria-label={action.ariaLabel} disabled={action.disabled} onClick={action.activate}>
          {action.label}
        </button>
      ))}
    </div>
  );
}
