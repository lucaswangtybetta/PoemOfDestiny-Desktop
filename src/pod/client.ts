import fs from 'node:fs';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Channel, type ClientRole, type HostState } from './channel.js';
import { coreGeneration, coreVersion, podEnvironment } from './environment.js';

type Handler = ConstructorParameters<typeof Channel>[1];
export interface Connection { channel: Channel; state: HostState }

export async function connectCore(role: ClientRole, handle?: Handler): Promise<Connection | null> {
  const pod = podEnvironment();
  let record: { token: string; pid: number; protocol: number };
  try { record = JSON.parse(fs.readFileSync(pod.tokenPath, 'utf8')); }
  catch { return null; }
  if (!record?.token || !record.pid) return null;
  const socket = connect(pod.pipe);
  const channel = new Channel(socket, handle);
  try {
    const state = await channel.call<HostState>('hello', { token: record.token, role, protocol: coreVersion,
      ...(role === 'antigravity' ? {hookTransport:1} : {}) }, 2000);
    if (state.pid !== record.pid || state.protocol !== coreVersion || !channel.open) throw new Error();
    if (state.url !== pod.origin + '/') {
      channel.close();
      throw new Error('资料库当前由另一个端口占用，请先关闭其他独立版窗口。');
    }
    return { channel, state };
  } catch (e) {
    channel.close();
    if (e instanceof Error && e.message.includes('另一个端口')) throw e;
    return null;
  }
}

// An idle plugin may be serving an older build even after the desktop exits.
// Leave sessions with a phone, another desktop, or a running job untouched.
export async function upgradeIdleCore(): Promise<'busy'|'updated'|'ready'> {
  const probe = await connectCore('inspect');
  if (!probe) return 'ready';
  const state = probe.state;
  probe.channel.close();
  if ((state.generation ?? 0) >= coreGeneration) return 'ready';
  if (state.desktop || state.phone || state.writing) return 'busy';
  const link = await connectCore('desktop');
  if (!link) return 'ready';
  try {
    if (link.state.pid !== state.pid) return 'ready';
    if (link.state.writing || link.state.phone) return 'busy';
    await link.channel.call('shutdown');
    // Wait for both the pipe and HTTP listener to be released.
    for (let i=0;i<120;i++) {
      try {process.kill(state.pid,0);} catch(e) {
        if ((e as NodeJS.ErrnoException).code==='ESRCH') return 'updated';
      }
      await delay(100);
    }
    throw Error('旧版服务正在退出，请稍后重新打开桌面。');
  } finally {link.channel.close();}
}

export async function ensureCore(role: ClientRole, executable = process.execPath, handle?: Handler) {
  const existing = await connectCore(role, handle);
  if (existing) return existing;
  const pod = podEnvironment();
  const server = fileURLToPath(new URL('../agy/mcp-server.js', import.meta.url));
  const child = spawn(executable, [server, '--standalone', '--no-open', '--managed'], {
    windowsHide: true, stdio: 'ignore', detached: true, shell: false,
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: { ...process.env, POD_HOME: pod.home, POD_PORT: String(pod.port) },
  });
  let failed: Error | undefined;
  child.once('error', e => { failed = e; });
  child.unref();
  // A racing starter can exit before the elected owner publishes its token.
  const timeout = Date.now() + 22000;
  do {
    await delay(130);
    if (failed) throw new Error('无法启动内置运行环境，请检查安装文件。');
    const result = await connectCore(role, handle);
    if (result) return result;
  } while (Date.now() < timeout);
  throw new Error('未能连接独立版。请确认端口 ' + pod.port + ' 空闲，并检查资料库能否写入。');
}
