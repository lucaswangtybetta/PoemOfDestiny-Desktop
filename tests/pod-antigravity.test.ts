import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { agyCatalog, agyModel, type AntigravityCli } from '../src/pod/antigravity-cli.js';
import { AntigravitySessions } from '../src/pod/antigravity-sessions.js';

const catalog=agyCatalog([
  'orchestrator-demo\tInternal', 'claude-sonnet-5-5-low\tClaude (Low)',
  'gemini-4-neon-high\tGemini Neon (High)', 'gemini-4-neon-low\tGemini Neon (Low)',
  'gemini-4-neon-high\tGemini Neon (High)', 'other\tFixed',
].join('\n'));
const mockReply=(conversation:string)=>({conversation,text:'海面闪光。',contextTokens:200,contextWindow:0});
const setup=(write:AntigravityCli['write'])=>{
  const cli={models:vi.fn(async()=>catalog),write,close:vi.fn()};
  const sessions=new AntigravitySessions(cli);
  const receive=(method:string,body:unknown)=>sessions.receive('writer/'+method,body,()=>{});
  const start=async()=>{
    const handle=randomUUID();
    await receive('start',{handle});
    return {handle,prompt:'测试',settings:{model:'',effort:'high'}};
  };
  return {sessions,cli,receive,start};
};

describe('Antigravity 独立写手',()=>{
  it('优先 Neon，去重并依模型区分思考强度，手选模型不被默认值覆盖',()=>{
    expect(catalog.defaultModel).toBe('gemini-4-neon');
    expect(catalog.models).toHaveLength(3);
    expect(catalog.models[1].efforts).toEqual(['low','high']);
    expect(agyModel(catalog,'','')).toBe('gemini-4-neon-low');
    expect(agyModel(catalog,'claude-sonnet-5-5','low')).toBe('claude-sonnet-5-5-low');
    expect(agyModel(catalog,'other','')).toBe('other');
    expect(()=>agyModel(catalog,'other','high')).toThrow(/不可用/);
    expect(()=>agyModel(catalog,'unknown','')).toThrow(/不可用/);
    expect(()=>agyCatalog('')).toThrow(/没有返回/);
  });
  it('同一写手接回原会话，新写手干净启动，不向客户端泄露平台会话标识',async()=>{
    const calls:(string|undefined)[]=[];
    const {start,receive,sessions,cli}=setup(async(model,id)=>{
      expect(model).toBe('gemini-4-neon-high');
      calls.push(id);
      return mockReply(id??'hidden-'+calls.length);
    });
    const first=await start();
    expect(await receive('write',first)).not.toHaveProperty('conversation');
    await receive('write',first);
    await receive('write',await start());
    expect(calls).toEqual([undefined,'hidden-1',undefined]);
    expect(cli.models).toHaveBeenCalledTimes(1);
    sessions.close();
    expect(cli.close).toHaveBeenCalledOnce();
  });
  it('连接失败后停用旧句柄，不换模型重试',async()=>{
    const calls:string[]=[];
    const {start,receive,sessions}=setup(async model=>{calls.push(model);throw Error('地区不可用');});
    const job=await start();
    await expect(receive('write',job)).rejects.toThrow(/地区/);
    await expect(receive('write',job)).rejects.toThrow(/尚未就绪/);
    expect(calls).toEqual(['gemini-4-neon-high']);
    sessions.close();
  });
  it('拒绝重复提交，取消后废弃延迟到达的回复',async()=>{
    let complete!:()=>void;
    const {start,receive,sessions}=setup(async(_m,_id,_p,_cb,signal)=>{
      await new Promise<void>(resolve=>{complete=resolve;});
      expect(signal.aborted).toBe(true);
      return mockReply('discard');
    });
    const job=await start();
    const result=receive('write',job);
    await vi.waitFor(()=>expect(complete).toBeTypeOf('function'));
    await expect(receive('write',job)).rejects.toThrow(/正在生成/);
    await receive('close',job);
    complete();
    await expect(result).rejects.toThrow(/取消/);
    sessions.close();
  });
});
