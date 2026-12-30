import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { routeAppToolCalls } from './helpers/mcp-client.js';
import { quickSetupValues, seedQuickSetup } from '../src/core/quick-setup.js';
import type { Preset, ScopedVariablesBuckets } from '../src/core/types.js';

const preferences = {
  managed_values_version: 3, style_structure_version: 2,
  managed_values: { dialogue_ratio: 60, narration_person: 'first', user_additional_settings: [{text:'海边的时钟慢五分钟。'}] },
  noise_padding: {enabled: true}, input_escape: { enabled: false }, model_tail_modes: { Gemini: 'prefill' },
};
const extra = {
  configuration_library: { profiles: ['old profile'] }, connection_link: {bindings: {other: 'unrelated'}},
  summary_assistant_settings: { lastTurn: 52 }, unrelated: 'not part of the guide',
};
const scriptId = 'setup-demo';
const script = { id: scriptId, name: 'Preset UI', enabled: true, content: '// local demo', data: preferences };

it('only initializes enabled matching helpers and gives each save an independent copy', () => {
  const preset = {id: 'p', name: 'P', prompts: [], tavernHelperScripts: [script]} as unknown as Preset;
  const values = quickSetupValues({...preferences, ...extra})!;
  expect(values).toEqual(preferences);
  expect(quickSetupValues({})).toBeUndefined();
  const scopes: ScopedVariablesBuckets = { quickSetupByPreset: { p: { scriptId, values } } };
  expect(seedQuickSetup(scopes, {...preset, id:'other'}, 'other')).toBe(false);
  expect(seedQuickSetup(scopes, {...preset, tavernHelperScripts:[{...script, enabled:false}]}, 'off')).toBe(false);
  expect(seedQuickSetup(scopes, preset, 'a')).toBe(true);
  expect(seedQuickSetup(scopes, preset, 'b')).toBe(true);
  const byStory = scopes.scriptByStoryKey!;
  expect(Object.keys(byStory)).toEqual(['a', 'b']);
  expect(byStory.a[scriptId].managed_values).not.toBe(byStory.b[scriptId].managed_values);
  byStory.a[scriptId].managed_values = { dialogue_ratio: 20 };
  expect(seedQuickSetup(scopes, preset, 'a')).toBe(false);
  expect(byStory.a[scriptId].managed_values).toEqual({ dialogue_ratio: 20 });
  expect(byStory.b[scriptId]).toEqual(preferences);
});

describe('welcome setup and new games', () => {
  const temp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, 'tavern-quick-setup-'));
  const client = new Client({ name: 'offline-welcome-test', version: '1' });
  let plugin: typeof import('../src/agy/mcp-server.js');
  async function call(name: string, args: Record<string, unknown> = {}, failed = false) {
    const reply = await client.callTool({name, arguments: args});
    expect(!!reply.isError, name).toBe(failed);
    return reply.structuredContent as Record<string, any>;
  }
  beforeAll(async () => {
    vi.stubEnv('TAVERN_DATA_DIR', dir);
    plugin = await import('../src/agy/mcp-server.js');
    const [host, app] = InMemoryTransport.createLinkedPair();
    await Promise.all([plugin.server.connect(host), client.connect(app)]);
    routeAppToolCalls(client);
    await call('story_app_import_card', {
      filename:'setup.json', setActive:true, jsonText:JSON.stringify({name:'Lamp', first_mes:'Dawn.'}),
    });
    await call('story_app_import_preset', {
      filename:'setup-choices.json', setActive:true,
      jsonText: JSON.stringify({ prompts: [], extensions:{ tavern_helper:{ scripts:[script] } } }),
    });
  });
  afterAll(async () => {
    await client.close();
    await plugin?.server.close();
    vi.unstubAllEnvs();
    if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive:true, force:true });
  });

  it('rejects stale starts, carries only the selected preferences and leaves existing stories intact', async () => {
    const before = await call('story_app_bootstrap');
    const welcome = {cardId: before.config.activeCardId, slotId: before.activeChatSlot};
    const params = {...welcome, scriptId, presetId: before.config.activePresetId, values: {...preferences, ...extra}};
    await call('story_app_save_setup_defaults', {...params, scriptId:'other'}, true);
    await call('story_app_save_setup_defaults', {...params, presetId:'other'}, true);
    await call('story_app_save_setup_defaults', {...params, slotId:'moved'}, true);
    await call('story_app_set_scoped_vars', { scope:'chat', data:{oldChat:true} });
    await call('story_app_set_scoped_vars', { scope:'script', scriptId:'other', data:{oldScript:true} });
    await call('story_app_update_config', {readerIllustrationEnabled:false,readerBreaklineEnabled:true});
    expect(await call('story_app_save_setup_defaults',params)).toMatchObject({saved:true});
    const saved = await call('story_app_bootstrap');
    expect(saved.chatSlots.length).toBe(before.chatSlots.length);
    expect(saved.config.readerQuickSetupSeen).toBeFalsy();
    const first = await call('story_app_new_chat_slot', { welcome });
    expect(first.activeChatSlot).not.toBe(welcome.slotId);
    expect(first.config).toMatchObject({readerQuickSetupSeen:true,readerIllustrationEnabled:false,readerBreaklineEnabled:true});
    expect(first.scopedVariables.script).toEqual({[scriptId]:preferences});
    expect(first.scopedVariables.chat).toEqual({});
    expect(JSON.stringify(first.config)).not.toContain('海边的时钟');
    await call('story_app_new_chat_slot', { welcome }, true);
    const current = await call('story_app_bootstrap');
    expect(current.chatSlots.length).toBe(first.chatSlots.length);
    const prior = await call('story_app_switch_chat_slot', {slotId: welcome.slotId});
    expect(prior.scopedVariables.chat).toEqual({oldChat:true});
    expect(prior.scopedVariables.script).toEqual({other:{oldScript:true}});
    expect(prior.config.readerQuickSetupSeen).toBe(true);
  });
});
