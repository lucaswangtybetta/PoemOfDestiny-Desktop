'use strict';
// Opt-in only. No Codex profile is touched by launching the desktop app.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);
const marketplace='pod-desktop-local';
const id='poem-of-destiny';
const plugin=id+'@'+marketplace;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const original='df46ed9831ab7a2748bcd41ba28b3e9550fbc7e41e5c6a528fcbcfbf48ec5102';
const read=file=>fs.existsSync(file)?fs.readFileSync(file):null;
const write=(file,bytes)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600});
  try{fs.renameSync(temp,file);}catch(error){fs.unlinkSync(temp);throw error;}
};
const json=(file,value)=>write(file,JSON.stringify(value,null,2)+'\n');

function findCli(){
  if (process.env.LOCALAPPDATA) {
    const dir=path.join(process.env.LOCALAPPDATA,'OpenAI','Codex','bin');
    if (fs.existsSync(dir)) {
      const files=fs.readdirSync(dir,{withFileTypes:true}).filter(item=>item.isDirectory()&&/^[a-f0-9]+$/i.test(item.name))
        .map(item=>path.join(dir,item.name,'codex.exe')).filter(file=>fs.existsSync(file))
        .sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
      if (files.length) return files[0];
    }
  }
  return process.platform==='win32'?'codex.exe':'codex';
}

function integration({root,home,runtime,port,profile=os.homedir(),env=process.env,cli=findCli()}){
  const codexHome=path.resolve(env.CODEX_HOME||path.join(profile,'.codex'));
  const hub=path.join(home,'Connections','Codex');
  const pack=path.join(hub,'plugins',id);
  const source=path.join(root,'connectors','codex');
  const link=path.join(profile,'.agents','skills','pod','SKILL.md');
  const saved=path.join(hub,'pod-shortcut-backup.json');
  const shortcut=fs.readFileSync(path.join(source,'skills','pod','SKILL.md'));
  const current=read(link);
  const backup=read(saved);
  const record=backup ? JSON.parse(backup.toString('utf8')) : null;
  const owned=current && (digest(current)===digest(shortcut) ||
    (record?.shortcut===digest(current)&&record?.path===link));
  const legacy=current && digest(current)===original;
  if (record && (record.path!==link||record.home!==codexHome)) {
    throw new Error('已有其他 Codex 配置连接到此资料库，请先在原配置中卸载插件。');
  }
  async function invoke(args) {
    try{
      const {stdout}=await execFile(cli,['plugin',...args,'--json'],{
        env:{...env,CODEX_HOME:codexHome},cwd:hub,timeout:45000,windowsHide:true,
        encoding:'utf8',maxBuffer:2*1024*1024,
      });
      return JSON.parse(stdout);
    }catch(e){
      if(e.code==='ENOENT') throw new Error('未找到 Codex，请先安装或打开一次 Codex 桌面版。');
      throw new Error('Codex 未能完成插件操作。请确认 Codex 支持本地插件并可正常启动。');
    }
  }
  function prepare(){
    if(!path.isAbsolute(runtime)||!fs.existsSync(runtime)||!fs.existsSync(path.join(root,'dist','pod','codex-plugin.js')))
      throw new Error('找不到完整的独立版运行环境，请重新打开命定之诗安装包。');
    const manifest=JSON.parse(fs.readFileSync(path.join(source,'plugin.json'),'utf8'));
    write(path.join(hub,'.agents','plugins','marketplace.json'),fs.readFileSync(path.join(source,'marketplace.json')));
    write(path.join(pack,'skills','pod','SKILL.md'),shortcut);
    write(path.join(pack,'assets','pod.png'),fs.readFileSync(path.join(root,'plugin','assets','pod','pod-192.png')));
    json(path.join(pack,'.codex-plugin','plugin.json'),manifest);
    json(path.join(pack,'.mcp.json'),{mcpServers:{pod_reader:{
      command:runtime,args:[path.join(root,'dist','pod','codex-plugin.js')],
      env:{POD_HOME:home,POD_PORT:String(port),CODEX_HOME:codexHome},env_vars:['POD_WRITER_WORKER'],
    }}});
  }
  async function install(){
    if (current && !owned && !legacy) throw new Error('此电脑已有自定义的 /pod 命令。为保留你的修改，未覆盖该命令。');
    prepare();
    const listing=await invoke(['marketplace','add',hub]);
    if(listing.marketplaceName!==marketplace || path.resolve(listing.installedRoot).toLowerCase()!==path.resolve(hub).toLowerCase()){
      throw new Error('另一份工具正在使用同名插件目录，已停止安装。');
    }
    const result=await invoke(['add',plugin]);
    if(result.pluginId!==plugin || !fs.existsSync(path.join(result.installedPath,'.mcp.json')))throw new Error('Codex 未确认插件安装成功。');
    const currentLink=read(link);
    if ((currentLink&&digest(currentLink))!==(current&&digest(current))) throw new Error('安装时快捷命令有变化，已保留你的修改。');
    json(saved,{path:link,home:codexHome,shortcut:digest(shortcut),
      previous:record ? record.previous : legacy ? current.toString('base64') : null});
    write(link,shortcut);
    return result;
  }
  async function remove(){
    if(!record)throw new Error('未在此资料库找到独立版插件的安装记录。');
    const output=await invoke(['remove',plugin]);
    let restored=false;
    const live=read(link);
    if(live && digest(live)===record.shortcut){
      if(record.previous) {
        const old=Buffer.from(record.previous,'base64');
        if(digest(old)!==original) throw new Error('快捷命令备份不一致，原文件已保留。');
        write(link,old);restored=true;
      } else fs.unlinkSync(link);
      fs.unlinkSync(saved);
    }
    // Keep other marketplaces and other plugins (including legacy Tavern) intact.
    await execFile(cli,['plugin','marketplace','remove',marketplace],{
      cwd:hub,windowsHide:true,timeout:30000,env:{...env,CODEX_HOME:codexHome},
    }).catch(()=>{});
    return {output,restored,preserved:!!live && digest(live)!==record.shortcut};
  }
  async function currentPlugin(){
    if(!record || !fs.existsSync(path.join(pack,'.mcp.json')))return null;
    const listing=await invoke(['list','--marketplace',marketplace]);
    const item=listing.installed?.find(p=>p.pluginId===plugin && p.installed);
    if(!item)return null;
    if(path.resolve(item.source?.path||'')!==path.resolve(pack))
      throw new Error('检测到另一个资料库的 Codex 插件，请先检查对应资料库。');
    return item;
  }
  return {install,remove,current:currentPlugin,legacy:!!legacy,hub,link,pack};
}

module.exports={integration,findCli};
