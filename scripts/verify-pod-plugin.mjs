// Installs and removes the optional plugin in a throwaway Codex home. No
// messages, external providers, or changes to the signed-in user's profile.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const root=process.env.POD_TEST_PACKAGE ? path.resolve(process.env.POD_TEST_PACKAGE) : project;
const {default:actions}=await import(pathToFileURL(path.join(root,'desktop','codex.cjs')).href);
const runtime=project===root?process.execPath:path.join(root,'runtime','node.exe');
const port=29000+Math.floor(Math.random()*5400);
const temp=fs.mkdtempSync(path.join(project,'data','pod-cli-'));
const profile=path.join(temp,'test-profile');
const home=path.join(temp,'命定之诗 测试');
const cfg=path.join(temp,'test-codex-home');
const cli=actions.findCli();
const env={...process.env,HOME:profile,USERPROFILE:profile,CODEX_HOME:cfg,POD_HOME:home,POD_PORT:String(port)};
const legacy=path.join(project,'tests','fixtures','legacy-pod.md');
const link=path.join(profile,'.agents','skills','pod','SKILL.md');
const old=fs.readFileSync(legacy);
fs.mkdirSync(path.dirname(link),{recursive:true});
fs.writeFileSync(link,old);
fs.mkdirSync(path.join(profile,'.git'),{recursive:true});
fs.mkdirSync(cfg);
const live=path.join(os.homedir(),'.agents','skills','pod','SKILL.md');
const liveBefore=fs.existsSync(live)?fs.readFileSync(live):null;
const localConfig=path.join(cfg,'config.toml');
const fixture=process.argv.includes('--native-writer') ? await (await import('./verify-native-writer.mjs')).responses() : null;
if(fixture){
  for(const k of Object.keys(env))if(/^(OPENAI_|AZURE_OPENAI_|TAVERN_|CODEX_API_KEY)/i.test(k))delete env[k];
  env.OPENAI_BASE_URL=fixture.address;
}
fs.writeFileSync(localConfig,(fixture?.config||'')+'[projects.'+JSON.stringify(profile)+']\ntrust_level = "trusted"\n'+
  (liveBefore?'[[skills.config]]\npath = '+JSON.stringify(live)+'\nenabled = false\n':''));
const setup=()=>actions.integration({root,home,runtime,port,env,profile,cli});
let service,desktop;
const pending=new Map();
let next=0;
function ask(method,params){
  const id=++next;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('Timed out: '+method));},40000);
    pending.set(id,packet=>{
      clearTimeout(timer);
      if(packet.error)reject(Error(method+' '+String(packet.error.message).slice(0,250)));
      else resolve(packet.result);
    });
    service.stdin.write(JSON.stringify({method,params,id})+'\n');
  });
}
try{
  assert(path.resolve(setup().link)===link && setup().legacy);
  assert(path.resolve(env.CODEX_HOME).startsWith(temp+path.sep));
  await setup().install();
  const installed=await setup().install();
  assert(fs.readFileSync(link,'utf8').includes('pod_reader'));
  assert(fs.readFileSync(link,'utf8').includes('"placement":"right"'));
  assert(!fs.readFileSync(link,'utf8').includes('/rp'));
  const worker=fs.mkdtempSync(path.join(temp,'codex-verify-'));
  if (process.argv.includes('--background') && !fixture) {
    assert(root!==project);
    assert(installed.installedPath.startsWith(cfg+path.sep));
    const manifest=path.join(installed.installedPath,'.mcp.json');
    const mcp=JSON.parse(fs.readFileSync(manifest,'utf8'));
    Object.assign(mcp.mcpServers.pod_reader.env,{TAVERN_CODEX_BIN:path.join(project,'tests','fixtures','codex-writer.mjs'),
      TAVERN_DATA_DIR:worker});
    fs.writeFileSync(manifest,JSON.stringify(mcp));
  }
  console.log('PASS isolated install/update',installed.pluginId);
  service=spawn(cli,['app-server','--listen','stdio://'],{cwd:profile,env,windowsHide:true,stdio:['pipe','pipe','ignore']});
  createInterface({input:service.stdout}).on('line',line=>{
    const message=JSON.parse(line);
    if(pending.has(message.id)){pending.get(message.id)(message);pending.delete(message.id);}
  });
  await ask('initialize',{clientInfo:{name:'pod_verification',version:'1.0.0'},capabilities:{experimentalApi:true}});
  service.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');
  const row=(await ask('skills/list',{cwds:[profile],forceReload:true})).data[0];
  const skills=row.skills.filter(skill=>skill.enabled!==false && ['pod','poem-of-destiny:pod'].includes(skill.name));
  console.log('Registered',skills.map(s=>s.name+' '+(s.description.includes('独立版')?'standalone':'other')));
  assert.equal(skills.filter(s=>s.name==='pod').length,1);
  assert(skills.find(s=>s.name==='pod').description.includes('/pod'));
  assert(skills.some(s=>s.name==='poem-of-destiny:pod'));
  const registrations=(await ask('mcpServerStatus/list',{limit:100})).data;
  const tools=registrations.find(s=>s.name==='pod_reader')?.tools;
  assert.deepEqual(Object.keys(tools??{}).sort(),['story_open_reader','story_reader_status']);
  assert(!fs.existsSync(path.join(home,'Library')));
  const {thread}=await ask('thread/start',{ephemeral:true,cwd:profile,approvalPolicy:'never',sandbox:'read-only'});
  assert(thread.id && thread.ephemeral);
  const call=(tool,args)=>ask('mcpServer/tool/call',{threadId:thread.id,server:'pod_reader',tool,arguments:args});
  const idle=await call('story_reader_status',{});
  assert.equal(idle.structuredContent.connected,false);
  assert(!fs.existsSync(path.join(home,'Library')));
  if(process.argv.includes('--background')){
    const {seedDemo}=await import('./verify-codex-writer.mjs');
    seedDemo(path.join(home,'Library'));
  }
  const opened=await call('story_open_reader',{open:false});
  assert(!opened.isError);
  assert.deepEqual(opened.structuredContent,{url:'http://127.0.0.1:'+port+'/',placement:'right'});
  const again=await call('story_open_reader',{open:false});
  assert.deepEqual(again.structuredContent,opened.structuredContent);
  const html=await (await fetch(opened.structuredContent.url)).text();
  assert(html.includes('phone-breakline-heart') && html.includes('art-draw-all'));
  assert.equal(fs.readdirSync(path.join(home,'Library','stories')).length,0);
  console.log('PASS actual Codex app-server skill, MCP tool and sidebar startup, no new story turns');
  const {connectCore,ensureCore}=await import(pathToFileURL(path.join(root,'dist','pod','client.js')).href);
  process.env.POD_HOME=home;process.env.POD_PORT=String(port);
  desktop=await connectCore('desktop');
  assert(desktop.state.codex);
  const connected=await call('story_reader_status',{});
  assert(connected.structuredContent.desktop && connected.structuredContent.connected);
  if(process.argv.includes('--background')){
    const {background}=await import('./verify-background.mjs');
    await background({root,env,call,home,worker,fixture});
  }
  service.stdin.end();
  for(let i=0;i<30&&service.exitCode===null;i++)await delay(80);
  if(service.exitCode===null)service.kill();
  service.stdin.destroy();
  service.stdout.destroy();
  service=null;
  for(let i=0;i<100 && desktop.channel.open && (await desktop.channel.call('status').catch(()=>null))?.codex;i++)await delay(100);
  if (!desktop.channel.open) {
    // Some Windows Codex builds clean up their entire worker tree. Use
    // the same desktop reconnect path after the named pipe closes.
    desktop=await ensureCore('desktop',runtime);
    console.log('PASS desktop reconnection to plugin-started library');
  }
  assert(!(await desktop.channel.call('status')).codex,'Codex connector still present after exit');
  assert.equal((await fetch(opened.structuredContent.url+'reader/health')).status,200);
  const removed=await setup().remove();
  assert(removed.restored);
  assert(fs.readFileSync(link).equals(old));
  fs.writeFileSync(link,'custom');
  await assert.rejects(setup().install(),/自定义/);
  assert.equal(fs.readFileSync(link,'utf8'),'custom');
  console.log('PASS desktop survives plugin exit, original shortcut restored, custom shortcut preserved');
}finally{
  fixture?.close();
  if(service){service.stdin.end();service.kill();service.stdin.destroy();service.stdout.destroy();}
  if(desktop?.channel.open)await desktop.channel.call('shutdown').catch(()=>{});
  desktop?.channel.close();
  if(liveBefore)assert(fs.readFileSync(live).equals(liveBefore));
  else assert(!fs.existsSync(live));
  console.log('User shortcut unchanged. Isolated test:',path.basename(temp));
}
