// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React from 'react';
import { actionSections } from '../../core/story-panels';
import { characterFields, sheetName, type Field } from '../../core/character-sheet';
import { SheetArt } from '../illustration/SheetArt';

function CharacterSection({field}: {field: Field}) {
  const entries = field.value.trim().split(/\n\s*-\s+(?=(?:名称|名字|姓名|name)\s*[:：])/i);
  return <details className="story-sheet-section">
    <summary>{field.key}{entries.length > 1 && <small>{entries.length}</small>}</summary>
    {entries.map((entry, index) => <div key={index} className="story-sheet-entry">
      {entry.replace(/^\s*-\s+/, '').split('\n').map((line, i) => {
        const pair = /^([^:：]{1,16})[:：]\s*(.*)$/.exec(line.trim());
        return pair ? <div key={i}><b>{pair[1]}</b>{pair[2] === '|' ? '' : pair[2]}</div>
          : <div key={i}>{line.trim()}</div>;
      })}
    </div>)}
  </details>;
}

export function CharacterSheet({content, floorRef}: {content: string; floorRef?: string}) {
  const fields = characterFields(content);
  const { field: name, name: label } = sheetName(fields);
  const host = React.useRef<HTMLElement>(null);
  const profile = fields.filter(f => f !== name && !f.value.includes('\n') && f.value.length <= 48);
  const stats = fields.filter(f => /^(属性|资源)$/.test(f.key) && !profile.includes(f));
  const sections = fields.filter(f => f !== name && !profile.includes(f) && !stats.includes(f));
  // The character viewer matches Markdown list text in .mes_text. Give it a
  // dedicated replaceable text node between stable siblings. Ignore the local
  // view during its search so two sheets cannot consume one another's fields.
  const source = content.replace(/^[ \t]*[-+*][ \t]+/gm, '');
  return <article ref={host} className="story-character-card" data-info-card="char_info">
    <header data-char-info="local">
      <span>角色档案</span>
      <strong>{label}</strong>
      {floorRef && label && <SheetArt key={content} host={host} floorRef={floorRef} name={label} />}
    </header>
    <div key={content} className="story-character-slot">{source}</div>
    <div data-char-info="local" className="story-character-fields">
      {profile.map((field, i) => <div className="story-sheet-fact" key={i}>
        <b>{field.key}</b>{field.value.trim()}
      </div>)}
      {stats.map((field, i) => <div key={i} className="story-sheet-stats">
        {field.value.trim().split('\n').map((line, j) => <span key={j}>{line.trim()}</span>)}
      </div>)}
      {sections.map((field, i) => <CharacterSection field={field} key={i} />)}
      {fields.length === 1 && <span hidden>角色档案</span>}
    </div>
  </article>;
}

// This is the reading view for records without an applicable display rule,
// including historical floors outside a widget's maxDepth.
export function ActionSheet({content}: {content: string}) {
  const sections = actionSections(content);
  return <div className="story-action-card" data-info-card="action_info">
    {sections.map(({title, rows}, i) => <details key={i} open>
      <summary>{title}</summary>
      {rows.map((row, j) => <div className="story-action-row" key={j}>
        {row.split(/[|｜]/).map(s => s.trim()).filter(Boolean).map((cell, k) => {
          const pair = /^([^:：]{1,16})[:：]\s*(.+)$/.exec(cell);
          return <span key={k}>{pair ? <><b>{pair[1]}</b>{pair[2]}</> : cell}</span>;
        })}
      </div>)}
    </details>)}
  </div>;
}
