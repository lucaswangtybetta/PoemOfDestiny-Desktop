import { describe, expect, it } from 'vitest';
import {
  floorFields,
  replaceFloorField,
  sceneEntries,
  withoutFloorFields,
  type FieldKind,
} from '../src/core/floor-fields.js';
import { inspectStatus, statusSelection } from '../src/core/floor-changes.js';
import { applyMvuUpdates } from '../src/core/mvu-engine.js';
import { updateFloorField } from '../src/agy/floor-field-update.js';
import type { StoryTurn } from '../src/core/types.js';

function floor(text: string, extra: Partial<StoryTurn> = {}): StoryTurn {
  return { turnId: 'strata', index: 1, createdAt: '', narrative: text, ...extra };
}

function edit(kind: FieldKind, original: string, raw: string, ordinal = 0) {
  return { kind, original, raw, ordinal };
}
const sourceOf = (ops: unknown[]) =>
  '<UpdateVariable>\r\n<Analysis>08:00 _.add("银币", -200)</Analysis>\r\n<JSONPatch>' +
  JSON.stringify(ops, null, 2).replace(/\n/g, '\r\n') +
  '</JSONPatch>\r\n</UpdateVariable>';
const time = { op: 'replace', path: '/世界/时间', value: '周一-08:00' };
const cost = { op: 'delta', path: '/银币', value: -12 };

describe('original text positions', () => {
  it('selects gametxt contents, preserves real tags, and skips sample, widget and note copies', () => {
    const story = '沿着石桥往回走。\r\n\r\n<guide><thoughts>小路</thoughts>快看。</guide>';
    const example = '<gametxt>示例</gametxt>';
    const prefix =
      '<recorder_thinking>模板 ' +
      example +
      ' <gametxt> 开头</recorder_thinking>' +
      '<!-- ' +
      example +
      ' --><script>const example="' +
      example +
      '";</script>' +
      '`' +
      example +
      '`<tp>周一 07:30 @ 码头 | 晴</tp>';
    const first = '<GameTxt source="card">\r\n  ' + story + '\r\n</GameTxt>';
    const second = '<gametxt>同一楼的第二段。</gametxt>';
    const memo = '<summary>初次遇见。</summary>';
    const source = prefix + first + second + memo;
    const all = floorFields(source);
    expect(all.filter((f) => f.kind === 'body').map((f) => f.raw)).toEqual([story, '同一楼的第二段。']);
    expect(withoutFloorFields(source, all)).toContain(first + second);
    const change = edit('body', story, story.replace('石桥', '栈桥').replaceAll('\r\n', '\n'));
    expect(replaceFloorField(floor(source), change).narrative).toBe(source.replace('石桥', '栈桥'));
    expect(
      replaceFloorField(floor(source), edit('body', '同一楼的第二段。', '改第二段。', 1)).narrative,
    ).toBe(source.replace('同一楼的第二段。', '改第二段。'));
  });

  it('ignores postscript examples and templates when numbering editable bodies', () => {
    const fake = '<gametxt>样例</gametxt>';
    const source =
      '<template>' +
      fake +
      '</template><recorder_body><gametxt>实际正文</gametxt></recorder_body>' +
      '<recorder_after_format>' +
      fake +
      '<summary>尾注</summary></recorder_after_format>';
    const fields = floorFields(source);
    expect(fields.filter((f) => f.kind === 'body').map((f) => f.raw)).toEqual(['实际正文']);
    expect(fields.find((f) => f.kind === 'memory')?.body).toBe('尾注');
    expect(replaceFloorField(floor(source), edit('body', '实际正文', '新段落')).narrative).toBe(
      source.replace('实际正文', '新段落'),
    );
  });

  it('allows only the canonical blank line difference between stored prose and its display copy', () => {
    const prose = '前文。\n\n\n\n后文。';
    const changed = prose.replace('后文', '下文');
    const full = '<gametxt>' + prose + '</gametxt>';
    const withUpdate = full + '<update>_.set("x",1)</update>';
    const turn = floor(full.replace(/\n{3,}/g, '\n\n'), { displayNarrative: withUpdate });
    const result = replaceFloorField(turn, edit('body', prose, changed));
    expect(result.displayNarrative).toBe(withUpdate.replace('后文', '下文'));
    expect(result.narrative).toBe(turn.narrative.replace('后文', '下文'));
    expect(() =>
      replaceFloorField(
        { ...turn, narrative: turn.narrative.replace('前文', '另一次修改') },
        edit('body', prose, changed),
      ),
    ).toThrow();
  });

  it('prevents pasted wrappers, control tags and stale text from escaping the selected body', () => {
    const src = '<gametxt>桥头。</gametxt><summary>摘要</summary>';
    for (const body of [
      '   ',
      '<gametxt>全文</gametxt>',
      '文字</gametxt>外面<gametxt>正文',
      '<tp>新时间</tp>',
      '<summary>改动</summary>',
      '<update>_.set("a",1)</update>',
      '<recorder_thinking>附带说明</recorder_thinking>',
      '正文</recorder_body>',
    ]) {
      expect(() => replaceFloorField(floor(src), edit('body', '桥头。', body))).toThrow();
    }
    expect(() => replaceFloorField(floor(src), edit('body', '过期', '新内容'))).toThrow();
    expect(() =>
      replaceFloorField(
        floor('原文被另一窗口改过', { displayNarrative: src }),
        edit('body', '桥头。', '新内容'),
      ),
    ).toThrow();
    expect(floorFields('<gametxt>前面<tp>时间</tp>后面</gametxt>').some((x) => x.kind === 'body')).toBe(
      false,
    );
    expect(floorFields('<gametxt>没写结束符').some((x) => x.kind === 'body')).toBe(false);
  });

  it('selects the actual scene clock, location and weather, independently of repeated values', () => {
    const scene = '<tp class="clock">\r\n复兴历·周一-07:30  @   南湾 07:30 |  晴，海风微弱  \r\n</tp>';
    const field = floorFields(scene)[0];
    const items = sceneEntries(field);
    expect(items.map((p) => p.value)).toEqual(['复兴历·周一-07:30', '南湾 07:30', '晴，海风微弱']);
    expect(items.map((p) => scene.slice(p.selection.start, p.selection.end))).toEqual([
      '07:30',
      '南湾 07:30',
      '晴，海风微弱',
    ]);
    expect(sceneEntries(floorFields('<tp>黄昏 @ 码头</tp>')[0]).map((p) => p.label)).toEqual([
      '时间',
      '地点',
    ]);
  });

  it('keeps HTML widgets, inline examples and nested summaries out of the editor', () => {
    const kept = [
      '<details><summary>提示</summary><details><summary>线索</summary></details></details>',
      '<script>const mock="<think>文字</think><tp>当天</tp><summary>演示</summary>"</script>',
      '```html\n<tp>忽略</tp>\n<summary>样本</summary>\n```',
      '`<tp>示例</tp>`',
    ].join('\n');
    const source = [
      '<recorder_thinking>地图 <summary>引用</summary><tp>示例</tp><update>显示</update></recorder_thinking>',
      '<tp>晴</tp>',
      sourceOf([time]),
      '<summary>笔记</summary>',
    ];
    const full = kept + source.join('');
    const parts = floorFields(full);
    expect(parts.map((p) => p.raw)).toEqual(source);
    expect(withoutFloorFields(full, parts)).toBe(kept);
  });

  it('edits only the chosen occurrence, preserves CRLF, and wraps a plain paste', () => {
    const raw = '<think>旧记录</think>';
    const memo = '<summary class="note">\r\n    找到水壶。\r\n</summary>';
    const first = floor(raw + '正文' + raw + memo, { memorySummary: '找到水壶。' });
    const second = replaceFloorField(first, edit('reasoning', raw, '背包有水。', 1));
    expect(second.narrative).toBe(raw + '正文<think>背包有水。</think>' + memo);
    const third = replaceFloorField(second, edit('memory', memo, '找到水壶。\n拿到钥匙。'));
    expect(third.narrative).toBe(second.narrative.replace('水壶。', '水壶。\r\n拿到钥匙。'));
    expect(third.memorySummary).toBe('找到水壶。\r\n拿到钥匙。');
    expect(() => replaceFloorField(first, edit('memory', memo, '<summary>没有结束符'))).toThrow();
    expect(() => replaceFloorField(first, edit('memory', memo, '<summary>部分</summary>多出来'))).toThrow();
  });

  it('targets exact raw values, even for duplicate clocks and escaped or structured values', () => {
    const note = '笔记 "旧物" _.add(\'银币\', -100)';
    const map = { value: [1, 2, { value: '08:00' }] };
    const raw = sourceOf([
      time,
      { ...time, value: '周一-08:52' },
      cost,
      { op: 'add', path: '/包/a~1b~0', value: note },
      { op: 'replace', path: '/图鉴', value: map },
    ]);
    const field = floorFields(raw)[0];
    const { rows, error } = inspectStatus(field);
    expect(error).toBe('');
    expect(
      rows
        .map((row) => {
          const { start, end } = statusSelection(field, row);
          return raw.slice(start, end);
        })
        .slice(0, 4),
    ).toEqual(['08:00', '08:52', '-12', JSON.stringify(note).slice(1, -1)]);
    expect(rows[3].path).toEqual(['包', 'a/b~']);
    expect(JSON.parse(raw.slice(rows[4].selection.start, rows[4].selection.end))).toEqual(map);
    const result = applyMvuUpdates({ 银币: 35 }, raw);
    expect(result.appliedCount).toBe(5);
    expect(result.statData).toMatchObject({
      世界: { 时间: '周一-08:52' },
      银币: 23,
      包: { 'a/b~': note },
      图鉴: map,
    });
  });

  it('reads object and array inserts in source order without altering their JSON or the original state', () => {
    const entry = { active: false, tags: ['guide'], points: { max: { _base: 7 } }, extra: {} };
    const ops = [
      time,
      { op: 'insert', path: '/contacts/a~1b~0', value: entry },
      { op: 'insert', path: '/items/1', value: 'middle' },
      { op: 'insert', path: '/items/-', value: 'last' },
      cost,
    ];
    const raw = sourceOf(ops);
    const original = { contacts: {}, items: ['a', 'b'], 银币: 35 };
    const recorded: string[] = [];
    const result = applyMvuUpdates(original, raw, { onCommand: (c) => recorded.push(c.full_match) });
    expect(result.appliedCount).toBe(ops.length);
    expect(result.rejectedPaths).toEqual([]);
    expect(result.statData).toEqual({
      contacts: { 'a/b~': entry }, items: ['a', 'middle', 'b', 'last'], 世界: { 时间: time.value }, 银币: 23,
    });
    expect(original).toEqual({ contacts: {}, items: ['a', 'b'], 银币: 35 });
    expect(recorded.map((v) => JSON.parse(v))).toEqual(ops);
    const { rows, error } = inspectStatus(floorFields(raw)[0]);
    expect(error).toBe('');
    expect(rows.map((r) => r.op)).toEqual(ops.map((o) => o.op));
    expect(rows[1].path).toEqual(['contacts', 'a/b~']);
    const { start, end } = rows[1].selection;
    expect(JSON.parse(raw.slice(start, end))).toEqual(entry);
  });

  it('keeps invalid inserts out of state and protects read-only and unsafe paths', () => {
    const paths = ['/map/_fixed', '/map/__proto__/x', '/map/constructor/x', '/arr/-1'];
    const raw = sourceOf(paths.map((path) => ({ op: 'insert', path, value: 42 })));
    const result = applyMvuUpdates({ map: {}, arr: [] }, raw);
    expect(result.rejectedPaths).toEqual(paths);
    expect(result.appliedCount).toBe(0);
    expect(result.statData).toEqual({ map: {}, arr: [] });
    const missing = sourceOf([{ op: 'insert', path: '/absent' }]);
    expect(inspectStatus(floorFields(missing)[0]).error).toBeTruthy();
    expect(applyMvuUpdates({}, missing).appliedCount).toBe(0);
  });

  it('matches the actual legacy argument after old values and inline arrays', () => {
    const raw =
      '<update>_.set("时间","08:00","周一-08:15"); _.set("道具",[{"名字":"绳"}]); _.assign("包","货币",7);</update>';
    const field = floorFields(raw)[0];
    const { rows, error } = inspectStatus(field);
    expect(error).toBe('');
    expect(
      rows.map((row) => {
        const { start, end } = statusSelection(field, row);
        return raw.slice(start, end);
      }),
    ).toEqual(['08:15', '[{"名字":"绳"}]', '7']);
    expect(rows[2].path).toEqual(['包', '货币']);
    expect(applyMvuUpdates({}, raw).statData).toEqual({
      道具: [{ 名字: '绳' }],
      包: { 货币: 7 },
      时间: '周一-08:15',
    });
  });
});

describe('revising only the selected state transition', () => {
  const original = sourceOf([time, cost]);
  const base = { 银币: 35, 世界: { 时间: '周一-07:30' } };
  const saved = { 银币: 26, 世界: { 时间: '周一-08:00', 地点: '桥头' } };
  const story = floor('路过。', { displayNarrative: '路过。' + original, statData: saved });
  it('preserves independent adjustments when correcting a delta', () => {
    const modified = original.replace('-12', '-9');
    const result = updateFloorField(
      story,
      edit('status', original, modified),
      base,
      { ...saved, 银币: 86 },
      {},
    );
    expect(result.updated.statData).toEqual({ ...saved, 银币: 29 });
    expect(result.live).toEqual({ ...saved, 银币: 89 });
    expect(story.statData?.银币).toBe(26);
  });

  it('does not introduce a historical charge during an unrelated edit, even on a later save', () => {
    const snapshot = { ...saved, 银币: 35 };
    const old = {
      ...story,
      statData: snapshot,
      mvuCommands: [
        {
          type: 'set' as const,
          args: ['世界.时间', '"周一-08:00"'],
          full_match: JSON.stringify(time),
          reason: '',
        },
      ],
    };
    const newTime = original.replace('周一-08:00', '周一-08:36');
    const one = updateFloorField(old, edit('status', original, newTime), {}, snapshot, {});
    expect(one.live?.银币).toBe(35);
    expect(one.updated.mvuCommands?.map((x) => x.type)).toEqual(['set']);
    const two = updateFloorField(
      one.updated,
      edit('status', newTime, newTime.replace('-12', '-9')),
      {},
      one.live,
      {},
    );
    expect(two.live?.银币).toBe(26);
    expect(two.updated.statData?.银币).toBe(26);
    const three = updateFloorField(
      two.updated,
      edit('status', newTime.replace('-12', '-9'), newTime.replace('-12', '-5')),
      {},
      two.live,
      {},
    );
    expect(three.live?.银币).toBe(30);
  });
});
