import fs from 'node:fs';
import os from 'node:os';
import {connect} from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { podEnvironment, configureStandalone, coreVersion } from '../src/pod/environment.js';
import { Channel } from '../src/pod/channel.js';
import { PodHost } from '../src/pod/host.js';
import { seedFirstLibrary } from '../src/pod/starter.js';
import { connectCore } from '../src/pod/client.js';
import { TavernStorage } from '../src/core/storage.js';
import { foldUnknownCustomTags } from '../src/core/regex-engine.js';
import { phonePayload, isPhoneAction } from '../src/agy/reader-lan.js';
import { readerWriterSettings } from '../src/agy/reader-writer-settings.js';

let home: string;
let host: PodHost | undefined;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'pod-core-'));
  vi.stubEnv('POD_HOME', home);
  vi.stubEnv('POD_PORT', '28504');
});
afterEach(async () => {
  await host?.close();
  host = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(home, { force:true, recursive:true });
});

describe('isolated shared reader', () => {
  it('never inherits the running installation or a path outside the library', () => {
    for (const key of ['TAVERN_DATA_DIR', 'TAVERN_APP_HTML','PLUGIN_DATA','TAVERN_READER_PORT','TAVERN_EXPORT_DIR','TAVERN_ART_ROOT']) {
      vi.stubEnv(key, 'legacy');
    }
    const pod = configureStandalone();
    expect(process.env.TAVERN_DATA_DIR).toBe(path.join(home,'Library'));
    expect(process.env.TAVERN_READER_PORT).toBe('28504');
    expect(process.env.TAVERN_APP_HTML).toBeUndefined();
    expect(process.env.PLUGIN_DATA).toBeUndefined();
    expect(pod.origin).toBe('http://127.0.0.1:28504');
    for (const port of [0,18765,18766,18767,65535,1234.5]) {
      expect(() => podEnvironment({POD_HOME:home,POD_PORT:String(port)})).toThrow();
    }
    fs.writeFileSync(pod.selection,JSON.stringify({library:'Libraries/../live'}));
    expect(() => podEnvironment()).toThrow();
  });

  it('defaults to a local starter and API, and never reinstalls a deleted card', () => {
    const storage = new TavernStorage(podEnvironment().library);
    seedFirstLibrary(storage);
    expect(storage.getConfig().activeCardId).toBe('pod-starlight-port');
    expect(storage.getConfig().enabled).toBe(true);
    expect(readerWriterSettings(storage.rootDir,'primary',true).provider).toBe('openai');
    expect(readerWriterSettings(storage.rootDir).provider).toBe('codex');
    storage.saveConfig({userName:'保留修改'});
    const cards = path.join(storage.rootDir,'cards');
    fs.renameSync(cards, path.join(storage.rootDir,'removed-cards'));
    seedFirstLibrary(storage);
    expect(storage.getConfig().userName).toBe('保留修改');
    expect(fs.existsSync(cards)).toBe(false);
  });

  it('binds calls to the correct connection and stops instead of sending a late request elsewhere', async () => {
    const pod = podEnvironment();
    const active = host = new PodHost(pod, false);
    await active.reserve();
    const stop = vi.fn(async () => {});
    active.ready({writing:()=>true,phone:()=>false,connected:()=>{},stop});
    const token = fs.readFileSync(pod.tokenPath,'utf8');
    fs.writeFileSync(pod.tokenPath,JSON.stringify({...JSON.parse(token),token:'not-valid'}));
    expect(await connectCore('desktop')).toBeNull();
    fs.writeFileSync(pod.tokenPath,token);
    const inspect = (await connectCore('inspect'))!;
    await expect(inspect.channel.call('shutdown')).rejects.toThrow();
    const gui = (await connectCore('desktop'))!;
    await expect(gui.channel.call('shutdown')).rejects.toThrow(/等待/);
    const plugin = (await connectCore('codex',(method,_,send) => {
      if(method==='writer/start') return {id:'test-one',model:'dummy'};
      if(method==='writer/write') {send({text:'测试'}); return new Promise(()=>{});}
    }))!;
    const spare = vi.fn();
    const other = (await connectCore('codex',spare))!;
    const thread = active.connector.createThread();
    await thread.start();
    const progress=vi.fn();
    const request=thread.write('fixture',progress,{model:'dummy',effort:'low'});
    await vi.waitFor(()=>expect(progress).toHaveBeenCalledWith({text:'测试'}));
    plugin.channel.close();
    await expect(request).rejects.toThrow(/中断/);
    expect(thread.alive).toBe(false);
    expect(spare).not.toHaveBeenCalled();
    expect(active.connector.online).toBe(true);
    other.channel.close();gui.channel.close();inspect.channel.close();
    await active.close();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(pod.tokenPath)).toBe(false);
  });

  it('ignores an old panel when a new and an old Antigravity process stay open together', async () => {
    const pod = podEnvironment();
    const active = host = new PodHost(pod, false);
    await active.reserve();
    active.ready({writing:()=>false,phone:()=>false,connected:()=>{},stop:async()=>{}});
    const {token} = JSON.parse(fs.readFileSync(pod.tokenPath,'utf8'));
    const legacy = vi.fn();
    const old = new Channel(connect(pod.pipe),legacy);
    try {
      const state=await old.call('hello',{protocol:coreVersion,token,role:'antigravity'});
      expect(state).toMatchObject({antigravity:false});
      expect(active.antigravity.online).toBe(false);
      const updated=(await connectCore('antigravity',method => method==='writer/start'
        ? {id:'ready',model:'example',hookTransport:1} : true))!;
      try {
        const thread=active.antigravity.createThread();
        await thread.start();
        expect(thread.id).toBe('ready');
        thread.close();
        expect(legacy).not.toHaveBeenCalled();
      } finally {updated.channel.close();}
      await vi.waitFor(()=>expect(active.antigravity.online).toBe(false));
    } finally {old.close();}
  });

  it('rejects a legacy Antigravity plugin before the prompt leaves the core', async () => {
    const active = host = new PodHost(podEnvironment(), false);
    await active.reserve();
    active.ready({writing:()=>false,phone:()=>false,connected:()=>{},stop:async()=>{}});
    const calls:string[] = [];
    const old = (await connectCore('antigravity',method => {
      calls.push(method);
      if (method === 'writer/start') return {id:'old',model:'dummy'};
      return true;
    }))!;
    try {
      const thread = active.antigravity.createThread();
      await expect(thread.start()).rejects.toThrow(/分段发送/);
      expect(thread.alive).toBe(false);
      await vi.waitFor(()=>expect(calls).toEqual(['writer/start','writer/close']));
    } finally { old.channel.close(); }
  });

  it('gives phones only revisions and saved-route availability', () => {
    const data = phonePayload({config:{},readerWriterSettings:{provider:'codex',codexOnline:true,
      revision:'r',api:{baseUrl:'private',model:'private',contextTokens:40000},apiKey:'private'}});
    expect(JSON.stringify(data)).not.toContain('private');
    expect(data).toMatchObject({readerWriterSettings:{provider:'codex',apiReady:true,codexOnline:true,
      revision:'r',apiContextTokens:40000,hasApiKey:false}});
    expect(isPhoneAction('story_app_select_saved_writer')).toBe(true);
    expect(isPhoneAction('story_app_set_reader_provider')).toBe(false);
    expect(isPhoneAction('story_app_probe_reader_api')).toBe(false);
    expect(isPhoneAction('story_app_get_writer_trace')).toBe(false);
  });

  it('keeps public recorder prose readable without an installed card formatter', () => {
    const src='<recorder_output><recorder_body><gametxt>桥头的灯亮了。</gametxt></recorder_body></recorder_output>';
    for(const mode of ['hide','fold'] as const) expect(foldUnknownCustomTags(src,mode).trim()).toBe('桥头的灯亮了。');
  });
});
