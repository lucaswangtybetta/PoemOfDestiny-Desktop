import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AppClient } from '../src/ui/app-model';
import { callAppTool, type AppRpcClient } from '../src/ui/app-rpc';
import { createContextEventSource, ST_EVENT_TYPES } from '../src/ui/st-context';
import { useWorldbookBridge } from '../src/ui/useWorldbookBridge';

it('refreshes both worldbook formats before notifying listeners after a slow helper write', async () => {
  const dir = fs.mkdtempSync(fileURLToPath(new URL('./.bridge-data-', import.meta.url)));
  vi.stubEnv('TAVERN_DATA_DIR', dir);
  const { server } = await import('../src/agy/mcp-server.js');
  const client = new Client({ name: 'bridge', version: '1' });
  const [host, ui] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(host);
    await client.connect(ui);
    const eventSource = createContextEventSource();
    let bridge!: ReturnType<typeof useWorldbookBridge>;
    const read = async () => [
      (await bridge.loadWorldInfo('Atlas'))?.entries['1'].content,
      (await bridge.handleGetWorldbook('Atlas')).entries[0]?.content,
    ];
    let during: unknown[] = [];
    const app: AppRpcClient = {
      async callServerTool(req) {
        // 另一扩展在助手的替换请求尚未到达 MCP 时读取同一本书。
        if (req.arguments?.action === 'story_app_replace_worldbook') during = await read();
        // 模拟将可选字段中的 undefined 转成 null 的侧栏中转。
        const wire = JSON.parse(JSON.stringify(req, (_key, value) => value === undefined ? null : value));
        return await client.callTool(wire) as Awaited<ReturnType<AppRpcClient['callServerTool']>>;
      },
    };
    const result = await callAppTool(app, 'story_app_import_card', { filename: 'card.json', setActive: true,
      jsonText: JSON.stringify({ name: 'Fixture', first_mes: 'hello', character_book: {
        name: 'Atlas', entries: [{ id: 1, content: 'before', enabled: true }],
      } }) });
    const cardKey = (result.structuredContent?.config as { activeCardId: string }).activeCardId;
    function Provider() {
      bridge = useWorldbookBridge({
        appRef: { current: app as AppClient }, cardKey, slotKey: 'default', eventSource,
        setData: vi.fn(), setStatusMsg: vi.fn(), stageUploadText: vi.fn(), worldbookCacheRef: { current: new Map() },
        syncWorldbookNamesState: vi.fn(), collectAvailableWorldbookNames: () => [],
        scheduleBootstrapSync: vi.fn(), handleScriptError: vi.fn(),
      });
      return null;
    }
    renderToStaticMarkup(createElement(Provider));
    const { entries } = await bridge.handleGetWorldbook('Atlas');
    const updated = new Promise<unknown[]>(resolve => {
      eventSource.once(ST_EVENT_TYPES.WORLDINFO_UPDATED, () => resolve(read()));
    });
    bridge.handleReplaceWorldbook('Atlas', [{ ...entries[0], content: 'after' }]);
    const after = await updated;
    expect(during).toEqual(['before', 'before']);
    expect(after).toEqual(['after', 'after']);
  } finally {
    await client.close();
    await server.close();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 15000);
