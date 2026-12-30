import React from 'react';
import { UI_THEMES, type UiTheme } from '../../core/types';
import { ReaderIcon } from '../ReaderMenu';

const names: Record<UiTheme, string> = {
  classic: '星夜', day: '晨光', agy: '墨色', parchment: '青瓷', pine: '松岚',
};
const panelNames = { ...names, classic: '原版', day: '米白日间', agy: 'AGY 伪装' };

export interface ThemeChoiceProps {
  localReader?: boolean;
  uiTheme: UiTheme;
  updateFlowLocked: boolean;
  selectTheme: (theme: UiTheme) => void;
}

// The header and Appearance both reflect the saved config. Switching palettes
// must not navigate, reset the other appearance fields, or reopen the story.
export function ThemeChoices({
  uiTheme, localReader, updateFlowLocked, selectTheme, menuId,
}: ThemeChoiceProps & { menuId?: string }) {
  const labels = localReader ? names : panelNames;
  return UI_THEMES.map(id => (
    <button type="button" key={id} className={menuId ? 'theme-option' : 'btn theme-option'}
      data-swatch={id} aria-pressed={uiTheme === id} disabled={updateFlowLocked}
      popoverTarget={menuId} popoverTargetAction={menuId ? 'hide' : undefined}
      onClick={() => {
        if (uiTheme !== id) selectTheme(id);
      }}>
      <span className="theme-sample" aria-hidden="true" />
      {labels[id]}
      {menuId && uiTheme === id && <ReaderIcon name="check" />}
    </button>
  ));
}
