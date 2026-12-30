import { describe, expect, it, vi } from 'vitest';
import { createDraftStream, writerDraft } from '../src/agy/writer-draft.js';
import { latestWriterStatus } from '../src/ui/reader/writer-status.js';
import type { CodexWriterStatus } from '../src/core/types.js';

describe('live writer draft', () => {
  it('withholds private blocks, quoted templates, tool markup and partial tags on every boundary', () => {
    const input = '<recorder_output><recorder_thinking>SECRET<gametxt>SECRET</gametxt><summary>SECRET</summary>' +
      '</recorder_thinking><recorder_body><tp>SECRET</tp><gametxt>清晨。' +
      '<lilith name="旅人" title=">SECRET">你好。<thoughts>SECRET</thoughts></lilith>' +
      '<!-- SECRET --><item_info><style>SECRET</style>SECRET</item_info>雨停了。' +
      '</gametxt></recorder_body><recorder_after_format><summary>SECRET</summary>' +
      '<UpdateVariable><Analysis>SECRET</Analysis><JSONPatch>SECRET</JSONPatch></UpdateVariable>' +
      '<options>SECRET</options></recorder_after_format></recorder_output>';
    const stages = new Set<string>();
    for (let i = 0; i <= input.length; i++) {
      const {preview,draftStage} = writerDraft(input.slice(0,i));
      expect(preview).not.toMatch(/[A-Z<>]/);
      stages.add(draftStage);
    }
    expect([...stages]).toEqual(['waiting','thinking','body','finishing','summary','changes']);
    expect(writerDraft(input)).toMatchObject({
      preview:'清晨。\n旅人：你好。\n雨停了。', finishedSections:['summary','changes'],
    });
  });
  it.each(['summary','wave_summary','MemorySummary','memory_summary'])('recognizes %s separately from status', tag => {
    expect(writerDraft('鸟鸣。<' + tag + '>note')).toMatchObject({preview:'鸟鸣。',draftStage:'summary'});
    expect(writerDraft('鸟鸣。<' + tag + '>note</' + tag + '><update><analysis>note')).toMatchObject({
      preview:'鸟鸣。',draftStage:'changes',finishedSections:['summary'],
    });
  });
  it('supports other prose formats, including updates before a summary', () => {
    const body = '<think~>note</think~><p>浪起。<br/>月明。</p><details><summary>Heading</summary>Hidden</details>';
    expect(writerDraft(body)).toMatchObject({preview:'浪起。\n月明。',finishedSections:[]});
    expect(writerDraft(body + '<json_patch>[]</json_patch><memory_summary>')).toMatchObject({
      preview:'浪起。\n月明。',draftStage:'summary',finishedSections:['changes'],
    });
    expect(writerDraft('<analysis>note<UpdateVariable>note')).toMatchObject({preview:'', draftStage:'thinking'});
  });
  it('delivers the trailing snapshot on idle and drains it once on disconnect', () => {
    vi.useFakeTimers();
    try {
      const publish = vi.fn();
      const stream = createDraftStream(publish);
      stream.progress({activity:'thinking'});
      stream.progress({text:'雨'});
      stream.progress({text:'雨声'});
      vi.advanceTimersByTime(200);
      expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({preview:'雨声'}));
      stream.progress({text:'雨声落'});
      stream.progress({text:'雨声落下'});
      stream.flush();
      expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({preview:'雨声落下'}));
      const calls = publish.mock.calls.length;
      vi.advanceTimersByTime(500);
      expect(publish).toHaveBeenCalledTimes(calls);
    } finally { vi.useRealTimers(); }
  });
  it('does not let a late bootstrap replace a newer frame or carry over a previous floor', () => {
    const base: CodexWriterStatus = {submissionId:'one', startedAt:10, phase:'starting', mode:'fresh'};
    const current = {...base,phase:'writing' as const,updatedAt:100,preview:'云开。',draftStage:'summary' as const};
    expect(latestWriterStatus(current,base,'one')).toBe(current);
    expect(latestWriterStatus(current,{...base,phase:'writing',updatedAt:99},'one')).toBe(current);
    expect(latestWriterStatus(current,{...base,submissionId:'two'},'two')?.preview).toBeUndefined();
    const complete = {...base,phase:'complete' as const,updatedAt:101};
    expect(latestWriterStatus(current,complete,'one')?.preview).toBe('云开。');
    expect(latestWriterStatus(current,complete)?.preview).toBeUndefined();
    expect(latestWriterStatus(current,undefined)).toBeUndefined();
  });
});
