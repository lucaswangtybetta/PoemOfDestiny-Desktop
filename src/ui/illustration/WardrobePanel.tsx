// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { isReaderPhone } from '../companion-client';
import React, { useEffect, useState } from 'react';
import { fieldLabel, titleFor, wardrobeFields, type ArchiveEdit, type ArtCard, type Wardrobe,
  type WardrobeKind, type WardrobeField } from '../../core/art-wardrobe';
import type { ArtScope } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { ReaderIcon } from '../ReaderMenu';
import { artError, artRequest } from './client';

interface Props {
  app: AppRpcClient;
  scope: ArtScope;
  kind: WardrobeKind;
}

const short = (key: WardrobeField) => key === 'ownerName' || key === 'zhName' || key === 'enName';

function FieldName({ field }: { field: WardrobeField }) {
  const label = fieldLabel(field);
  const parts = label.match(/^(.*?)(N?SFW)(.*)$/);
  if (!parts) return <span>{label}</span>;
  return <span className="art-body-field">{parts[1]}<b data-mode={parts[2]}>{parts[2]}</b>{parts[3]}</span>;
}

export function WardrobePanel({ app, scope, kind }: Props) {
  const phone = isReaderPhone();
  const [book, setBook] = useState<Wardrobe>();
  const [draft, setDraft] = useState<ArchiveEdit>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [term, setTerm] = useState('');
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState('');
  const { cardId, chatSlot } = scope;
  const label = kind === 'character' ? '角色' : '服装';
  useEffect(() => {
    if (!cardId) return;
    let live = true;
    setError('');
    void artRequest<Wardrobe>(app, { op: 'wardrobe', cardId, chatSlot })
      .then(data => { if (live) setBook(data); }).catch(e => { if (live) setError(artError(e)); });
    return () => { live = false; };
  }, [app, cardId, chatSlot, reload]);
  useEffect(() => {
    // Do not update the revision beneath an open editor. Its original
    // revision still protects an unsaved draft from a concurrent rebuild.
    if (!book?.building || draft || busy) return;
    const timer = setTimeout(() => setReload(n => n + 1), 1350);
    return () => clearTimeout(timer);
  }, [book, draft, busy]);
  if (!cardId) return <p>进入存档后可以查看本存档的角色和服装生图档案。</p>;
  const cards = book?.cards.filter(c => c.kind === kind) ?? [];
  const shown = cards.filter(c => [c.fields.zhName, c.fields.enName, c.fields.ownerName].join(' ').toLowerCase().includes(term.trim().toLowerCase()));
  function edit(card?: ArtCard) {
    setDraft(card ?? { kind, enabled: true, global: false, fields: {} });
    setError('');
    setNotice('');
  }
  async function change(action: { card: ArchiveEdit } | { id: string }) {
    if (!book || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await artRequest<Wardrobe>(app, { op: 'card' in action ? 'saveCard' : 'removeCard',
        ...scope, ...action, revision: book.revision });
      setBook(data);
      setNotice('card' in action ? '已保存「' + titleFor(action.card) + '」。' : '已删除生图档案。');
      setDraft(undefined);
    } catch (e) { setError(artError(e)); }
    finally { setBusy(false); }
  }
  function refresh() {
    setNotice('');
    setReload(n => n + 1);
  }
  return <>
    <div className="art-archive-top">
      <div className="art-row">
        <h3><ReaderIcon name={kind === 'character' ? 'cards' : 'save'} />{draft ? (draft.id ? '编辑' : '新增') + label : label + '生图档案 · ' + cards.length}</h3>
        <div className="art-tools">
          <button type="button" className="art-flat" onClick={refresh} disabled={busy}><ReaderIcon name="refresh" />刷新生图档案</button>
          {!phone && !draft && <button type="button" onClick={() => edit()} disabled={busy || !book}>新增{label}</button>}
        </div>
      </div>
      {error && <div role="alert" className="art-alert">{error}</div>}
      {!error && (notice || book?.building) && <div role="status" className="art-status">
        {notice || '正在生图建档，完成后会自动更新。'}
      </div>}
    </div>
    {draft ? <>
      <fieldset disabled={busy} key="editor">
        <section>
          {kind === 'character' && <small>人物特征与五官按视角取用。上、下半身分别按提示词选择 SFW、NSFW 或隐藏。</small>}
          <div className="art-grid">
            {wardrobeFields[kind].map(field => {
              const props = {
                'aria-label': fieldLabel(field), value: draft.fields[field] ?? '', maxLength: short(field) ? 96 : 1200,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  setDraft({ ...draft, fields: { ...draft.fields, [field]: e.target.value } }),
              };
              return <label key={field} className={field === 'ownerName' || field === 'traits' ? 'art-wide' : ''}>
                <FieldName field={field} />
                {short(field) ? <input {...props} list={field === 'ownerName' ? 'art-owners' : undefined} /> :
                  <textarea {...props} rows={2} spellCheck={false} placeholder="英文提示词，用逗号分隔" />}
              </label>;
            })}
            <datalist id="art-owners">{book?.cards.filter(c => c.kind === 'character').map(c =>
              <option key={c.id} value={titleFor(c)} />)}</datalist>
          </div>
          <div className="art-tools">
            <label><input type="checkbox" checked={draft.enabled} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} />启用</label>
            <label><input type="checkbox" checked={draft.global} onChange={e => setDraft({ ...draft, global: e.target.checked })} />所有存档共享</label>
          </div>
          <small>默认仅在当前角色卡的当前存档中使用。下次点击正文里的「生图」时会读取最新生图档案。</small>
        </section>
      </fieldset>
      <footer className="art-footer"><div className="art-row">
        <button type="button" disabled={busy} onClick={() => { setDraft(undefined); setError(''); }}>取消</button>
        <button type="button" className="art-primary" disabled={busy || !titleFor(draft).trim()} onClick={() => void change({ card: draft })}>
          <ReaderIcon name="save" />保存生图档案
        </button>
      </div></footer>
    </> : <fieldset disabled={busy} key="cards">
      {!!cards.length && <input type="search" aria-label="搜索生图档案" placeholder="按中英文名称或归属人查找" value={term} onChange={e => setTerm(e.target.value)} />}
      {!book ? !error && <p>正在读取生图档案…</p> : !shown.length && <section>
        <p>{cards.length ? '没有匹配的生图档案。' : '当前存档还没有' + label + '生图档案。'}</p>
        {!cards.length && <small>点击楼层底部的「生图建档」可提取本楼人物的外貌和服装。只想处理一个人时，点击角色姓名旁的「生图建档」。{!phone && '也可以在这里手动添加。'}</small>}
      </section>}
      {shown.map(card => <section key={card.id} className="art-card" data-enabled={card.enabled}>
        <div className="art-row">
          <div><h3>{titleFor(card)}</h3>
            <small>{[card.fields.zhName && card.fields.enName, card.fields.ownerName, card.global ? '全局共享' : '当前存档',
              card.fromLibrary ? '来源 角色资料库' : card.fromFloor != null && '来源 #' + card.fromFloor].filter(Boolean).join(' · ')}</small>
          </div>
          {!phone && <div className="art-tools">
            <label><input type="checkbox" aria-label={'启用' + titleFor(card)} checked={card.enabled}
              onChange={e => void change({ card: { ...card, enabled: e.target.checked } })} />启用</label>
            <button type="button" onClick={() => edit(card)}>编辑</button>
            <button type="button" className="art-flat" onClick={() => {
              if (window.confirm('确定删除' + (card.global ? '所有存档共享的' : '') + '「' + titleFor(card) + '」生图档案吗？已生成的图片会保留。')) void change({ id: card.id });
            }}>删除</button>
          </div>}
        </div>
        <dl>{wardrobeFields[kind].filter(key => !short(key)).map(key =>
          <div key={key}><dt><FieldName field={key} /></dt><dd>{card.fields[key] || <small>未填写</small>}</dd></div>)}</dl>
      </section>)}
    </fieldset>}
  </>;
}
