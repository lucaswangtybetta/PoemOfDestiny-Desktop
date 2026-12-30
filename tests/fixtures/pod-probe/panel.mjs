import { App } from '@modelcontextprotocol/ext-apps';
const app=new App({name:'pod-probe',version:'0.1.0'},{},{autoResize:false});
const out=document.querySelector('output');
await app.connect();
if(!app.getHostCapabilities()?.message){
  out.textContent='当前窗口没有会话，无法发送';
}else if(app.getHostVersion()?.name!=='pod-background-harness'){
  // Even a manually opened probe cannot post in a real Antigravity account.
  out.textContent='检测到会话接口。此测试仅向本机模拟窗口发送。';
}else{
  const call=async args=>(await app.callServerTool({name:'next_probe',arguments:args})).content[0].text;
  let ack;
  const tick=async()=>{
    try{
      const id=await call({ack});
      out.textContent='等待本地测试';
      if(id && id!==ack){
        const result=await app.sendMessage({role:'user',content:[{type:'text',text:id}]});
        if(!result.isError){ack=id;await call({ack});}
      }
    }finally{setTimeout(tick,1000);}
  };
  await tick();
}
