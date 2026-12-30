// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodexWriter, writerStateUpdate } from '../src/agy/codex-writer.js';
import type { WriterThread, WriterReply, WriterProgress } from '../src/agy/codex-writer-client.js';
import { commitStoryTurn } from '../src/agy/commit-turn.js';
import { CodexTurns } from '../src/agy/codex-turn.js';
import { createAppActionRegistry } from '../src/agy/mcp/registry.js';
import { registerSubmissionActions } from '../src/agy/mcp/submissions.js';
import { TavernStorage } from '../src/core/storage.js';
import { getActiveStoryKey, StoryLogStore } from '../src/core/story-log.js';
import type { CodexWriterStatus, PresetMacroSnapshot } from '../src/core/types.js';
import { parsePresetJson } from '../src/core/preset-parser.js';

class Thread implements WriterThread {
  id = randomUUID();
  model = 'stub';
  alive = false;
  requests: string[] = [];
  options: Array<{model:string;effort:string}> = [];
  usage?: {contextTokens:number; contextWindow:number};
  finish?: (text:string) => void;
  async start() { this.alive = true; }
  progress?: WriterProgress;
  async write(text:string, progress:WriterProgress, settings:{model:string;effort:string}) {
    this.progress = progress;
    this.options.push(settings);
    this.requests.push(text);
    return new Promise<WriterReply>(resolve => {
      this.finish = narrative => resolve({text:narrative,contextTokens:5000*this.requests.length,contextWindow:200000,...this.usage});
    });
  }
  close() { this.alive = false; }
}

describe('Independent Codex reader writer',()=>{
  let storage: TavernStorage, log:StoryLogStore, dir:string, key:string, turns:CodexTurns, writer:CodexWriter;
  let actions:ReturnType<typeof createAppActionRegistry>;
  let threads:Thread[], notices:CodexWriterStatus[];
  beforeEach(()=>{
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'codex-writer-test-'));
    storage=new TavernStorage(dir);
    log=new StoryLogStore(dir);
    storage.saveCard({id:'ship',name:'船长',description:'BLUE_OCEAN',personality:'',scenario:'',
      firstMessage:'出海。',messageExample:'',systemPrompt:'',postHistoryInstructions:'',
      creatorNotes:'',tags:[],importedAt:new Date().toISOString()});
    key=getActiveStoryKey(storage.saveConfig({enabled:true,activeCardId:'ship',writerLeaseMaxTurns:8}));
    turns=new CodexTurns(storage,log);
    threads=[]; notices=[];
    writer=new CodexWriter({storage,log,turns,prepare:async()=>[],commit:(input,id)=>commitStoryTurn(input,storage,log,id),
      loadModels:async()=>({defaultModel:'stub', models:[
        {id:'stub',name:'Basic',efforts:['low','medium'],defaultEffort:'low'},
        {id:'second',name:'Second',efforts:['medium','high'],defaultEffort:'medium'},
      ]}),
      progress:s=>notices.push(s),refresh:()=>{},createThread:()=>{const t=new Thread();threads.push(t);return t;}});
    actions=createAppActionRegistry();
    registerSubmissionActions({storage,storyLog:log,writer,readerMode:true,registerAppAction:actions.registerAppAction,
      buildBootstrapPayload:()=>({}),getHeavySubsystems:()=>{throw Error('not used');}});
  });
  afterEach(()=>{
    writer.close();
    vi.restoreAllMocks();
    if(path.dirname(dir)===os.tmpdir() && path.basename(dir).startsWith('codex-writer-test-')) {
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    }
  });
  const call = async (name:string, args:Record<string,unknown>)=>{
    const entry=actions.appActions.get('story_app_'+name)!;
    return entry.handler(entry.getSchema().parse(args),{signal:new AbortController().signal});
  };
  const send = async (input:string, presetMacros?:PresetMacroSnapshot)=>{
    const submissionId=randomUUID();
    const result=await call('stage_director_input',{submissionId,source:'ui',sendToWriter:true,text:input,
      writerRevision:writer.settings().revision,
      expected:{cardId:'ship',chatSlot:'default',turnId:log.readTurns(key).at(-1)?.turnId??null},
      presetMacros, injectedPrompts:[{id:'test',content:'PROMPT_'+input}]});
    expect(result.structuredContent?.ok).toBe(true);
    await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({submissionId,phase:'writing'}),{interval:10});
    return {thread:threads.at(-1)!,submissionId};
  };
  const complete = async (text:string)=>{
    threads.at(-1)!.finish!(text);
    await vi.waitFor(()=>expect(notices.at(-1)?.phase).toBe('complete'),{interval:10});
    expect(storage.getSession('default').stagedSubmissionId).toBeUndefined();
  };

  it('sends changed preset sections to the retained writer and drops stale controls on a preset edit',async()=>{
    const preset = parsePresetJson({prompts:[
      {identifier:'capture',content:'{{#setvar viewpoint}}<|voice|>{{/setvar}}'},
      {identifier:'apply',name:'视角',content:'叙事要求：{{getvar::viewpoint}}'},
      {identifier:'tempo',name:'节奏',content:'篇幅：<|length|>'},
    ]},{id:'guide'});
    storage.savePreset(preset);
    storage.saveConfig({activePresetId:preset.id});
    const snapshot = (value:string):PresetMacroSnapshot => ({
      presetId:preset.id, values:[['<|voice|>',value],['<|length|>','800']], variables:[],
    });
    const stale=await call('stage_director_input',{submissionId:randomUUID(),source:'ui',
      text:'旧预设',sendToWriter:true,expected:{cardId:'ship',chatSlot:'default',turnId:null},
      presetMacros:{...snapshot('old'),presetId:'other'}});
    expect(stale.isError).toBe(true);
    const first=await send('读信',snapshot('第一人称'));
    expect(first.thread.requests[0]).toContain('叙事要求：第一人称');
    expect(first.thread.requests[0]).toContain('篇幅：800');
    await complete('我展开信纸。');
    expect(storage.getSession('default').stagedScriptPromptScope).toBeUndefined();
    const second=await send('抬头',snapshot('第二人称'));
    expect(second.thread).toBe(first.thread);
    expect(second.thread.requests[1]).toContain('叙事要求：第二人称');
    expect(second.thread.requests[1]).not.toMatch(/第一人称|篇幅：800|<\|voice\|>/);
    await complete('你抬起头。');
    const third=await send('继续',snapshot('第二人称'));
    expect(third.thread.requests[2]).not.toContain('[预设更新]');
    await complete('雨停了。');
    preset.prompts[1].enabled=false;
    storage.savePreset(preset);
    const off=await send('停下',snapshot('第三人称'));
    expect(off.thread).not.toBe(third.thread);
    expect(off.thread.requests[0]).not.toContain('叙事要求：');
    expect(off.thread.requests[0]).toContain('篇幅：800');
  });

  it('sets only the writer model and effort, including on a retained thread',async()=>{
    const agy=storage.getConfig().writerModel;
    const catalog=await call('get_reader_models',{});
    expect(catalog.structuredContent?.defaultModel).toBe('stub');
    expect(threads).toHaveLength(0);
    const a=await send('起航');
    expect(a.thread.options[0]).toEqual({model:'stub',effort:'low'});
    await expect(call('set_reader_model',{model:'second',effort:'high'})).rejects.toThrow(/等待/);
    await complete('起风了。');
    await expect(call('set_reader_model',{model:'other',effort:'high'})).rejects.toThrow(/不可用/);
    await expect(call('set_reader_model',{model:'second',effort:'low'})).rejects.toThrow(/不可用/);
    await call('set_reader_model',{model:'second',effort:'high'});
    expect(new TavernStorage(dir).getConfig()).toMatchObject({codexWriterModel:'second',codexWriterEffort:'high'});
    expect(storage.getConfig().writerModel).toEqual(agy);
    const b=await send('转向');
    expect(b.thread).toBe(a.thread);
    expect(b.thread.options[1]).toEqual({model:'second',effort:'high'});
    expect(notices.at(-1)).toMatchObject({model:'second',effort:'high',reused:true});
    await complete('船头慢慢转动。');
    await call('set_reader_model',{model:'',effort:'medium'});
    expect((await send('停船')).thread.options[2]).toEqual({model:'stub',effort:'medium'});
  });

  it('switches writers without carrying a retained thread across an API turn or dispatching stale tabs', async () => {
    const {thread} = await send('起航');
    await complete('扬帆。');
    const api = {baseUrl:'http://127.0.0.1:19001/v1',model:'fixture',stream:false};
    const keyText = 'stub-writer-only-key';
    const transport = vi.spyOn(globalThis,'fetch').mockImplementation(async () => Response.json({
      choices:[{finish_reason:'stop',message:{content:'<gametxt>白鸟掠过。</gametxt>',reasoning_content:'hidden'}}],
    }));
    await call('set_reader_provider',{provider:'openai',api,apiKey:keyText,revision:''});
    expect(thread.alive).toBe(false);
    const revision = writer.settings().revision;
    const stage = {source:'ui',sendToWriter:true,text:'抬头',submissionId:randomUUID(),
      expected:{cardId:'ship',chatSlot:'default',turnId:log.readTurns(key).at(-1)?.turnId},
      injectedPrompts:[{id:'weather',content:'SUNNY_WEATHER'}]};
    await expect(call('stage_director_input',stage)).rejects.toThrow(/设置已变更/);
    expect(storage.getSession('default').stagedSubmissionId).toBeUndefined();
    expect(transport).not.toHaveBeenCalled();
    await call('stage_director_input',{...stage,writerRevision:revision});
    await expect(call('set_reader_provider',{provider:'codex',revision})).rejects.toThrow(/等待/);
    await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({submissionId:stage.submissionId,provider:'openai',
      phase:'complete',mode:'fresh',retained:false,model:'fixture'}),{interval:10});
    expect(transport).toHaveBeenCalledTimes(1);
    const prompt = JSON.parse(String(transport.mock.calls[0][1]?.body)).messages[1].content;
    for (const text of ['BLUE_OCEAN','扬帆','抬头','SUNNY_WEATHER']) expect(prompt).toContain(text);
    expect(threads).toHaveLength(1);
    expect(JSON.stringify([writer.settings(),notices,log.readTurns(key),storage.getSession('default')])).not.toContain(keyText);
    expect(JSON.stringify(log.readTurns(key))).not.toContain('hidden');
    await call('set_reader_provider',{provider:'codex',revision});
    const back = await send('观察海面');
    expect(back.thread).not.toBe(thread);
    expect(back.thread.requests[0]).toContain('白鸟掠过');
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('sends the same resolved rules to an API writer, keeping the template untouched',async()=>{
    const preset = parsePresetJson({prompts:[
      {identifier:'guidance',content:'{{#setvar v}}<|voice|>{{/setvar}}{{getvar::v}}'},
    ]},{id:'api-guide'});
    storage.savePreset(preset);
    storage.saveConfig({activePresetId:preset.id});
    const transport=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>Response.json({
      choices:[{finish_reason:'stop',message:{content:'我回到港口。'}}],
    }));
    await call('set_reader_provider',{provider:'openai',api:{baseUrl:'http://127.0.0.1:19001',model:'fixture',stream:false},revision:''});
    const result=await call('stage_director_input',{text:'回港',source:'ui',sendToWriter:true,submissionId:randomUUID(),
      writerRevision:writer.settings().revision,expected:{cardId:'ship',chatSlot:'default',turnId:null},
      presetMacros:{presetId:preset.id,values:[['<|voice|>','正文使用第一人称']],variables:[]}});
    expect(result.structuredContent?.ok).toBe(true);
    await vi.waitFor(()=>expect(notices.at(-1)?.phase).toBe('complete'),{interval:10});
    const {messages}=JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(messages[1].content).toContain('正文使用第一人称');
    expect(messages[1].content).not.toMatch(/<\|voice\|>|\{\{#setvar/);
    expect(storage.getPreset(preset.id)?.prompts[0].content).toContain('<|voice|>');
    expect(storage.getSession('default').stagedScriptPromptScope).toBeUndefined();
  });

  const apiTurn = async (edits:Record<string,unknown>={}) => {
    const api = {baseUrl:'http://127.0.0.1:19001',model:'fixture',...edits};
    await call('set_reader_provider',{provider:'openai',api,revision:writer.settings().revision});
    const submissionId = randomUUID();
    await call('stage_director_input',{submissionId,source:'ui',sendToWriter:true,text:'等待潮水',
      writerRevision:writer.settings().revision,
      expected:{cardId:'ship',chatSlot:'default',turnId:log.readTurns(key).at(-1)?.turnId ?? null}});
    return submissionId;
  };

  it('keeps preset records out of a slow Codex preview and saves them with the full floor once', async () => {
    vi.useFakeTimers({toFake:['Date', 'setTimeout', 'clearTimeout']});
    try {
      const {thread} = await send('听风');
      thread.progress!({activity:'thinking'});
      expect(notices.at(-1)?.draftStage).toBe('thinking');
      const header = '<recorder_thinking>灯塔值守日志：钟停在七点。</recorder_thinking>';
      const text = '第一句。' + '星河'.repeat(2000);
      thread.progress!({text:header + text});
      await vi.advanceTimersByTimeAsync(45 * 60_000);
      expect(notices.at(-1)).toMatchObject({phase:'writing',draftStage:'body',preview:text});
      expect(thread.alive).toBe(true);
      const old = {turnId:storage.getSession('default').lastIssuedCommitId!,narrative:'迟到的回复'};
      expect((await commitStoryTurn(old,storage,log)).ok).toBe(false);
      expect((await commitStoryTurn(old,storage,log,randomUUID())).ok).toBe(false);
      expect(log.readTurns(key)).toHaveLength(0);
      thread.progress!({text:header + text + '<summary>NOTE'});
      await vi.advanceTimersByTimeAsync(1000);
      expect(notices.at(-1)).toMatchObject({phase:'writing',draftStage:'summary',preview:text});
      expect(JSON.stringify(notices)).not.toMatch(/灯塔值守日志|NOTE/);
      thread.finish!(header + text + '<summary>NOTE</summary>');
      await vi.waitFor(() => expect(['complete','failed']).toContain(notices.at(-1)?.phase));
      expect(notices.at(-1)?.phase, notices.at(-1)?.message).toBe('complete');
      expect(log.readTurns(key)).toHaveLength(1);
      expect(new StoryLogStore(dir).readTurns(key)[0].narrative).toContain(header + text);
      expect(JSON.stringify(notices)).not.toContain('灯塔值守日志');
      expect(notices.at(-1)?.preview).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it('keeps the preset field intact while treating example scene, summary and state tags as inert text', async () => {
    const {thread} = await send('到达灯塔');
    const note = '<recorder_thinking>值守日志。<tp>旧码头</tp><summary>示例摘要</summary>' +
      '<UpdateVariable><JSONPatch>[{"op":"add","path":"/decoy","value":123}]</JSONPatch></UpdateVariable>' +
      '<recorder_thinking> <gametxt>示例</gametxt></recorder_thinking>';
    const scene = '<tp>08:00@灯塔@晴</tp>';
    const body = '<gametxt>白鸟越过海峡。</gametxt>';
    const update = '<UpdateVariable><Analysis>登塔</Analysis><JSONPatch>[{"op":"add","path":"/tower","value":1}]</JSONPatch></UpdateVariable>';
    const value = '<recorder_output>' + note + '<recorder_body>' + scene + body +
      '</recorder_body><recorder_after_format>' + update + '<summary>已抵达灯塔。</summary></recorder_after_format></recorder_output>';
    thread.progress!({text:value});
    expect(notices.at(-1)?.preview).toBe('白鸟越过海峡。');
    await complete(value);
    const saved = new StoryLogStore(dir).readTurns(key)[0];
    expect(saved.narrative).toContain(note);
    expect(saved.displayNarrative).toContain(note);
    expect(saved.memorySummary).toBe('已抵达灯塔。');
    expect(saved.statData?.tower).toBe(1);
    expect(saved.statData?.decoy).toBeUndefined();
    expect(saved.mvuCommands).toHaveLength(1);
    expect(JSON.stringify(notices)).not.toMatch(/旧码头|示例摘要|值守日志|decoy/);
  });

  it('preserves partial API prose on a length stop without leaking thoughts or writing a floor', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(new ReadableStream<Uint8Array>({start(c){ controller = c; }}));
    const emit = (delta:Record<string,string>, finish_reason?:string) =>
      controller.enqueue(Buffer.from('data: ' + JSON.stringify({choices:[{index:0,delta,finish_reason}]}) + '\n\n'));
    vi.spyOn(globalThis,'fetch').mockResolvedValue(response);
    vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
    try {
      const submissionId = await apiTurn({stream:true});
      emit({reasoning_content:'PRIVATE'});
      await vi.waitFor(() => expect(notices.at(-1)?.draftStage).toBe('thinking'));
      await vi.advanceTimersByTimeAsync(35 * 60_000);
      expect(notices.at(-1)?.phase).toBe('writing');
      emit({content:'<think>PRIVATE</think>浪'});
      emit({content:'花。<UpdateVariable>PATCH'},'length');
      controller.enqueue(Buffer.from('data: [DONE]\n\n'));
      controller.close();
      await vi.waitFor(() => expect(notices.at(-1)?.phase).toBe('failed'));
      const status = writer.status(storage.getConfig(),storage.getSession('default'));
      expect(status).toMatchObject({preview:'浪花。',submissionId});
      expect(status?.message).toContain('输出上限');
      expect(JSON.stringify(notices)).not.toMatch(/PRIVATE|PATCH/);
      expect(log.readTurns(key)).toHaveLength(0);
      expect(storage.getSession('default').stagedSidePaneInput).toBe('等待潮水');
    } finally { vi.useRealTimers(); }
  });

  it('keeps a full 60k-token streamed reply and includes older history beyond the Codex byte and token budgets',async()=>{
    storage.saveConfig({memoryPlugin:{...storage.getConfig().memoryPlugin, enabled:false}});
    for (const marker of ['最早的潮汐表','中间的风向标','最近的码头']) {
      log.appendTurn(key,{narrative:marker + '船帆'.repeat(42500)});
    }
    // 60,000 tokens with o200k_base. The last line differs so a cut or repeated chunk cannot pass.
    const line = '雨后的码头渐渐安静，船舷边的浪花映出一盏盏灯。\n';
    const tail = '钟声传来。他收起了水手留下的旧地图。最后一盏航灯熄灭。';
    const data = (content:string, stop=false) => 'data: '+JSON.stringify({
      choices:[{index:0,delta:{content},finish_reason:stop ? 'stop' : null}],
    })+'\n\n';
    const stream = new ReadableStream({
      start(controller) {
        for (let i=0;i<2399;i++) controller.enqueue(Buffer.from(data(line)));
        controller.enqueue(Buffer.from(data(tail,true)+'data: [DONE]\n\n'));
        controller.close();
      },
    });
    const transport = vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(stream));
    const submissionId = await apiTurn();
    await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({submissionId, phase:'complete'}),{interval:10,timeout:6000});
    expect(transport).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body).toMatchObject({n:1,stream:true,max_tokens:60000,temperature:1,frequency_penalty:0,presence_penalty:0,top_p:0.95});
    expect(body.messages[1].content).toContain('最早的潮汐表');
    expect(body.messages[1].content).toContain('最近的码头');
    expect(notices.some(n=>n.phase==='choosing')).toBe(false);
    expect(notices.at(-1)?.preview).toBeUndefined();
    expect(new StoryLogStore(dir).readTurns(key).at(-1)?.narrative).toBe(line.repeat(2399) + tail);
  },10000);

  it('honors a smaller API history budget while keeping the latest turn',async()=>{
    storage.saveConfig({memoryPlugin:{...storage.getConfig().memoryPlugin,enabled:false}});
    for (const marker of ['最早的潮汐表','最近的码头']) log.appendTurn(key,{narrative:marker+'船帆'.repeat(1400)});
    const transport = vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[{message:{content:'潮水退了。'}}]}));
    await apiTurn({contextTokens:8000,maxTokens:4000});
    await vi.waitFor(()=>expect(notices.at(-1)?.phase).toBe('complete'),{interval:10});
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body.messages[1].content).not.toContain('最早的潮汐表');
    expect(body.messages[1].content).toContain('最近的码头');
  });

  it('waits for selection, cancels without writing, and prevents stale or simultaneous choices',async()=>{
    const transport = vi.spyOn(globalThis,'fetch').mockImplementation(async () => Response.json({
      choices:['潮水上涨。','潮水退了。'].map((text,index)=>({index,message:{
        content:'<think>private</think><recorder_thinking>航行记录'+index+'</recorder_thinking><gametxt>'+text+'</gametxt><UpdateVariable><JSONPatch>'+
          JSON.stringify([{op:'add',path:'/tide',value:index}])+'</JSONPatch></UpdateVariable>',
      }})),
    }));
    const pending = async () => {
      const submissionId = await apiTurn({replyCount:2});
      await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({submissionId,phase:'choosing',choiceCount:2}),{interval:10});
      expect(log.readTurns(key)).toHaveLength(0);
      expect(storage.getSession('default').statData?.tide).toBeUndefined();
      return submissionId;
    };
    const stale = await pending();
    await call('cancel_submission',{submissionId:stale});
    const submissionId = await pending();
    await expect(call('choose_reader_reply',{submissionId:stale,index:0})).rejects.toThrow(/失效/);
    await expect(call('choose_reader_reply',{submissionId,index:2})).rejects.toThrow(/失效/);
    expect((await call('get_reader_choice',{submissionId,index:1})).structuredContent?.text).toBe('潮水退了。');
    const accepted = call('choose_reader_reply',{submissionId,index:1});
    await expect(call('choose_reader_reply',{submissionId,index:0})).rejects.toThrow(/失效/);
    await accepted;
    expect(transport).toHaveBeenCalledTimes(2);
    expect(storage.getSession('default').statData?.tide).toBe(1);
    expect(log.readTurns(key)).toHaveLength(1);
    expect(log.readTurns(key)[0].narrative).toContain('潮水退了');
    expect(log.readTurns(key)[0].narrative).toContain('<recorder_thinking>航行记录1</recorder_thinking>');
    expect(JSON.stringify(log.readTurns(key))).not.toMatch(/上涨|航行记录0|private/);
  });

  it('fails closed for an unconfigured or stale pink button and never falls back on API errors',async()=>{
    const transport = vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('denied',{status:403}));
    const primary = {baseUrl:'http://127.0.0.1:19001/v1',model:'regular'};
    await call('set_reader_provider',{provider:'openai',revision:'',api:primary,apiKey:'primary-key'});
    const original = writer.settings();
    const pink = {baseUrl:'http://127.0.0.1:19002/custom',model:'pink'};
    const stage = (writerRevision:string) => call('stage_breakline_input',{
      submissionId:randomUUID(),source:'ui',sendToWriter:true,text:'看向山顶',writerRevision,
      expected:{cardId:'ship',chatSlot:'default',turnId:null},
    });
    await expect(stage('')).rejects.toThrow(/破线发送/);
    expect(storage.getSession('default').readerWriterId).toBeUndefined();
    await call('set_breakline_api',{provider:'openai',revision:'',api:pink,apiKey:'pink-key'});
    const rev = writer.settings('breakline').revision;
    await expect(stage(original.revision)).rejects.toThrow(/破线发送设置已变更/);
    await call('set_breakline_api',{provider:'openai',revision:rev,api:{...pink,model:'rose'}});
    await expect(stage(rev)).rejects.toThrow(/已变更/);
    expect(transport).not.toHaveBeenCalled();
    await stage(writer.settings('breakline').revision);
    await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({phase:'failed',target:'breakline',model:'rose'}),{interval:10});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(String(transport.mock.calls[0][0])).toBe(pink.baseUrl + '/chat/completions');
    expect(new Headers(transport.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer pink-key');
    expect(writer.settings()).toEqual(original);
    expect(threads).toHaveLength(0);
    expect(log.readTurns(key)).toHaveLength(0);
    expect(storage.getSession('default')).toMatchObject({stagedSidePaneInput:'看向山顶',readerWriterTarget:'breakline'});
    await call('cancel_submission',{submissionId:notices.at(-1)!.submissionId});
    expect(storage.getSession('default').readerWriterTarget).toBeUndefined();
  });

  it('keeps a Codex lease while configuring the other API, then uses its chosen story on the next ordinary turn',async()=>{
    const first=await send('进港');
    await complete('船慢慢靠岸。');
    const api={baseUrl:'http://127.0.0.1:19002',model:'pink',replyCount:2};
    await call('set_breakline_api',{revision:'',provider:'openai',api});
    expect(first.thread.alive).toBe(true);
    expect(writer.settings()).toEqual({provider:'codex',revision:'',hasApiKey:false});
    const transport=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[
      {message:{content:'潮水上涨。'}},{message:{content:'浅滩上站着白鹭。'}},
    ]}));
    const submissionId=randomUUID();
    await call('stage_breakline_input',{text:'看向滩头',submissionId,source:'ui',sendToWriter:true,
      expected:{cardId:'ship',chatSlot:'default',turnId:log.readTurns(key).at(-1)?.turnId},
      writerRevision:writer.settings('breakline').revision});
    await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({phase:'choosing',target:'breakline',choiceCount:2}),{interval:10});
    expect(first.thread.alive).toBe(false);
    expect(log.readTurns(key)).toHaveLength(1);
    await call('choose_reader_reply',{submissionId,index:1});
    const next=await send('登岸');
    expect(next.thread).not.toBe(first.thread);
    expect(next.thread.requests[0]).toContain('浅滩上站着白鹭');
    expect(next.thread.requests[0]).not.toContain('潮水上涨');
    expect(transport).toHaveBeenCalledTimes(1);
    await complete('脚下是湿润的泥沙。');
  });

  it('keeps the draft on an incomplete API reply without retrying through Codex',async()=>{
    const api = {baseUrl:'http://127.0.0.1:19001',model:'fixture',stream:true};
    await call('set_reader_provider',{provider:'openai',api,revision:''});
    const transport = vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(
      'data: {"choices":[{"delta":{"content":"海浪"}}]}\n\n'));
    const submissionId = randomUUID();
    await call('stage_director_input',{submissionId,source:'ui',sendToWriter:true,text:'转舵',
      writerRevision:writer.settings().revision,expected:{cardId:'ship',chatSlot:'default',turnId:null}});
    await vi.waitFor(()=>expect(notices.at(-1)).toMatchObject({submissionId,phase:'failed'}),{interval:10});
    expect(threads).toHaveLength(0);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(notices.at(-1)?.preview).toBe('海浪');
    expect(log.readTurns(key)).toHaveLength(0);
    expect(storage.getSession('default').stagedSidePaneInput).toBe('转舵');
    await call('cancel_submission',{submissionId});
    expect(storage.getSession('default').readerWriterId).toBeUndefined();
  });

  it('writes complete public turns, keeps one context and sends the changed action and script prompts',async()=>{
    const a=await send('启航');
    expect(a.thread.requests[0]).toContain('BLUE_OCEAN');
    expect(a.thread.requests[0]).toContain('PROMPT_启航');
    expect(()=>turns.pull({userMessage:'插队'})).toThrow(/侧栏/);
    const id=storage.getSession('default').lastIssuedCommitId!;
    await expect(turns.commit({turnId:id,narrative:'错误'},x=>commitStoryTurn(x,storage,log))).rejects.toThrow();
    await complete('<gametxt>离岸。</gametxt>');
    expect(log.readTurns(key)[0].userMessage).toBe('启航');
    const b=await send('升帆');
    expect(b.thread).toBe(a.thread);
    expect(b.thread.requests[1]).toContain('PROMPT_升帆');
    expect(b.thread.requests[1]).not.toContain('BLUE_OCEAN');
    expect(notices.at(-1)).toMatchObject({round:2,reused:true});
    await complete('船帆鼓起。');
    expect(log.readTurns(key)).toHaveLength(2);
    await call('reset_reader_writer',{});
    expect(a.thread.alive).toBe(false);
    expect((await send('下一程')).thread).not.toBe(b.thread);
  });

  it('keeps the default writer past 100k tokens and renews it at 200k when the model has room',async()=>{
    const a=await send('出发');
    a.thread.usage={contextTokens:112345,contextWindow:400000};
    await complete('离开港口。');
    const b=await send('继续');
    expect(b.thread).toBe(a.thread);
    b.thread.usage={contextTokens:200000,contextWindow:400000};
    await complete('抵达灯塔。');
    expect(b.thread.alive).toBe(false);
    const c=await send('靠岸');
    expect(c.thread).not.toBe(b.thread);
    await complete('抛锚。');
  });

  it.each([{writerLeaseMaxTurns:1},{statelessPerTurn:true},{writerLeaseMaxContextTokens:5000}])(
    'retires the thread when its policy is met %o',async policy=>{
      storage.saveConfig(policy);
      const a=await send('甲');
      await complete('船身晃动。');
      expect(a.thread.alive).toBe(false);
      const b=await send('乙');
      expect(b.thread).not.toBe(a.thread);
      expect(b.thread.requests[0]).toContain('BLUE_OCEAN');
      expect(b.thread.requests[0]).toContain('船身晃动');
    });

  it('rejects duplicate submissions, cancels only the current writer and ignores late replies',async()=>{
    const a=await send('收帆');
    const dup=await call('stage_director_input',{submissionId:a.submissionId,source:'ui',sendToWriter:true,text:'收帆',
      expected:{cardId:'ship',chatSlot:'default',turnId:null}});
    expect(dup.isError).toBe(true);
    expect((await call('cancel_submission',{submissionId:randomUUID()})).structuredContent?.canceled).toBe(false);
    expect(a.thread.alive).toBe(true);
    expect((await call('cancel_submission',{submissionId:a.submissionId})).structuredContent?.canceled).toBe(true);
    expect(a.thread.alive).toBe(false);
    const b=await send('重新出发');
    a.thread.finish!('迟到的回复');
    await complete('扬帆。');
    expect(a.submissionId).not.toEqual(b.submissionId);
    expect(log.readTurns(key).map(t=>t.userMessage)).toEqual(['重新出发']);
  });

  it('rejects changed history while a reply is in flight and keeps the action recoverable',async()=>{
    const a=await send('靠岸');
    log.appendTurn(key,{userMessage:'另一条行动',narrative:'岸边'});
    a.thread.finish!('旧船靠岸');
    await vi.waitFor(()=>expect(notices.at(-1)?.phase).toBe('failed'),{interval:10});
    expect(log.readTurns(key)).toHaveLength(1);
    expect(storage.getSession('default').stagedSidePaneInput).toBe('靠岸');
    await call('cancel_submission',{submissionId:a.submissionId});
    expect(storage.getSession('default').readerWriterId).toBeUndefined();
  });

  it('keeps an active and a retained thread across helper snapshot writes but retires it after a text edit',async()=>{
    const a=await send('望远镜');
    await complete('海岸。');
    const first=log.readTurns(key)[0].turnId;
    expect(log.checkLatestSnapshot(key,first,{level:1})).toBe(true);
    writer.sync();
    const b=await send('继续');
    expect(a.thread).toBe(b.thread);
    expect(log.checkLatestSnapshot(key,first,{level:2})).toBe(true);
    await complete('岸灯亮。');
    log.editTurn(key,first,'悬崖。');
    writer.sync();
    expect(a.thread.alive).toBe(false);
    const c=await send('举灯');
    expect(c.thread).not.toBe(a.thread);
    expect(c.thread.requests[0]).toContain('悬崖。');
  });

  it('does not leak the prior writer after a persona change',async()=>{
    const a=await send('驶向西边');
    await complete('太阳很低。');
    storage.saveConfig({userPersona:'水手'});
    expect((await send('换班')).thread).not.toBe(a.thread);
    expect(a.thread.alive).toBe(false);
  });

  it('does not repeat unchanged MVU sections and preserves array replacements and deletions',()=>{
    const before={big:'x'.repeat(8192),arr:[1,2],stats:{'a.b':1,gone:'old'}};
    const after={big:before.big,arr:[4],stats:{'a.b':3}};
    const delta=writerStateUpdate(JSON.stringify(before),JSON.stringify(after));
    expect(delta).not.toContain(before.big);
    expect(JSON.parse(delta.split('\n')[1])).toEqual([
      {path:['arr'],value:[4]},{path:['stats','a.b'],value:3},{path:['stats','gone'],removed:true},
    ]);
  });
});
