// Minimal app-server peer for offline reader integration tests. Only the test runner starts it.
// The real --live test uses the installed Codex and a synthetic character instead.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';

const dir = process.env.TAVERN_DATA_DIR;
assert(path.basename(dir).startsWith('codex-verify-'));
const threadId = randomUUID();
const send = obj => process.stdout.write(JSON.stringify(obj)+'\n');
let watcher, current, round = 0;
for await (const line of createInterface({input:process.stdin})) {
  const {method,params,id} = JSON.parse(line);
  const reply = result => send({id,result});
  if (method === 'initialize') reply({userAgent:'reader-test'});
  if (method === 'config/read') reply({config:{model:'test-writer'}});
  if (method === 'model/list') {
    const entry = (model,efforts,hidden=false) => ({id:model,model,displayName:model,hidden,
      defaultReasoningEffort:efforts[0], supportedReasoningEfforts:efforts.map(reasoningEffort=>({reasoningEffort}))});
    reply(params.cursor ? {data:[entry('alternate',['medium','high'])],nextCursor:null} :
      {data:[entry('test-writer',['low','medium','xhigh']),entry('hidden',['low'],true)],nextCursor:'2'});
  }
  if (method === 'thread/start') {
    assert(params.isolatedDynamicTools && params.ephemeral && params.baseInstructions && params.developerInstructions);
    assert.deepEqual(params.environments,[]);
    assert.deepEqual(params.dynamicTools,[]);
    reply({isolatedDynamicTools:true,thread:{id:threadId,ephemeral:true},model:'test-writer'});
  }
  if (method === 'turn/interrupt') {
    assert.equal(params.turnId,current);
    clearInterval(watcher);
    reply({});
  }
  if (method !== 'turn/start') continue;
  assert.equal(params.threadId,threadId);
  const turnId = current = randomUUID();
  const prompt = params.input[0].text;
  const info = {model:params.model,effort:params.effort,threadId,turnId,round:++round,length:prompt.length,delta:prompt.includes('[本轮更新]'),
    action:prompt.includes('去看桥头的灯。'),mvu:prompt.includes('writer_fixture')||prompt.includes('验收石桥第'),
    currentLocation:prompt.includes('验收石桥第2段')};
  fs.appendFileSync(path.join(dir,'runs.jsonl'),JSON.stringify(info)+'\n');
  reply({turn:{id:turnId,status:'inProgress'}});
  const emit = (method,params) => send({method,params:{threadId,turnId,...params}});
  emit('turn/started',{turn:{id:turnId}});
  emit('item/started',{item:{type:'reasoning',id:'notes'}});
  emit('item/reasoning/summaryTextDelta',{itemId:'notes',delta:'Hidden reasoning.'});
  emit('item/started',{item:{type:'agentMessage',phase:'commentary',id:'draft'}});
  emit('item/agentMessage/delta',{delta:'Never save commentary.', itemId:'draft'});
  emit('item/completed',{item:{type:'agentMessage',id:'draft',phase:'commentary',text:'Never save commentary.'}});
  emit('item/started',{item:{type:'agentMessage',phase:'final_answer',id:'prose',text:''}});
  emit('item/agentMessage/delta',{itemId:'wrong',delta:'Wrong item.'});
  emit('item/agentMessage/delta',{itemId:'prose',turnId:'other',delta:'Wrong turn.'});
  for (const delta of ['<recorder_think', 'ing>Hidden draft.</recorder_thinking><gametxt>', '桥头', '亮起一盏灯。']) {
    emit('item/agentMessage/delta',{itemId:'prose',delta});
  }
  watcher = setInterval(() => {
    const file = path.join(dir,turnId+'.reply');
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file,'utf8');
    if (!text) return;
    clearInterval(watcher);
    if (text === 'FAIL') {
      emit('turn/completed',{turn:{id:turnId,status:'failed',error:{message:'network failure'}}});
      return;
    }
    emit('item/completed',{item:{type:'agentMessage',phase:'final_answer',text}});
    emit('thread/tokenUsage/updated',{tokenUsage:{last:{totalTokens:10240*round},modelContextWindow:258400}});
    emit('turn/completed',{turn:{id:turnId,status:'completed'}});
  },50);
}
clearInterval(watcher);
