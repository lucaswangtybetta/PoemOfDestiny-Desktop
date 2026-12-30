import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defaultApiParameters, writerApiEndpoint } from '../src/core/reader-writer.js';
import { publicWriterText, writerPreview } from '../src/agy/writer-text.js';
import { listWriterModels, writeWithApi } from '../src/agy/openai-writer.js';
import {
  currentWriter, probeWriterSettings, providerInput, readerWriterSettings,
  BREAKLINE_WRITER_FILE, READER_WRITER_FILE, saveReaderWriter,
} from '../src/agy/reader-writer-settings.js';

const baseUrl = 'http://127.0.0.1:18888/proxy/v1';
const api = { ...defaultApiParameters, baseUrl, model:'fiction/model', stream:false };
const apiKey = 'fixture-only-secret';
const signal = new AbortController().signal;
afterEach(() => vi.restoreAllMocks());

describe('reader API profiles', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-api-')); });
  afterEach(() => {
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('tavern-api-')) {
      fs.rmSync(root, {recursive:true, force:true, maxRetries:3});
    }
  });

  it.each([
    ['https://example.com/', 'https://example.com/v1'],
    ['http://[::1]:8000', 'http://[::1]:8000/v1'],
    [baseUrl + '/chat/completions/', baseUrl],
    [baseUrl + '/models', baseUrl],
    [baseUrl + '/', baseUrl],
    ['http://localhost:8001/chat/completions', 'http://localhost:8001'],
    ['https://example.com/v1beta/openai', 'https://example.com/v1beta/openai'],
  ])('keeps the requested API prefix for %s', (url, expected) => {
    for (const route of ['chat/completions','models'] as const) {
      expect(writerApiEndpoint(url, route)).toBe(expected + '/' + route);
    }
  });

  it('uses the same unlocked, long-form defaults on disk and in the reader', () => {
    const input = z.object(providerInput).parse({provider:'openai',api:{baseUrl,model:api.model},revision:''});
    saveReaderWriter(root,input);
    expect(currentWriter(root,readerWriterSettings(root).revision).api).toEqual({
      baseUrl,model:api.model,contextTokens:2_000_000,contextUnlocked:true,maxTokens:60_000,
      stream:true,replyCount:1,temperature:1,frequencyPenalty:0,presencePenalty:0,topP:0.95,tokenField:'max_tokens',
    });
    expect(readerWriterSettings(root).api).toEqual({...defaultApiParameters,baseUrl,model:api.model});
  });

  it.each([{contextTokens:-1},{maxTokens:2_000_000},{replyCount:0},{replyCount:1.5},{contextUnlocked:false},
    {temperature:3},{frequencyPenalty:2.1},{presencePenalty:-4},{topP:1.2}])('checks edits %o', patch => {
    expect(() => z.object(providerInput).parse({provider:'openai',api:{...api,...patch},revision:''})).toThrow();
  });

  it('does not put a credential into config, the UI, or a different endpoint', () => {
    expect(readerWriterSettings(root)).toEqual({provider:'codex',revision:'',hasApiKey:false});
    saveReaderWriter(root, z.object(providerInput).parse({provider:'openai', api:{...api, apiKey}, revision:'', apiKey:'Bearer ' + apiKey}));
    const profile = readerWriterSettings(root);
    expect(profile).toMatchObject({provider:'openai',api,hasApiKey:true});
    expect(JSON.stringify(profile)).not.toContain(apiKey);
    expect(fs.readdirSync(root)).toEqual([READER_WRITER_FILE]);
    if (process.platform !== 'win32') expect(fs.statSync(path.join(root, READER_WRITER_FILE)).mode & 0o077).toBe(0);
    expect(() => currentWriter(root, '')).toThrow(/变更/);
    const probe = (url:string, key?:string) => probeWriterSettings(root, {
      revision:profile.revision,probe:'models',api:{...api,baseUrl:url},apiKey:key,
    });
    expect(probe(baseUrl + '/chat/completions').apiKey).toEqual(apiKey);
    expect(probe(baseUrl, '').apiKey).toBe('');
    for (const url of [baseUrl + '/other',baseUrl.replace('18888','18889'),baseUrl.replace('http:', 'https:')]) {
      expect(probe(url).apiKey).toBeUndefined();
    }
    saveReaderWriter(root,{provider:'codex',revision:profile.revision});
    expect(readerWriterSettings(root)).toMatchObject({provider:'codex',api,hasApiKey:true});
    expect(() => saveReaderWriter(root,{provider:'openai',revision:profile.revision,api})).toThrow(/变更/);
    saveReaderWriter(root,{provider:'openai',api,revision:readerWriterSettings(root).revision,apiKey:''});
    expect(readerWriterSettings(root).hasApiKey).toBe(false);
    expect(fs.readFileSync(path.join(root,READER_WRITER_FILE),'utf8')).not.toContain(apiKey);
  });

  it('never falls back to an unintended account on a damaged profile', () => {
    fs.writeFileSync(path.join(root, READER_WRITER_FILE), '{"apiKey":"' + apiKey);
    expect(() => currentWriter(root, '')).toThrow(/读取/);
    const profile = readerWriterSettings(root);
    expect(profile.error).toMatch(/读取/);
    expect(JSON.stringify(profile)).not.toContain(apiKey);
    saveReaderWriter(root,{provider:'codex',revision:profile.revision});
    expect(readerWriterSettings(root).error).toBeUndefined();
  });

  it('isolates the two files, revisions, credential edits and probes even on an identical endpoint', () => {
    const roseKey = 'fixture-breakline-key';
    saveReaderWriter(root,{provider:'openai',revision:'',api,apiKey});
    const main = readerWriterSettings(root);
    const rose = () => readerWriterSettings(root,'breakline');
    const draft = {api,probe:'chat' as const,revision:''};
    expect(rose()).toMatchObject({provider:'openai',hasApiKey:false, revision:''});
    expect(probeWriterSettings(root,draft,'breakline').apiKey).toBeUndefined();
    saveReaderWriter(root,{provider:'openai',revision:'',api:{...api,temperature:0.2},apiKey:roseKey},'breakline');
    const revision = rose().revision;
    expect(revision).not.toBe(main.revision);
    expect(probeWriterSettings(root,{...draft,revision},'breakline').apiKey).toBe(roseKey);
    expect(probeWriterSettings(root,{...draft,revision:main.revision}).apiKey).toBe(apiKey);
    expect(() => currentWriter(root,main.revision,'breakline')).toThrow(/变更/);
    expect(() => saveReaderWriter(root,{provider:'codex',revision},'breakline')).toThrow(/独立/);
    expect(readerWriterSettings(root)).toEqual(main);
    expect(JSON.stringify([main,rose()])).not.toContain(roseKey);
    expect(fs.readFileSync(path.join(root,READER_WRITER_FILE),'utf8')).not.toContain(roseKey);
    expect(fs.readFileSync(path.join(root,BREAKLINE_WRITER_FILE),'utf8')).not.toContain(apiKey);
    saveReaderWriter(root,{provider:'openai',revision,api,apiKey:''},'breakline');
    expect(rose().hasApiKey).toBe(false);
    expect(currentWriter(root,main.revision).apiKey).toBe(apiKey);
    fs.writeFileSync(path.join(root,BREAKLINE_WRITER_FILE),'{');
    expect(rose().error).toMatch(/破线/);
    expect(() => currentWriter(root,'','breakline')).toThrow(/破线/);
    expect(readerWriterSettings(root)).toEqual(main);
  });

  it.each(['not-a-url','ftp://localhost','https://u:p@localhost','http://localhost/a?key=x',
    'http://localhost/b#token','http://169.254.169.254', 'http://metadata.google.internal'])(
    'refuses invalid or unsafe address %s at save and probe', url => {
      const draft = {api:{...api,baseUrl:url},revision:''};
      expect(() => saveReaderWriter(root,{...draft,provider:'openai'})).toThrow();
      expect(() => probeWriterSettings(root,{...draft,probe:'models'})).toThrow();
      expect(fs.readdirSync(root)).toEqual([]);
    });
});

describe('OpenAI-compatible story writer', () => {
  it('keeps public state annotations, removes hidden drafts and refuses empty or incomplete replies', () => {
    const update = '<UpdateVariable><Analysis>天气转晴</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
    expect(publicWriterText('<analysis>private</analysis><think>draft</think>晴天。' + update)).toBe('晴天。' + update);
    for (const invalid of [update, '<think>unfinished', '<reasoning>private</reasoning>', 'draft</think>text']) {
      expect(() => publicWriterText(invalid)).toThrow(/正文/);
    }
  });
  it('preserves complete recorder fields only in final public content', () => {
    const note = '<recorder_thinking class="log">值班记录：晨雾。<Analysis>图例</Analysis></recorder_thinking>';
    const other = '<RECORDER_THINKING>交接完毕。</RECORDER_THINKING>';
    const body = '<gametxt>潮水退去。</gametxt>';
    const raw = '<analysis>hidden</analysis><think>hidden</think>' + note + other + '<native_reasoning>hidden</native_reasoning>' + body;
    expect(publicWriterText(raw)).toBe(note + other + body);
    expect(writerPreview(raw)).toBe('潮水退去。');
    for (const bad of [note, '<recorder_output>' + note + '</recorder_output>',
      '<recorder_thinking>未完', body + '</recorder_thinking>', '<think>' + note + '</think>']) {
      expect(() => publicWriterText(bad)).toThrow(/正文/);
    }
  });

  it('does not display partial private tags, reasoning, state changes or split credentials', () => {
    for (const tag of ['think','thinking','analysis','recorder_thinking','report_nya','UpdateVariable','script']) {
      expect(writerPreview('开篇<' + tag)).toBe('开篇');
      expect(writerPreview('开篇<' + tag + '>private')).toBe('开篇');
      expect(writerPreview('开篇<' + tag + '>private</' + tag + '>月明')).toBe('开篇月明');
    }
    for (let i=1;i<=apiKey.length;i++) expect(writerPreview('开篇' + apiKey.slice(0,i),apiKey)).not.toContain(apiKey.slice(0,i));
  });

  it('sends only requested parameters, drops non-public content, and supports keyless local servers', async () => {
    const result = {usage:{total_tokens:402},choices:[{finish_reason:'stop',message:{
      content:[{type:'text',text:'海'},{type:'reasoning',text:'SECRET'},{type:'text',text:'风'}],
      reasoning_content:'SECRET',
    }}]};
    const transport = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(result));
    const reply = await writeWithApi({api:{...api,temperature:null,topP:null,frequencyPenalty:null,
      presencePenalty:null,maxTokens:null}}, 'STORY', signal);
    expect(reply).toMatchObject({contextTokens:402, text:'海风'});
    const [url, options] = transport.mock.calls[0];
    expect(String(url)).toBe(baseUrl + '/chat/completions');
    expect(options).toMatchObject({method:'POST', redirect:'error'});
    expect(new Headers(options?.headers).has('Authorization')).toBe(false);
    expect(JSON.parse(String(options?.body))).toEqual({model:api.model,stream:false,n:1,
      messages:[{role:'system',content:expect.any(String)},{role:'user',content:'STORY'}]});
    await writeWithApi({api:{...api,maxTokens:1234,tokenField:'max_completion_tokens',temperature:0,replyCount:3},apiKey},null,signal);
    const test = transport.mock.calls[1][1]!;
    expect(new Headers(test.headers).get('Authorization')).toEqual('Bearer ' + apiKey);
    expect(JSON.parse(String(test.body))).toMatchObject({n:1,max_completion_tokens:1234,temperature:0});
    expect(test.body).not.toContain('STORY');
    expect(test.body).not.toContain(apiKey);
  });

  it('collects only model IDs, never echoed credentials or metadata', async () => {
    const transport = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      data:[{id:'second',owner:apiKey},{id:'first'},{id:'first'},'third',{id:'Bearer ' + apiKey},{}],
    }));
    expect(await listWriterModels({api,apiKey},signal)).toEqual(['first','second','third']);
    expect(String(transport.mock.calls[0][0])).toBe(baseUrl + '/models');
    expect(transport.mock.calls[0][1]).toMatchObject({method:'GET',redirect:'error'});
  });

  it('handles fragmented SSE and reports only content deltas before completion', async () => {
    const bytes = Buffer.from([
      ': ping', '', 'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}', '',
      'data: {"choices":[{"delta":{"content":"灯"}}]}', '',
      'data: {"choices":[{"delta":{"content":"光"},"finish_reason":"stop"}]}', '',
      'data: {"choices":[],"usage":{"total_tokens":1234}}', '', 'data: [DONE]', '', '',
    ].join('\r\n'));
    vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    })));
    const progress = vi.fn();
    const result = await writeWithApi({api:{...api,stream:true}},'今夜',signal,progress);
    expect(result).toMatchObject({text:'灯光',contextTokens:1234});
    expect(progress.mock.calls).toEqual([['灯'],['灯光']]);
  });

  it('assembles interleaved choices in index order and filters truncated alternatives without reissuing', async () => {
    const transport = vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response([
      'data: {"choices":[{"index":1,"delta":{"content":"乙"}},{"index":0,"delta":{"content":"甲"}}]}',
      'data: {"choices":[{"index":2,"delta":{"content":"丙"},"finish_reason":"length"}]}',
      'data: {"choices":[{"index":0,"delta":{"content":"1"},"finish_reason":"stop"}]}',
      'data: {"choices":[{"index":1,"delta":{"content":"2"},"finish_reason":"stop"}]}',
      'data: [DONE]','',
    ].join('\n\n')));
    const reply = await writeWithApi({api:{...api,stream:true,replyCount:3}},'风',signal);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(transport.mock.calls[0][1]?.body))).toMatchObject({
      stream:true,n:3,max_tokens:60000,temperature:1,frequency_penalty:0,presence_penalty:0,top_p:0.95,
    });
    expect(reply.candidates).toEqual(['甲1','乙2']);
  });

  it('uses one reply by default even if a gateway sends extra choices', async () => {
    vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[
      {message:{content:'一'}},{message:{content:'二'}},
    ]}));
    const reply = await writeWithApi({api}, '行动', signal);
    expect(reply.text).toBe('一');
    expect(reply.candidates).toBeUndefined();
  });

  it.each([
    [401, apiKey + ' echo', /密钥/],
    [429, apiKey + ' echo', /额度/],
    [400, 'context_length_exceeded ' + apiKey, /容量/],
    [200, 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n', /中途/],
    [200, 'data: {"error":{"message":"echo"}}\n\ndata: [DONE]\n\n', /异常/],
    [200, '{"choices":[{"finish_reason":"length","message":{"content":"partial"}}]}', /上限/],
    [200, '{"choices":[{"finish_reason":"content_filter","message":{"content":"partial"}}]}', /正文/],
    [200, '{"choices":[{"message":{"reasoning_content":"private"}}]}', /公开正文/],
    [200, '{"choices":[{"message":{"content":"x","tool_calls":[{}]}}]}', /未正常/],
    [200, '{"choices":[{"message":{"content":"' + apiKey + '"}}]}', /公开正文/],
  ] as const)('does not commit invalid or interrupted HTTP %d responses (%#)', async (status, text, expected) => {
    vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(text,{status}));
    const result = writeWithApi({api,apiKey},'STORY',signal);
    await expect(result).rejects.toThrow(expected);
    await expect(result).rejects.not.toThrow(/echo|partial|private|fixture-only|STORY/);
  });
});
