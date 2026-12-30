import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { installWriterHooks, openWriterContext, removeWriterHooks } from './antigravity-context.js';
import type { CodexWriterCatalog, CodexWriterModel } from '../core/types.js';
import type { WriterProgress, WriterReply } from '../agy/codex-writer-client.js';

const exec = promisify(execFile);
const levels = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const permissions = {
  toolPermission:'request-review',
  allowNonWorkspaceAccess:false,
  permissions:{deny:['command(*)','mcp(*)','read_file(*)','write_file(*)','read_url(*)','execute_url(*)']},
};

export function findAntigravity() {
  const configured = process.env.POD_AGY_BIN?.trim();
  const name = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const candidates = configured ? [configured] : [
    path.join(os.homedir(),'.gemini','bin',name),
    ...(process.env.PATH ?? '').split(path.delimiter).map(d => path.join(d,name)),
  ];
  const exe = candidates.find(p => path.isAbsolute(p) && fs.statSync(p,{throwIfNoEntry:false})?.isFile());
  if (!exe) throw Error('没有找到 Antigravity CLI。请先安装并登录，再重新打开插件。');
  return exe;
}

// Use the signed-in CLI, without inheriting the game's data directory, API
// keys, host instructions, workspace, Node preload or other connector settings.
function childEnv(cwd: string) {
  const env: NodeJS.ProcessEnv = {};
  const keep = /^(USERPROFILE|HOMEPATH|HOMEDRIVE|HOME|APPDATA|LOCALAPPDATA|SYSTEMROOT|COMSPEC|SYSTEMDRIVE|TMP|TEMP|WINDIR|USERDOMAIN|USERNAME|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|ALL_PROXY|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|PROGRAMDATA|LANG|LC_ALL)$/i;
  for (const [k,v] of Object.entries(process.env)) if (keep.test(k)) env[k] = v;
  const win = process.env.SystemRoot || 'C:\\Windows';
  env.PATH = process.platform === 'win32' ? [win,path.join(win,'System32')].join(';') : '/usr/bin:/bin';
  env.POD_WRITER_WORKER = '1';
  env.TAVERN_DATA_DIR = path.join(cwd,'inactive');
  env.NO_COLOR = '1';
  return env;
}

// Go-based CLI processes do not automatically read Windows' Internet Settings.
// Honor the signed-in user's enabled manual setting and exceptions, just for this
// process. An explicit environment, per-protocol config or PAC remains untouched.
async function cliEnvironment(cwd:string) {
  const env = childEnv(cwd);
  if (process.platform !== 'win32' || Object.keys(env).some(key=>/^(https?|all)_proxy$/i.test(key))) return env;
  try {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows','System32','reg.exe');
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const {stdout} = await exec(reg,['query',key],{windowsHide:true,timeout:1500,encoding:'utf8',maxBuffer:262144});
    if (/^\s*AutoConfigURL\s+REG_\w+\s+\S/im.test(stdout)) return env;
    const proxy = /^\s*ProxyServer\s+REG_\w+\s+([^\s;=@]+)\s*$/im.exec(stdout)?.[1];
    if (!proxy) return env;
    const {parseWindowsRegProxy} = await import(new URL('../../lib/proxy-detect.mjs',import.meta.url).href);
    const [url] = parseWindowsRegProxy(stdout) as string[];
    if (!url || !/^https?:\/\//i.test(url)) return env;
    const exceptions = /^\s*ProxyOverride[ \t]+REG_\w+[ \t]+([^\r\n]+)/im.exec(stdout)?.[1] ?? '';
    const bypass = exceptions.split(';').map(x=>x.trim()).filter(x=>x && x !== '<local>');
    const existing = Object.keys(env).find(key=>/^no_proxy$/i.test(key)) ?? 'NO_PROXY';
    env[existing] = [env[existing],'localhost','127.0.0.1','::1',...bypass].filter(Boolean).join(',');
    env.HTTPS_PROXY = env.HTTP_PROXY = url;
  } catch { /* CLI falls back to its inherited connection */ }
  return env;
}

export function agyCatalog(raw: string): CodexWriterCatalog {
  const models = new Map<string,CodexWriterModel>();
  for (const line of raw.replace(/\x1b\[[0-9;]*m/g,'').split(/\r?\n/)) {
    const match = /^([a-z0-9][a-z0-9_.-]{1,120})\t+([^\t]{1,180})/i.exec(line.trim());
    if (!match || /orchestrator/i.test(match[1])) continue;
    const [,slug,title] = match;
    const level = /-(none|low|medium|high|xhigh|max)$/i.exec(slug)?.[1]?.toLowerCase() || '';
    const id = level ? slug.slice(0,-1-level.length) : slug;
    const item = models.get(id) ?? { id, name:title.replace(/\s*\((?:none|low|medium|high|xhigh|max)\)\s*$/i,'').trim(),
      efforts:[] as string[], defaultEffort:'' };
    if (level && !item.efforts.includes(level)) item.efforts.push(level);
    item.efforts.sort((a,b) => levels.indexOf(a) - levels.indexOf(b));
    item.defaultEffort = item.efforts.includes('low') ? 'low' : item.efforts[0] ?? '';
    models.set(id,item);
  }
  const list = [...models.values()];
  if (!list.length) throw Error('Antigravity 没有返回可用的写手模型。请确认 CLI 已登录。');
  // Prefer Neon only for the default selection. An explicit choice wins, and
  // errors never cause an automatic retry against a different model.
  const preferred = list.find(item=>item.id==='gemini-4-neon') ??
    list.find(item=>/(^|-)neon($|-)/i.test(item.id)) ?? list[0];
  return {defaultModel:preferred.id, models:list};
}

export function agyModel(catalog: CodexWriterCatalog, model: string, effort: string) {
  const item = catalog.models.find(x => x.id === (model || catalog.defaultModel));
  const level = effort || item?.defaultEffort || '';
  if (!item || (level && !item.efforts.includes(level))) throw Error('Antigravity 模型或思考强度不可用，请重新选择。');
  return level ? item.id + '-' + level : item.id;
}

function failure(text: string, canceled: boolean, model = '') {
  if (canceled) return Error('已停止 Antigravity 写作。');
  if (/location is not supported|not (?:supported|available) in (?:your|this) (?:country|region)/i.test(text))
    return Error('Antigravity · ' + (model.includes('neon') ? 'Gemini Neon' : model || '当前模型') +
      ' 暂不支持当前地区。已保留输入，可在 API设置 手动更换模型。');
  if (/sign in|log.?in|unauthenticated|authentication required|not logged|credential/i.test(text))
    return Error('请先登录本机 Antigravity CLI，再重新连接。');
  if (/quota|rate.limit|resource.exhausted|429\b/i.test(text))
    return Error('Antigravity 暂时没有可用额度，请稍后重试或切换模型。');
  if (/timeout|timed out|deadline exceeded/i.test(text)) return Error('Antigravity 响应超时，请检查连接后重试。');
  if (/not found.*conversation|conversation.*not found/i.test(text)) return Error('原 Antigravity 会话已失效，请重置写手再试。');
  return Error('Antigravity 没有成功返回正文。请检查 CLI 登录状态、模型和网络。');
}

export type AgyResult = WriterReply & {conversation:string};
const validId = (x:unknown):x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9_-]{7,127}$/i.test(x);

export class AntigravityCli {
  private dir?: string;
  private async options() {
    if (!this.dir) {
      this.dir = fs.mkdtempSync(path.join(os.tmpdir(),'pod-agy-writer-'));
      try { installWriterHooks(this.dir); } catch {
        this.close();
        throw Error('无法在独立写手中加载分段传输组件，请重新安装 POD 插件。');
      }
    }
    return {cwd:this.dir, env:await cliEnvironment(this.dir), windowsHide:true, shell:false as const};
  }

  async models(signal: AbortSignal) {
    const exe = findAntigravity();
    const result = await exec(exe,['models'],{...await this.options(),signal,timeout:45000,maxBuffer:1024*1024,encoding:'utf8'})
      .catch((e:{stderr?:string;stdout?:string}) => {throw failure(String(e.stderr)+String(e.stdout),signal.aborted);});
    return agyCatalog(result.stdout);
  }

  async write(model:string, conversation:string|undefined, prompt:string, progress:WriterProgress, signal:AbortSignal) {
    const exe = findAntigravity();
    const args = ['--no-server','--disable-slash-commands','--settings',JSON.stringify(permissions),
      '--input-format','stream-json','--output-format','stream-json','--print-timeout','12m','--model',model];
    if (conversation) {
      if (!validId(conversation)) throw Error('Antigravity 会话标识无效。');
      args.push('--conversation',conversation);
    }
    const options = await this.options();
    if (signal.aborted) throw failure('',true);
    // A single large user message is truncated by AGY. Keep the message short
    // and supply this turn through its native hooks, once, on the verified ID.
    const context = await openWriterContext(options.cwd,prompt,!!conversation);
    options.env.POD_INJECT_PIPE = context.pipe;
    options.env.PATH = path.dirname(process.execPath) + path.delimiter + options.env.PATH;
    return new Promise<AgyResult>((resolve,reject) => {
      if (signal.aborted) return reject(failure('',true));
      const child = spawn(exe,args,options);
      let finished = false, sent = false, id = '', buffer = '', errors = '', publicDraft = '';
      let nextPreview = 0;
      let response: AgyResult|undefined;
      const timer = setTimeout(() => fail(failure('timeout',false)), 735000);
      const cancel = () => fail(failure('',true));
      function clear() {
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
      }
      function fail(err:Error) {
        if (finished) return;
        clear();
        if (child.exitCode === null && !child.killed) child.kill();
        reject(err);
      }
      function line(raw:string) {
        if (!raw.trim() || finished) return;
        let event;
        try {event=JSON.parse(raw);}
        catch {return fail(Error('Antigravity 的返回格式无法识别，请检查 CLI 版本。'));}
        if (event?.event === 'init') {
          if (sent || !validId(event.conversation_id) || (conversation && conversation !== event.conversation_id))
            return fail(Error('Antigravity 未能接回原会话，已停止发送。'));
          if (event.init?.model && event.init.model !== model)
            return fail(Error('Antigravity 未能选中指定模型，已停止发送。'));
          id = event.conversation_id;
          sent = true;
          child.stdin.end(JSON.stringify({event:'user',message:{content:context.bind(id)}})+'\n');
        } else if (event?.event === 'step_update') {
          const step = event.step_update;
          if (!sent || (step?.conversation_id && step.conversation_id !== id)) return;
          if (step?.step_type === 'agent_response' && typeof step.text_delta === 'string' && step.text_delta) {
            // AGY streams increments, while the shared draft renderer expects
            // a complete snapshot. Do not include thinking or tool steps.
            publicDraft += step.text_delta;
            if (publicDraft.length > 8_000_000) return fail(Error('Antigravity 返回内容过长。'));
            if (Date.now() >= nextPreview) {
              progress({text:publicDraft});
              nextPreview = Date.now() + 90;
            }
          }
        } else if (event?.event === 'result') {
          const result = event.result;
          if (!sent || response || result?.status !== 'SUCCESS' || result.conversation_id !== id ||
              typeof result.response !== 'string' || !result.response.trim() || result.response.length > 8_000_000)
            return fail(failure(errors+JSON.stringify(result),signal.aborted,model));
          const delivery = context.receipt();
          if (!delivery || result.response.trim() === 'POD_CONTEXT_MISSING' || /<truncated\s+\d+\s+bytes>/i.test(result.response))
            return fail(Error('Antigravity 未确认完整收到本轮分段资料，已保留输入，没有写入楼层。请检查写手插件和工作区钩子。'));
          if (publicDraft) progress({text:publicDraft});
          const tokens = result.usage?.total_tokens;
          response = {conversation:id,text:result.response,contextTokens:Number.isSafeInteger(tokens)&&tokens>0?tokens:0,contextWindow:0,delivery};
        } else if (event?.event === 'error') fail(failure(JSON.stringify(event.error),signal.aborted,model));
      }
      signal.addEventListener('abort',cancel,{once:true});
      child.once('error',()=>fail(Error('无法启动 Antigravity CLI，请检查安装位置。')));
      child.stdin.once('error',()=>fail(failure(errors,signal.aborted,model)));
      child.stderr.setEncoding('utf8').on('data',s=>{errors=(errors+s).slice(-4096);});
      child.stdout.setEncoding('utf8').on('data',(s:string)=>{
        buffer += s;
        let i;
        while (!finished && (i=buffer.indexOf('\n')) !== -1) {
          line(buffer.slice(0,i));
          buffer=buffer.slice(i+1);
        }
        if (buffer.length > 16_000_000) fail(Error('Antigravity 事件过大，已停止接收。'));
      });
      child.once('close',code=>{
        if (buffer) line(buffer);
        if (finished) return;
        if (code !== 0 || !response) return fail(failure(errors,signal.aborted,model));
        clear();
        resolve(response);
      });
    }).finally(()=>context.close());
  }

  close() {
    // Only remove an empty workspace we created. Never delete user files.
    if (this.dir) {
      removeWriterHooks(this.dir);
      try {fs.rmdirSync(this.dir);} catch { /* still in use */ }
    }
    this.dir = undefined;
  }
}
