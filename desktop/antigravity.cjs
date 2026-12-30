'use strict';
// The official plugin installer owns registration. Generate a tiny local
// descriptor pointing to this extracted version's Node, never to a shell.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);
const id='poem-of-destiny';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function findCli(){
  const bin=process.platform==='win32'?'agy.exe':'agy';
  const candidates=[process.env.POD_AGY_BIN,path.join(os.homedir(),'.gemini','bin',bin),
    ...(process.env.PATH||'').split(path.delimiter).map(dir=>path.join(dir,bin))];
  const file=candidates.find(x=>x&&path.isAbsolute(x)&&fs.statSync(x,{throwIfNoEntry:false})?.isFile());
  if(!file)throw Error('请先安装 Antigravity CLI 并登录，再安装对应插件。');
  return file;
}
function integration({root,home,runtime,port,env=process.env,cli=findCli()}){
  const hub=path.join(home,'Antigravity');
  const source=path.join(root,'connectors','antigravity');
  const server=path.join(root,'dist','pod','antigravity-plugin.js');
  const run=async(...args)=>{
    const {stdout}=await execFile(cli,['plugin',...args],{cwd:hub,env,windowsHide:true,shell:false,timeout:45000,encoding:'utf8',maxBuffer:2097152});
    return stdout;
  };
  async function current(){
    fs.mkdirSync(hub,{recursive:true});
    const entries=JSON.parse(await run('list','--json'))??[];
    const entry=entries.find(x=>x.name===id);
    if(!entry)return null;
    const config=path.join(entry.path,'mcp_config.json');
    const managed=fs.existsSync(config) && read(config)?.mcpServers?.pod?.env?.POD_CONNECTOR==='antigravity';
    if(!managed)throw Error('已安装同名自定义插件，已为你保留。请先在 Antigravity 中处理同名插件。');
    return entry;
  }
  async function install(){
    if(!path.isAbsolute(runtime)||!fs.existsSync(runtime)||!fs.existsSync(server))
      throw Error('内置运行环境不完整，请重新打开命定之诗安装包。');
    const prior=await current();
    const dir=fs.mkdtempSync(path.join(hub,'pod-'));
    fs.mkdirSync(path.join(dir,'skills','pod'),{recursive:true});
    for(const file of ['plugin.json','skills/pod/SKILL.md'])fs.copyFileSync(path.join(source,file),path.join(dir,file));
    fs.copyFileSync(path.join(root,'plugin','assets','pod','pod.svg'),path.join(dir,'pod.svg'));
    const params={command:runtime,args:[server],env:{POD_HOME:home,POD_PORT:String(port),POD_AGY_BIN:cli,POD_CONNECTOR:'antigravity'}};
    fs.writeFileSync(path.join(dir,'mcp_config.json'),JSON.stringify({mcpServers:{pod:params}},null,2)+'\n');
    await run('validate',dir,'--strict');
    let backup;
    if(prior) {
      backup=path.join(fs.mkdtempSync(path.join(hub,'rollback-')),id);
      fs.cpSync(prior.path,backup,{recursive:true,verbatimSymlinks:true});
      await run('uninstall',id);
    }
    try {
      await run('install',dir);
      let item=await current();
      if(item&&!item.enabled){await run('enable',id);item=await current();}
      if(!item?.enabled||!item.skills?.includes('pod')||!item.mcpServers?.includes('pod'))
        throw Error('未检测到 /pod 和对应的侧栏服务。请检查 Antigravity 插件列表。');
      return item;
    } catch(err) {
      if(backup) {
        const item=await current();
        if(item)await run('uninstall',id);
        await run('install',backup);
        if(!prior.enabled)await run('disable',id);
      }
      throw err;
    }
  }
  async function remove(){
    if(await current())await run('uninstall',id);
    if(await current())throw Error('插件仍在使用，请关闭 Antigravity 窗口后重试。');
  }
  return {install,remove,current};
}
module.exports={integration,findCli};
