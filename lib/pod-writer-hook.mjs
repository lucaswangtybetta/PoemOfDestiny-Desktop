// Workspace-only Antigravity hook. This file and hooks.json contain no story
// data. The writer supplies each turn through a one-use local pipe.
import fs from 'node:fs';
import net from 'node:net';
import { createHash } from 'node:crypto';

let emitted = false;
async function run() {
  const pipe = process.env.POD_INJECT_PIPE;
  if (!pipe || process.env.POD_WRITER_WORKER !== '1') return false;
  const {conversationId, hookEventName, lastUserInput} = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!['SessionStart','PreInvocation'].includes(hookEventName)) return false;
  const socket = net.createConnection(pipe);
  socket.setTimeout(12000, () => socket.destroy(Error('timeout')));
  try {
    socket.write(JSON.stringify({conversationId, hookEventName, lastUserInput}) + '\n');
    const parts = [];
    for await (const chunk of socket.iterator({destroyOnReturn:false})) {
      parts.push(chunk);
      if (chunk.at(-1) === 10) break;
    }
    const payload = Buffer.concat(parts);
    if (payload.at(-1) !== 10 || payload.length < 4) return false;
    await new Promise((resolve, reject) => process.stdout.write(payload, e => e ? reject(e) : resolve()));
    emitted = true;
    await new Promise((resolve, reject) => socket.write(createHash('sha256').update(payload).digest('hex') + '\n',
      e => e ? reject(e) : resolve()));
    return true;
  } finally {
    socket.end();
  }
}

await run().catch(() => {});
if (!emitted) process.stdout.write('{}');
