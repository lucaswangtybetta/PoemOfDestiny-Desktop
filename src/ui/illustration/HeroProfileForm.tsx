import React, { useRef, useState } from 'react';
import {
  appearanceFields, appearanceGroups, appearanceIssue, appearanceMax, appearanceRequired,
  type AppearanceKey, type HeroAppearance,
} from '../../core/hero-appearance';
import type { ChatArtStatus } from '../../core/art-wardrobe';
import { ReaderIcon } from '../ReaderMenu';
import { ArtLayer } from './ArtLayer';
import { artError, artRequest } from './client';
import type { ArtAccess } from './gallery-client';
import './hero-profile.css';

// Keep the revision the user actually edited even if a focus refresh lands
// while the form is open. Saving is a local action, never a model request.
export function HeroProfileForm({ access, subject, close, onSaved }: {
  access: ArtAccess; subject: ChatArtStatus; close: () => void; onSaved: (next: ChatArtStatus) => void;
}) {
  const base = subject.base!;
  const [draft, setDraft] = useState<HeroAppearance>(base.fields);
  const [error, setError] = useState('');
  const [validate, setValidate] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const inputs = useRef<Partial<Record<AppearanceKey, HTMLInputElement>>>({});
  const dirty = appearanceFields.some(([key]) => draft[key].trim() !== base.fields[key]);
  async function save() {
    if (saving.current) return;
    setValidate(true);
    const bad = appearanceFields.find(([key]) => appearanceIssue(key, draft[key]));
    if (bad) { inputs.current[bad[0]]?.focus(); return; }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await artRequest<ChatArtStatus>(access.app, { ...access.scope, op: 'saveHeroProfile',
        name: subject.name, revision: subject.revision, fields: draft });
      if (!next?.player || !next.base?.saved) throw new Error('未能确认资料已保存，请重新打开核对。');
      onSaved(next);
    } catch (err) {
      setError(artError(err));
      saving.current = false;
      setBusy(false);
    }
  }
  return <ArtLayer title="主角基础资料" variant="hero-profile" close={close} busy={busy}>
    <div className="hp-body">
      <div className="hp-intro">
        <div className="hp-owner"><strong>{subject.name}</strong><span>{base.saved ? '当前存档' : '预填模板'}</span></div>
        <p>{base.saved ? '仅用于当前存档的主角生图。修改后请重新生图建档，已设头像会保留。' :
          '已带入现有特征，缺少的部分用示例补齐。逐项修改后保存，再点「生图建档」。'}</p>
      </div>
      {appearanceGroups.map(({ title, fields }, i) => <fieldset disabled={busy} key={title}>
        <legend><span aria-hidden="true">0{i + 1}</span>{title}</legend>
        <div className="hp-grid">
          {fields.map(([key, label, example]) => {
            const issue = validate && appearanceIssue(key, draft[key]);
            return <label key={key}>
              <span>{label}{appearanceRequired(key) && <i aria-hidden="true">*</i>}</span>
              <input type="text" spellCheck={false} autoComplete="off" aria-label={label} name={key}
                ref={node => { inputs.current[key] = node ?? undefined; }}
                maxLength={appearanceMax} placeholder={example} value={draft[key]} required={appearanceRequired(key)}
                aria-invalid={!!issue} aria-describedby={issue ? 'hp-' + key : undefined}
                onChange={event => {
                  const value = event.target.value;
                  setDraft(previous => ({ ...previous, [key]: value }));
                  setError('');
                }} />
              {issue && <small id={'hp-' + key} className="art-alert">{issue}</small>}
            </label>;
          })}
        </div>
      </fieldset>)}
    </div>
    {error && <p role="alert" className="art-alert">{error}</p>}
    <footer className="art-footer art-row">
      <small><i aria-hidden="true">*</i> 必填 · 保存时不会调用模型</small>
      <div className="art-tools">
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button type="button" disabled={busy || (base.saved && !dirty)} onClick={() => void save()} className="art-primary">
          <ReaderIcon name="save" />{busy ? '保存中…' : '保存基础资料'}
        </button>
      </div>
    </footer>
  </ArtLayer>;
}
