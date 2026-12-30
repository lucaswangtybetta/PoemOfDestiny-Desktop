import React, { useId, useState } from 'react';
import { fieldNames, sceneEntries, sceneFields, type FloorField } from '../../core/floor-fields';
import { inspectStatus, statusSelection, type StatusRow } from '../../core/floor-changes';
import type { TextSpan } from '../../core/text-ranges';
import { FolioIcon as Icon } from './AstrolabeIcons';
import { EditIcon } from './EditIcon';
import './astrolabe.css';

export interface FloorFieldControls {
  disabled: boolean;
  previous?: Record<string, unknown>;
  previousId?: string;
  loadSnapshot?: (id: string) => Promise<Record<string, unknown> | null>;
  open: (field: FloorField, button: HTMLButtonElement, selection?: TextSpan, path?: string) => void;
}

interface Props {
  fields: FloorField[];
  controls: FloorFieldControls;
}

function Source({ field, controls }: { field: FloorField; controls: FloorFieldControls }) {
  const name = fieldNames[field.kind];
  const start = field.bodyStart + field.body.length - field.body.trimStart().length;
  const selection = field.kind === 'memory' ? { start, end: start + field.body.trim().length } : undefined;
  return (
    <button
      type="button"
      className="ff-source"
      aria-label={'查看并编辑' + name + '原文'}
      disabled={controls.disabled}
      title={controls.disabled ? '等待本轮结束后可修改' : '只编辑这段原文'}
      onClick={(e) => controls.open(field, e.currentTarget, selection)}
    >
      <EditIcon />
      原文快改
    </button>
  );
}

export function BodyEdit({ fields, controls }: Props) {
  const bodies = fields.filter((field) => field.kind === 'body');
  if (!bodies.length) return null;
  return (
    <div className="ff-body-actions">
      {bodies.map((field) => {
        const name = bodies.length === 1 ? '正文快改' : '正文快改 · 第 ' + (field.ordinal + 1) + ' 段';
        return (
          <button
            type="button"
            className="ff-body-edit"
            key={field.ordinal}
            aria-label={name}
            title={controls.disabled ? '待本轮结束后可编辑' : '只修改这一段正文，保留其他字段'}
            disabled={controls.disabled}
            onClick={(event) => controls.open(field, event.currentTarget)}
          >
            <EditIcon />
            {name}
          </button>
        );
      })}
    </div>
  );
}

function SceneValues({ field, controls }: { field: FloorField; controls: FloorFieldControls }) {
  return (
    <div className="ff-scene-values">
      {sceneEntries(field).map(({ key, label, value, selection, icon }) => (
        <button
          key={key}
          type="button"
          className="ff-scene-value"
          disabled={controls.disabled}
          aria-label={'修改场景' + label + '，' + value}
          title={'定位到场景' + label}
          onClick={(event) => controls.open(field, event.currentTarget, selection, '场景' + label)}
        >
          <span className="ff-scene-key">
            <Icon name={icon} />
            {label}
          </span>
          <span className="ff-scene-text">{value}</span>
          <span className="ff-edit">
            <EditIcon />
          </span>
        </button>
      ))}
    </div>
  );
}

export function SceneHeader({ fields, controls, title }: Props & { title: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const notes = fields.filter((f) => f.kind === 'reasoning');
  const scenes = fields.filter((f) => f.kind === 'scene' && sceneEntries(f).length > 0);
  const { time, location, weather } = sceneFields(scenes[0]);
  const clock = time?.match(/(\d{1,2}:\d{2}(?::\d{2})?)$/)?.[0];
  const date = clock ? time.slice(0, -clock.length).replace(/[-\s·]+$/, '') : time;
  if (!notes.length && !scenes.length) return null;
  return (
    <>
      <header className="ff-cover">
        <svg className="ff-art" aria-hidden="true" viewBox="0 0 320 140" preserveAspectRatio="xMaxYMid meet">
          <use href="#tavern-folio-compass" width="320" height="140" />
        </svg>
        <div className="ff-titleline">
          <h2 className="ff-name" title={title}>
            <Icon name="quill" className="ff-quill" />
            <span>{title}</span>
          </h2>
          <span className="ff-rail" aria-hidden="true" />
          <button
            className="ff-trigger ff-veil"
            type="button"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => setExpanded(!expanded)}
          >
            {notes.length ? '思维链' : '场景'}
            <Icon name="angle" className="ff-tip" />
          </button>
        </div>
        {scenes.length > 0 && (
          <div className="ff-scene">
            <div className="ff-stamp">
              {time && (
                <span className="ff-when">
                  <Icon name="time" />
                  {date && <span>{date}</span>}
                  {clock && <time>{clock}</time>}
                </span>
              )}
              {weather && (
                <span className="ff-weather">
                  <Icon name="sun" />
                  {weather}
                </span>
              )}
            </div>
            {location && (
              <div className="ff-where">
                <Icon name="pin" />
                <span>{location}</span>
              </div>
            )}
          </div>
        )}
        <span className="ff-markedge" aria-hidden="true">
          <svg>
            <use href="#tavern-folio-flourish" />
          </svg>
        </span>
      </header>
      <section className="ff-sample" id={id} hidden={!expanded}>
        {expanded &&
          [...notes, ...scenes].map((field) => (
            <div className="ff-source-block" key={field.kind + field.ordinal}>
              <div className="ff-tools">
                <span>
                  <Icon name={field.kind === 'scene' ? 'pin' : 'quill'} />
                  {fieldNames[field.kind]}
                  {field.ordinal ? ' ' + (field.ordinal + 1) : ''}
                </span>
                <Source field={field} controls={controls} />
              </div>
              {field.kind === 'reasoning' && <div className="ff-reading">{field.body.trim()}</div>}
              {field.kind === 'scene' && <SceneValues field={field} controls={controls} />}
            </div>
          ))}
      </section>
    </>
  );
}

function valueAt(source: unknown, path: string[]) {
  for (const key of path) {
    if (!source || typeof source !== 'object' || !Object.hasOwn(source, key)) return undefined;
    source = (source as Record<string, unknown>)[key];
  }
  return source;
}

function showValue(value: unknown) {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
}

function rowText(
  row: StatusRow,
  scene: ReturnType<typeof sceneFields>,
  previous: FloorFieldControls['previous'],
) {
  const { path, op } = row;
  const title = path.join(' / ');
  const key = path.at(-1) ?? title;
  const label =
    key === '-'
      ? (path.at(-2) ?? title)
      : /^(?:额外|上限|基础|当前|最大值|等级|数值|加成)$/.test(key)
        ? path.slice(path.length > 3 ? -3 : -2).join('·')
        : key;
  const time = /^(?:时间|时刻|time)$/i.test(label);
  const place = /^(?:地点|位置|location)$/i.test(label);
  const icon = time
    ? 'time'
    : place
      ? 'pin'
      : /金钱|金[币額]|货币|银币|金币|money|gold/i.test(label)
        ? 'coin'
        : /钥匙|key/i.test(label)
          ? 'key'
          : 'star';
  const prior =
    row.old ?? valueAt(previous, path) ?? (time ? scene.time : place ? scene.location : undefined);
  const isDelta = op === 'delta' && typeof row.value === 'number';
  const removed = op === 'unset' || op === 'remove';
  const after =
    isDelta && typeof prior === 'number' ? prior + Number(row.value) : removed ? '已移除' : row.value;
  const difference = isDelta
    ? Number(row.value)
    : typeof prior === 'number' && typeof after === 'number'
      ? after - prior
      : undefined;
  let from = showValue(prior),
    to = showValue(after);
  let change = difference !== undefined ? (difference > 0 ? '+' : '') + String(difference) : '';
  if (time && from && to) {
    const parse = (value: string) => /^(.*?)(\d{1,2}):(\d{2})$/.exec(value);
    const a = parse(from),
      b = parse(to);
    if (a && b && a[1] === b[1]) {
      const minutes = (Number(b[2]) - Number(a[2])) * 60 + Number(b[3]) - Number(a[3]);
      change = (minutes > 0 ? '+' : '') + minutes + ' 分钟';
      from = a[2] + ':' + a[3];
      to = b[2] + ':' + b[3];
    }
  }
  if (place) {
    const tail = (s: string) => s.split(/[-／/]/).at(-1) || s;
    if (tail(from) !== tail(to)) {
      from = tail(from);
      to = tail(to);
    }
  }
  if (isDelta && prior === undefined) {
    to = change;
    change = '';
  }
  return {
    title,
    label,
    from,
    to,
    change,
    icon,
    tone: difference ? (difference > 0 ? 'ff-take' : 'ff-cost') : '',
    detail: [title, showValue(prior), showValue(after)].filter(Boolean).join(' · '),
  };
}

function StatusDetails({ field, fields, controls }: Props & { field: FloorField }) {
  const [more, setMore] = useState(false);
  const { rows, error } = React.useMemo(() => inspectStatus(field), [field]);
  const { previous, previousId, loadSnapshot } = controls;
  const [prior, setPrior] = useState<Record<string, unknown>>();
  // Load the earlier snapshot only while this section is expanded. The opening has no earlier turn.
  React.useEffect(() => {
    setPrior(undefined);
    if (previous || !previousId || !loadSnapshot) return;
    let active = true;
    void loadSnapshot(previousId)
      .then((value) => {
        if (active && value) setPrior(value);
      })
      .catch(() => {
        /* The original values remain editable when earlier data are unavailable. */
      });
    return () => {
      active = false;
    };
  }, [previous, previousId, loadSnapshot]);
  const scene = sceneFields(fields.find((f) => f.kind === 'scene'));
  return (
    <div className="ff-status-block">
      <div className="ff-tools">
        <span>
          {field.ordinal
            ? '第 ' + (field.ordinal + 1) + ' 段变更'
            : rows.length
              ? '点任一项可定位原值'
              : '本楼原文'}
        </span>
        <Source field={field} controls={controls} />
      </div>
      {(error || !rows.length) && <div className="ff-reading">{error || field.body.trim()}</div>}
      {(more ? rows : rows.slice(0, 4)).map((row, i) => {
        const { title, label, from, to, change, icon, tone, detail } = rowText(row, scene, previous ?? prior);
        return (
          <button
            type="button"
            key={i}
            className={'ff-item' + (from ? '' : ' ff-single')}
            disabled={controls.disabled}
            title={detail}
            aria-label={'编辑' + title + '原文'}
            onClick={(e) => controls.open(field, e.currentTarget, statusSelection(field, row), title)}
          >
            <span className="ff-label">
              <Icon name={icon} />
              <span>{label}</span>
            </span>
            {from && (
              <>
                <span className="ff-before">{from}</span>
                <Icon name="arrow" />
              </>
            )}
            <span className={'ff-after ' + (!change ? tone : '')}>{to}</span>
            <span className={'ff-difference ' + tone}>{change}</span>
            <span className="ff-edit">
              <EditIcon />
            </span>
          </button>
        );
      })}
      {rows.length > 4 && (
        <button type="button" className="ff-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? '收起更多变更' : '查看其余 ' + (rows.length - 4) + ' 项'}
          <Icon name="angle" className="ff-tip" />
        </button>
      )}
    </div>
  );
}

function Fold({
  type,
  count,
  children,
}: {
  type: 'status' | 'memory';
  count: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const memory = type === 'memory';
  return (
    <>
      <button
        className={'ff-trigger ' + (memory ? 'ff-memorybutton' : 'ff-changebutton')}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="ff-bhead">
          <Icon name={memory ? 'book' : 'shift'} />
          {fieldNames[type]}
        </span>
        <span className="ff-trail" aria-hidden="true" />
        <span className="ff-count">{count}</span>
        <Icon name="angle" className="ff-tip" />
      </button>
      <section id={id} className={memory ? 'ff-memory' : 'ff-log'} hidden={!open}>
        {open && children}
      </section>
    </>
  );
}

export function FloorNotes({ fields, controls }: Props) {
  const memory = fields.find((f) => f.kind === 'memory');
  const updates = fields.filter((f) => f.kind === 'status');
  const count = React.useMemo(
    () => fields.reduce((n, f) => n + (f.kind === 'status' ? inspectStatus(f).rows.length : 0), 0),
    [fields],
  );
  if (!memory && !updates.length) return null;
  return (
    <footer className="ff-foot">
      {updates.length > 0 && (
        <Fold type="status" count={count ? count + ' 项' : updates.length + ' 段'}>
          {updates.map((field) => (
            <StatusDetails key={field.ordinal} field={field} fields={fields} controls={controls} />
          ))}
        </Fold>
      )}
      {memory && (
        <Fold type="memory" count={memory.body.trim().length + ' 字'}>
          <div className="ff-recall">
            <Source field={memory} controls={controls} />
            <p className="ff-smallprose">{memory.body.trim()}</p>
          </div>
        </Fold>
      )}
    </footer>
  );
}
