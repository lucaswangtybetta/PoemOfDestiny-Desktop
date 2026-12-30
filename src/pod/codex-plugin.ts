import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { PluginLink } from './plugin-link.js';
import type { HostState } from './channel.js';
import { CodexSessions } from './codex-sessions.js';

// The MCP surface only opens the local shared app and reports availability.
// Prompts, replies, game actions and credentials never travel through the chat.
const server = new McpServer({ name: 'pod_reader', version: '1.0.0' });
const link = new PluginLink('codex',()=>new CodexSessions());

server.registerTool('story_open_reader', {
  title: '打开命定之诗',
  description: 'Open the shared POEM OF DESTINY reader in the right panel. Use open=false. Does not create or send a turn.',
  inputSchema: { open: z.literal(false).optional() },
}, async () => {
  try {
    const active = await link.join(true);
    if (!active) throw new Error('写手进程不提供侧栏，请在 Codex 主窗口中打开。');
    const {url} = await active.channel.call<HostState>('status');
    return { content: [{ type: 'text', text: url }], structuredContent: { url, placement: 'right' } };
  } catch (e) {
    return { isError: true, content: [{type: 'text', text: e instanceof Error ? e.message : '无法打开命定之诗。'}] };
  }
});
server.registerTool('story_reader_status', {
  title: '命定之诗连接状态',
  description: 'Check desktop, phone and writer connection status without launching or modifying a game.',
  inputSchema: {},
}, async () => {
  const active = await link.join(false);
  const state = active ? await active.channel.call<HostState>('status') : undefined;
  return { content: [{type:'text', text:state ? '已连接' : '独立版未启动'}],
    structuredContent:{ connected:!!state, desktop:!!state?.desktop, antigravity:!!state?.antigravity, phone:!!state?.phone, writing:!!state?.writing } };
});

let closed = false;
function stop() {
  if (closed) return;
  closed = true;
  link.close();
  void server.close();
}
process.stdin.once('end', stop);
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
await server.connect(new StdioServerTransport());
link.watch();
