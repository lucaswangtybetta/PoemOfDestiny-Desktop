'use strict';

// No file, command or CLI argument is accepted from the web reader. Always
// ask the owner of this desktop, including for a paired phone's requests.
async function authorize({platform,operation}, {confirm,...options}, adapters) {
  if(!['codex','antigravity'].includes(platform) || !['status','install','connect','remove'].includes(operation))
    throw Error('未知的插件操作。');
  const name=platform==='codex'?'Codex':'Antigravity';
  const adapter=adapters?.[platform] || (platform==='codex'?require('./codex.cjs'):require('./antigravity.cjs'));
  const ops=adapter.integration(options);
  const existing=await ops.current();
  if(operation==='status')return {installed:!!existing,enabled:!!existing?.enabled};
  if(operation==='remove'){
    if(!existing)throw Error('没有检测到已安装的 '+name+' 插件。');
    if(!await confirm('卸载 '+name+' 的命定之诗插件？','会断开这名写手。已有存档、其他平台的插件和游戏设置都会保留。','卸载'))
      return {approved:false};
    await ops.remove();
    return {approved:true};
  }
  const install=operation==='install' || !existing?.enabled;
  const action=install?(existing?'更新并启用':'安装并启用'):'连接';
  const reason=install
    ? '将为当前用户配置命定之诗的 /pod 入口，完成后自动连接。保留已有存档和其他插件。'
    : '将启动已安装的命定之诗写手连接。可以直接在酒馆中游玩。';
  if(!await confirm(action+' '+name+' 插件？',reason+
    '仅在你发送时才会提交剧情。如果你没有发起此次请求，请取消。',action))return {approved:false};
  if(install){
    await ops.install();
    const item=await adapter.integration(options).current();
    if(!item?.enabled)throw Error('请在 '+name+' 中启用命定之诗插件，再点连接。');
  }
  return {approved:true};
}

module.exports={authorize};
