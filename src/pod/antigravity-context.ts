import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { splitIntoInjectChunks } from '../core/prompt-assembler.js';

const hook = {type:'command',command:'node ./pod-writer-hook.mjs',timeout:20};
const hookConfig = JSON.stringify({'pod-writer':{SessionStart:[hook],PreInvocation:[hook]}});
const hookScript = new URL('../../lib/pod-writer-hook.mjs',import.meta.url);
const trigger = '请根据本轮随附的资料和最新要求直接完成本轮任务。若未收到本轮资料，只回复 POD_CONTEXT_MISSING。';

// The CLI's own workspace has a hook, never the user's project or global profile.
export function installWriterHooks(cwd: string) {
  const dir = path.join(cwd,'.agents');
  fs.mkdirSync(dir);
  fs.copyFileSync(hookScript,path.join(dir,'pod-writer-hook.mjs'),fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(dir,'hooks.json'),hookConfig,{flag:'wx'});
}

export function removeWriterHooks(cwd: string) {
  const dir = path.join(cwd,'.agents');
  if (!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory()) return;
  for (const name of ['hooks.json','pod-writer-hook.mjs']) {
    try {fs.unlinkSync(path.join(dir,name));} catch { /* already closed */ }
  }
  try {fs.rmdirSync(dir);} catch { /* leave any unrelated files alone */ }
}

export async function openWriterContext(cwd: string, prompt: string, resumed: boolean) {
  const chunks = splitIntoInjectChunks(prompt,20480);
  if (!chunks.length || chunks.join('') !== prompt) throw Error('本轮资料分段校验失败，已暂停发送。');
  const steps = chunks.map(systemMessage => ({systemMessage:{systemMessage}}));
  const payload = Buffer.from(JSON.stringify({injectSteps:steps}) + '\n');
  const checksum = createHash('sha256').update(payload).digest('hex');
  const name = 'pod-inject-' + randomUUID();
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : path.join(cwd,name);
  const clients = new Set<net.Socket>();
  let conversation = '';
  let sending = false;
  let delivered: 'SessionStart'|'PreInvocation'|undefined;
  const server = net.createServer(socket => {
    clients.add(socket);
    socket.once('close',()=>clients.delete(socket));
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(15000,()=>socket.destroy());
    socket.setEncoding('utf8');
    let buffer = '';
    let requested: typeof delivered;
    socket.on('data', data => {
      buffer += data;
      if (buffer.length > 4096) return socket.destroy();
      if (!buffer.endsWith('\n')) return;
      const line = buffer.trim();
      buffer = '';
      if (requested) {
        if (line === checksum) delivered = requested;
        return socket.end();
      }
      let request;
      try {request = JSON.parse(line);} catch {return socket.destroy();}
      const event = request?.hookEventName;
      // A fresh invocation normally runs both hooks. Only one delivers the
      // prompt. On a resumed thread the update belongs to PreInvocation.
      if (sending || !conversation || request?.conversationId !== conversation ||
          request.lastUserInput !== trigger || (event !== 'PreInvocation' && (resumed || event !== 'SessionStart'))) {
        return socket.end('{}\n');
      }
      requested = event;
      sending = true;
      socket.write(payload);
    });
  });
  await new Promise<void>((resolve,reject) => {
    server.once('error',reject);
    server.listen(pipe,()=>{server.off('error',reject);resolve();});
  });
  return {
    pipe,
    bind(id: string) { conversation = id; return trigger; },
    receipt() {
      if (!delivered) return;
      return {hook:delivered,parts:steps.length,bytes:Buffer.byteLength(prompt),trigger};
    },
    close() {
      for (const client of clients) client.destroy();
      server.close();
    },
  };
}
