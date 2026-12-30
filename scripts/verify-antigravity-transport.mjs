// Optional real-platform test. Runs only when explicitly requested. The input
// is made entirely here. It never opens a library, user profile or game slot.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv.includes('--live-neon')) {
  throw Error('This test uses your signed-in Neon quota for two synthetic requests. Pass --live-neon to confirm.');
}
const root = path.resolve(process.env.POD_TEST_PACKAGE || '.');
const {AntigravitySessions} = await import(pathToFileURL(path.join(root,'dist/pod/antigravity-sessions.js')).href);
const markers = [300,17000,62000,94000,104000,128000,153000,170000,187000,203000,218000,244000,261000,282800];
const code = () => randomBytes(4).toString('hex').toUpperCase();
const codes = markers.map(code);
const filler = '风从林间吹过，坡上草叶摇曳。记录没有变化，下一项继续检查。\n';
const request = '这是纯文本传输校验。请按顺序逐行返回每一行【收件牌】的编号、随机码及其后面的内容。不要猜测缺失项，只要结果。\n';
let prompt = request;
for (const [i,offset] of markers.entries()) {
  const pad = offset - Buffer.byteLength(prompt) - 1;
  const bytes = Buffer.byteLength(filler);
  assert(pad >= 0);
  prompt += filler.repeat(Math.floor(pad / bytes)) + ' '.repeat(pad % bytes) + '\n';
  const settings = {0:'正文语言=中文',8:'人称=第一人称',10:'对白比例=43%',12:'字数=不少于2111',13:'附加设定=雾港灯塔'};
  prompt += '【收件牌】' + offset + ' = ' + codes[i] + ' ' + (settings[i] ?? '') + '\n';
}
prompt += request;
const handle = randomUUID();
const sessions = new AntigravitySessions();
const send = (method, args = {}) => sessions.receive('writer/' + method, {handle,...args},()=>{});
const settings = {model:'gemini-4-neon',effort:''};
const timer = setTimeout(() => sessions.close(), 240000);
try {
  const start = await send('start');
  assert.equal(start.hookTransport, 1);
  const first = await send('write', {settings,prompt});
  assert.equal(first.delivery.hook, 'SessionStart');
  assert.equal(first.delivery.bytes,Buffer.byteLength(prompt));
  const seen = codes.filter(c => first.text.includes(c));
  console.log('Fresh', settings.model, first.delivery.bytes,'bytes',first.delivery.parts,'steps',seen.length+'/'+codes.length,'random markers');
  assert.equal(seen.length,codes.length);
  for (const term of ['中文','第一人称','43%','2111','雾港灯塔']) assert(first.text.includes(term),'Missing '+term);
  const nextCode = code();
  const update = '下一轮校验。新的收件编号为 ' + nextCode + '，人称更新为第二人称。只输出上一轮最后一个收件牌的随机码、竖线、本轮新编号、竖线、更新后的人称。';
  const next = await send('write',{settings,prompt:update});
  assert.equal(next.delivery.hook,'PreInvocation');
  assert.equal(next.delivery.bytes,Buffer.byteLength(update));
  assert.equal(next.text.trim().replace(/\s/g,''), codes.at(-1)+'|'+nextCode+'|第二人称');
  console.log('PASS same writer recalled the last marker and received the new person and marker.',next.delivery.bytes,'bytes');
} finally {
  clearTimeout(timer);
  sessions.close();
}
