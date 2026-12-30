'use strict';
const {app,BrowserWindow,dialog,Menu,shell,Tray,nativeImage,ipcMain} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {setTimeout:delay} = require('node:timers/promises');
const root = path.resolve(__dirname,'..');
const home = path.resolve(process.env.POD_HOME?.trim() || path.join(process.env.LOCALAPPDATA || app.getPath('appData'),'PoemOfDestiny'));
const runtime = app.isPackaged ? path.join(root,'runtime','node.exe') : process.env.POD_NODE || process.env.npm_node_execpath || 'node';
const icon = path.join(root,'plugin','assets','pod','pod.ico');
const name = '命定之诗';
const moduleOf = file => import(pathToFileURL(path.join(root,'dist','pod',file+'.js')).href);
process.env.POD_HOME = home;
app.setName(name);
app.setAppUserModelId('com.poem-of-destiny.desktop');
app.setPath('userData',path.join(home,'Desktop'));
app.setAppLogsPath(path.join(home,'Desktop','logs'));
const single = app.requestSingleInstanceLock();
let current, gameWindow, tray, library, client, environment;
let exiting=false, changing=false, reconnecting=false;
const recoverable = error => error instanceof Error ? error.message : String(error);

function show() {
  if (!gameWindow || gameWindow.isDestroyed()) return;
  if (gameWindow.isMinimized()) gameWindow.restore();
  gameWindow.show();
  gameWindow.focus();
}
function task(fn) {
  return (...args) => {void Promise.resolve().then(()=>fn(...args)).catch(e=>dialog.showErrorBox(name,recoverable(e)));};
}
async function confirm(message,detail,button) {
  const choice = await dialog.showMessageBox(gameWindow,{
    type:'question',title:name,message,detail,buttons:[button,'取消'],defaultId:0,cancelId:1,noLink:true,
  });
  return choice.response===0;
}

async function openDesktop() {
  const link = await client.ensureCore('desktop',runtime,pluginRequest);
  current = link;
  link.channel.onClose(()=>{
    if (!exiting && !changing && current===link) void reconnect();
  });
  return link;
}

async function reconnect(){
  if (reconnecting || changing || exiting) return;
  reconnecting=true;
  try {
    if (current?.channel.open) return;
    await openDesktop();
    // A new key is issued by the new server. Do not submit a draft during recovery.
    if (gameWindow && !gameWindow.isDestroyed()) await gameWindow.loadURL(current.state.url);
  } catch(e) {
    if(!exiting) dialog.showErrorBox('无法重新连接命定之诗',recoverable(e));
  } finally {reconnecting=false;}
}
function configureWindow(win,origin) {
  const contents = win.webContents;
  const session = contents.session;
  session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  session.setPermissionCheckHandler(()=>false);
  contents.on('will-attach-webview',event=>event.preventDefault());
  function external(raw) {
    let url;
    try { url=new URL(raw); } catch { return; }
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return;
    if (url.origin===origin) return;
    void shell.openExternal(url.href).catch(()=>{});
  }
  contents.setWindowOpenHandler(({url})=>{external(url);return {action:'deny'};});
  const guard=(event,url)=>{
    try {if(new URL(url).origin===origin) return;}catch{}
    event.preventDefault();
  };
  contents.on('will-navigate',guard);
  contents.on('will-redirect',guard);
  win.on('page-title-updated', event=>event.preventDefault());
  win.on('closed',()=>{if(gameWindow===win)gameWindow=undefined;});
  win.on('close',event=>{
    if (changing && !exiting && gameWindow===win) { event.preventDefault(); return; }
    if (exiting || gameWindow!==win || !current?.channel.open) return;
    event.preventDefault();
    void leave().catch(e=>dialog.showErrorBox(name,recoverable(e)));
  });
}
async function createWindow(bounds) {
  const area=bounds || {width:1240,height:850};
  const win=new BrowserWindow({
    ...area,minWidth:390,minHeight:420,show:false,title:name+' · POEM OF DESTINY',backgroundColor:'#0b1427',
    icon,autoHideMenuBar:true,webPreferences:{
      preload:path.join(__dirname,'preload.cjs'),
      nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,
      partition:'persist:pod-'+current.state.library.replace(/\W/g,'-'),backgroundThrottling:false,
    },
  });
  win.removeMenu();
  win.webContents.on('before-input-event',shortcut);
  configureWindow(win,new URL(current.state.url).origin);
  const prior=gameWindow;
  try {
    await win.loadURL(current.state.url);
    gameWindow=win;
    if (process.argv.includes('--start-minimized') && !prior && tray) win.minimize();
    else win.show();
    prior?.destroy();
  } catch(e) {win.destroy();gameWindow=prior;throw e;}
}
async function stopForSwitch() {
  const state=await current.channel.call('status');
  if(state.writing) throw new Error('当前仍在生成正文或图片，请等任务完成后切换资料库。');
  if(state.phone) throw new Error('有手机正在游玩，请先关闭手机页面或在局域网设置中结束访问。');
  await current.channel.call('shutdown');
  for(let i=0;i<120;i++){
    try {process.kill(state.pid,0);} catch(e){if(e.code==='ESRCH')return;}
    await delay(100);
  }
  throw new Error('原资料库仍在使用。已保留两份资料，请稍后再试。');
}
async function switchLibrary(info) {
  if (changing || info.library===current?.state.library) return;
  if (!await confirm('切换到'+info.name+'？',
    '请先保存尚未提交的修改。其他侧栏需要刷新。每个资料库单独保存进度和 API 设置，原资料库会保留。','切换资料库')) return;
  const prior=current.state.library;
  const bounds=gameWindow.getBounds();
  const pod=environment.podEnvironment();
  changing=true;
  try {
    await stopForSwitch();
    await library.selectLibrary(pod,info.library);
    await openDesktop();
    if (current.state.library!==info.library) throw new Error('资料库正由其他窗口使用。');
    await createWindow(bounds);
  } catch(e) {
    if(!current?.channel.open || current.state.library!==prior) {
      if(current?.channel.open) await stopForSwitch();
      await library.selectLibrary(pod,prior);
      await openDesktop();
      await createWindow(bounds);
    }
    throw e;
  } finally {changing=false;}
}
async function copyPrevious() {
  if(changing)return;
  const pick=await dialog.showOpenDialog(gameWindow,{title:'选择旧酒馆或其数据文件夹',properties:['openDirectory','showHiddenFiles']});
  if(pick.canceled||!pick.filePaths[0])return;
  if(!await confirm('创建独立的旧档副本？',
      '复制角色卡、开局、楼层、人设、变量、预设、正则和图片。卡片可能包含脚本，请只导入可信资料。旧服务密钥、配对信息和未完成的任务不会带入。原文件始终保留。','复制'))return;
  let result;
  changing=true;
  try {
    result=await library.importLibrary(environment.podEnvironment(),pick.filePaths[0],
      (done,count)=>gameWindow?.setProgressBar(done/count));
  } finally {
    gameWindow?.setProgressBar(-1);changing=false;
  }
  if (result) await switchLibrary(result);
}
// X, Alt+F4 and the exit controls have exactly the same semantics. Only
// the explicit tray command hides the window. A shared game can outlive it.
async function leave() {
  if(exiting || changing)return;
  exiting=true;
  const link=current;
  try {
    if(link?.channel.open) {
      const status=await link.channel.call('status',{},800).catch(()=>null);
      const external=status?.externalWriters ?? (status?.codex || status?.antigravity);
      if(status && !status.writing && !status.phone && !external)
        await link.channel.call('shutdown',{},800).catch(()=>{});
    }
  } finally {app.quit();}
}
// A paired phone and a sidebar request the same native actions. The
// desktop owns the confirmation, executable, install path and user profile.
async function pluginRequest(method,input) {
  if(method!=='desktop/plugin')throw Error('未知连接请求。');
  const authorize=require('./plugin-request.cjs').authorize;
  const options={root,home,runtime,port:environment.podEnvironment().port,
    async confirm(...args) {
      if(!await confirm(...args))return false;
      const status=await current.channel.call('status');
      if(status.writing)throw Error('正在生成正文或图片，请在完成后重试。');
      return true;
    }};
  if(input?.operation==='status') {
    try{return await authorize(input,options);}
    catch {return {note:'暂时无法检测安装状态，请确认已安装并登录对应平台。'};}
  }
  for(let n=0;n<80 && !gameWindow && !exiting;n++)await delay(150);
  if(changing || exiting || !gameWindow || gameWindow.isDestroyed())throw Error('电脑正在切换窗口，请稍后重试。');
  changing=true;
  try{
    show();
    return await authorize(input,options);
  } finally {changing=false;}
}

async function runDesktop(action,selected) {
  if(changing || exiting)throw Error('电脑正在处理其他操作，请稍后再试。');
  const pod=environment.podEnvironment();
  const contents=gameWindow.webContents;
  switch(action) {
    case 'import': return copyPrevious();
    case 'library': {
      const info=(await library.listLibraries(pod)).find(row=>row.library===selected);
      if(!info)throw Error('未找到这个资料库。');
      return switchLibrary(info);
    }
    case 'folder': return shell.openPath(pod.library);
    case 'help': return shell.openPath(path.join(root,'使用说明.txt'));
    case 'licenses': return shell.openPath(path.join(root,'licenses'));
    case 'exit': return leave();
    case 'refresh': return current?.channel.open ? gameWindow.reload() : reconnect();
    case 'fullscreen': gameWindow.setFullScreen(!gameWindow.isFullScreen());break;
    case 'minimize': return gameWindow.minimize();
    case 'tray': if(tray)gameWindow.hide();return;
    case 'larger': case 'smaller': case 'reset':
      contents.setZoomLevel(action==='reset'?0:Math.max(-3,Math.min(4,contents.getZoomLevel()+(action==='larger'?1:-1))));
      break;
    case 'info': break;
    default: throw Error('未知的桌面操作。');
  }
  return {active:pod.relative,libraries:await library.listLibraries(pod),tray:!!tray,
    fullscreen:gameWindow.isFullScreen(),zoom:Math.round(contents.getZoomFactor()*100),
    version:app.getVersion(),runtime:process.versions.node,electron:process.versions.electron};
}
ipcMain.handle('pod:desktop', (event,action,selected)=>{
  if(!gameWindow || event.sender!==gameWindow.webContents || !event.senderFrame ||
    event.senderFrame!==event.sender.mainFrame || new URL(event.senderFrame.url).origin!==new URL(current.state.url).origin)
      throw Error('仅限命定之诗桌面窗口。');
  return runDesktop(action,selected);
});

function shortcut(event,input) {
  if(input.type!=='keyDown' || input.alt || input.isAutoRepeat)return;
  const key=input.key.toLowerCase();
  const action=key==='f5'?'refresh':key==='f11'?'fullscreen':!input.control?null
    :input.shift && key==='o'?'import':key==='=' || key==='+'?'larger':key==='-'?'smaller':key==='0'?'reset':null;
  if(!action)return;
  event.preventDefault();
  task(()=>runDesktop(action))();
}

app.on('second-instance',(_event,argv)=>{ if (!argv.includes('--start-minimized')) show(); });
app.on('activate',show);
app.on('before-quit',()=>{exiting=true;});
app.on('will-quit',()=>{tray?.destroy();current?.channel.close();});
app.on('window-all-closed',()=>{if(!changing)app.quit();});
if(!single) app.quit();
else app.whenReady().then(async()=>{
  Menu.setApplicationMenu(null);
  [client,library,environment]=await Promise.all(['client','library','environment'].map(moduleOf));
  const update=app.isPackaged ? await client.upgradeIdleCore() : 'ready';
  if(update==='busy'){
    await dialog.showMessageBox({type:'info',title:name,message:'旧版酒馆仍在运行',
      detail:'为保留正在进行的游戏，暂时继续使用旧版。等生成结束、关闭手机和其他窗口后，重新打开新版 EXE 即可更新。'});
  }
  await openDesktop();
  try {
    tray=new Tray(nativeImage.createFromPath(icon));
    tray.setToolTip('命定之诗 · POEM OF DESTINY');
    tray.on('click',show);
    tray.setContextMenu(Menu.buildFromTemplate([{label:'打开命定之诗',click:show},{label:'退出桌面版',click:task(()=>leave())}]));
  } catch {tray=undefined;}
  await createWindow();
}).catch(e=>{
  dialog.showErrorBox('命定之诗启动失败',recoverable(e));
  app.quit();
});
