// Exercise the actual Codex app-server protocol against a local-only
// Responses fixture. No Codex credentials or external provider are used.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { zstdDecompressSync } from 'node:zlib';

export async function responses() {
  const calls=[];
  const server=http.createServer(async(req,res)=>{
    if(req.method!=='POST' || !req.url.startsWith('/v1/responses'))return res.writeHead(404).end();
    const chunks=[];
    for await (const item of req) chunks.push(item);
    const data=Buffer.concat(chunks);
    const body=JSON.parse((req.headers['content-encoding']==='zstd'?zstdDecompressSync(data):data).toString('utf8'));
    calls.push({model:body.model,effort:body.reasoning?.effort,input:JSON.stringify(body.input),tools:body.tools?.length||0});
    const n=calls.length;
    const reply='<gametxt>潮汐钟回荡了'+n+'次。</gametxt><summary>敲钟第'+n+'次。</summary>';
    const id='resp_'+randomUUID();
    const item={type:'message',role:'assistant',id:'msg_'+randomUUID(),phase:'final_answer',
      status:'completed',content:[{type:'output_text',text:reply,annotations:[]}]};
    const response={id,object:'response',created_at:Math.floor(Date.now()/1000),model:body.model};
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
    let i=0;
    const event=(type,value)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:i++,...value})+'\n\n');
    event('response.created',{response:{...response,status:'in_progress',output:[]}});
    event('response.output_item.added',{output_index:0,item:{...item,status:'in_progress',content:[]}});
    event('response.output_text.delta',{output_index:0,content_index:0,item_id:item.id,delta:reply});
    event('response.output_item.done',{output_index:0,item});
    event('response.completed',{response:{...response,status:'completed',output:[item],
      usage:{input_tokens:500,output_tokens:30,total_tokens:530,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:0}}}});
    res.end();
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  const address='http://127.0.0.1:'+server.address().port+'/v1';
  const config=['model_provider = "pod_test"','model = "gpt-5.4"','check_for_update_on_startup = false',
    '[model_providers.pod_test]','name = "POD Test"','base_url = '+JSON.stringify(address),'wire_api = "responses"',
    'requires_openai_auth = false','request_max_retries = 0','stream_max_retries = 0','',''].join('\n');
  return {calls,config,address,close:()=>{server.closeAllConnections();server.close();}};
}

async function test(){
  const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
  const temp=fs.mkdtempSync(path.join(dir,'data','pod-worker-'));
  const root=path.resolve(process.env.POD_TEST_PACKAGE||dir);
  const {CodexWriterThread}=await import(pathToFileURL(path.join(root,'dist','agy','codex-writer-client.js')).href);
  const fixture=await responses();
  process.chdir(temp);
  for (const key of Object.keys(process.env)) if(/^(OPENAI_|CODEX_|TAVERN_|POD_|ANTHROPIC_|AZURE_OPENAI_)/i.test(key))delete process.env[key];
  const cfg=path.join(temp,'profile');
  fs.mkdirSync(cfg);
  fs.mkdirSync('.git');
  Object.assign(process.env,{CODEX_HOME:cfg,HOME:temp,USERPROFILE:temp,OPENAI_BASE_URL:fixture.address,NO_PROXY:'127.0.0.1,localhost'});
  fs.writeFileSync(path.join(cfg,'config.toml'),fixture.config);
  const a=new CodexWriterThread(), b=new CodexWriterThread();
  try{
    await a.start();
    assert(a.id && a.alive);
    console.log('PASS native Codex ephemeral writer with isolated tools');
    for(const [i,thread] of [a,a,b].entries()){
      if(thread===b){await b.start();assert.notEqual(a.id,b.id);}
      const output=await Promise.race([
        thread.write('第'+(i+1)+'次敲响潮汐钟。',()=>{},{model:'gpt-5.4',effort:'low'}),
        sleep(24000,null,{ref:false}).then(()=>{throw Error('Local response timed out')}),
      ]);
      assert(output.text.includes('潮汐钟回荡了'+(i+1)+'次。'));
      assert.equal(fixture.calls.length,i+1);
      const call=fixture.calls[i];
      assert.equal(call.model,'gpt-5.4');
      assert.equal(call.effort,'low');
      assert.equal(call.tools,0);
      assert(call.input.includes('第'+(i+1)+'次敲响潮汐钟。'));
      if(i>0)assert.equal(call.input.includes('潮汐钟回荡了1次。'),i===1);
    }
    console.log('PASS three real app-server turns via local fixture, selected model and effort, retained then fresh history, no tools');
  }finally{
    a.close();b.close();fixture.close();
  }
}
if(path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await test();
