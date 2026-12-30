import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { importLibrary, listLibraries, selectLibrary } from '../src/pod/library.js';
import { podEnvironment } from '../src/pod/environment.js';
import { TavernStorage } from '../src/core/storage.js';
import { seedFirstLibrary } from '../src/pod/starter.js';
import { StoryLogStore, getActiveStoryKey } from '../src/core/story-log.js';

let tmp:string, source:string, env:NodeJS.ProcessEnv;
const read=(file:string)=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(folder:string,name:string,data:unknown)=>{
  const file=path.join(folder,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(data));
};

beforeEach(()=>{
  tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pod-library-'));
  env={POD_HOME:path.join(tmp,'独立版 本体')};
  source=path.join(tmp,'旧 酒馆','.tavern-data');
  const storage=new TavernStorage(source);
  seedFirstLibrary(storage);
  const config=storage.getConfig();
  const key=getActiveStoryKey(config);
  new StoryLogStore(source).appendTurn(key,{userMessage:'看灯',narrative:'灯亮了。'});
  write(source,'config.json',{...config,userName:'旧版旅人',imBridge:{token:'secret'},companionWeb:{privateKey:'secret'},
    memoryPlugin:{enabled:true,recentFullFloors:8,summaryLengthHint:120},allowExternalApiProxy:true,allowHostDomHelperMount:true});
  write(source,'sessions/default.json',{conversationId:'default',turnCount:1,statData:{金币:3},readerWriterId:'pending',
    activeRpRelayToken:'secret',stagedSidePaneInput:'unsent',writerLease:{secret:true}});
  write(source,'user-media/avatars/x.png','avatar');
  write(source,'floor-images/abc/def/index.json',{version:1});
  for(const name of ['reader-writer.local.json','reader-breakline.local.json','im-secrets.json',
    'analyzer-secrets.json','floor-images/settings.json','companion-secret.json','managed-extensions/other/code.js',
    'runtime/host.json','extension-settings.json','update.json','private.json','sessions/work.json']){
    write(source,name,{key:'secret'});
  }
});

afterEach(()=>{
  if (path.dirname(tmp)===os.tmpdir() && path.basename(tmp).startsWith('pod-library-')) fs.rmSync(tmp,{recursive:true,force:true});
});

describe('standalone library import',()=>{
  it('creates a separate selectable copy, retaining the story, images, hero and variables only',async()=>{
    const pod=podEnvironment(env);
    const original=fs.readFileSync(path.join(source,'sessions/default.json'));
    const first=new TavernStorage(pod.library);
    seedFirstLibrary(first);
    const result=await importLibrary(pod,path.dirname(source));
    expect(podEnvironment(env).relative).toBe('Library');
    const dir=path.join(pod.home,result.library);
    const data=new TavernStorage(dir);
    const config=data.getConfig();
    expect(config.userName).toBe('旧版旅人');
    expect(config.memoryPlugin?.recentFullFloors).toBe(8);
    expect(config.allowExternalApiProxy).toBe(false);
    expect(config.allowHostDomHelperMount).toBe(false);
    expect(data.getSession('default').statData).toEqual({金币:3});
    expect(data.getSession('default').readerWriterId).toBeUndefined();
    expect(new StoryLogStore(dir).readTurns(getActiveStoryKey(config))[0].narrative).toBe('灯亮了。');
    expect(read(path.join(dir,'floor-images/abc/def/index.json')).version).toBe(1);
    expect(read(path.join(dir,'user-media/avatars/x.png'))).toBe('avatar');
    for(const item of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) if(item.isFile()){
      expect(fs.readFileSync(path.join(item.parentPath,item.name),'utf8')).not.toMatch(/secret|unsent|pending/);
    }
    expect((await listLibraries(pod)).length).toBe(2);
    await selectLibrary(pod,result.library);
    expect(podEnvironment(env).library).toBe(dir);
    data.saveConfig({userName:'独立旅人'});
    expect(read(path.join(source,'config.json')).userName).toBe('旧版旅人');
    await selectLibrary(pod,'Library');
    expect(podEnvironment(env).library).toBe(pod.library);
    expect(first.getConfig().userName).toBe('旅人');
    expect(original.equals(fs.readFileSync(path.join(source,'sessions/default.json')))).toBe(true);
    await expect(selectLibrary(pod,'../旧 酒馆')).rejects.toThrow();
  });
  it('discards an incomplete copy on a source change or bad session JSON',async()=>{
    const pod=podEnvironment(env);
    await expect(importLibrary(pod,source,done=>{
      if(done===1) write(source,'presets/new.json',{id:'concurrent'});
    })).rejects.toThrow(/变化/);
    fs.writeFileSync(path.join(source,'sessions/default.json'),'{');
    await expect(importLibrary(pod,source)).rejects.toThrow(/无法读取/);
    expect((await listLibraries(pod)).length).toBe(1);
    expect(fs.readdirSync(path.join(pod.home,'Libraries'))).toEqual([]);
    expect(fs.existsSync(pod.selection)).toBe(false);
  });
  it('refuses overlapping roots and linked collections',async()=>{
    const pod=podEnvironment(env);
    await expect(importLibrary(podEnvironment({POD_HOME:path.join(source,'pod')}),source)).rejects.toThrow(/以外/);
    fs.symlinkSync(tmp,path.join(source,'lorebooks'),process.platform==='win32'?'junction':'dir');
    await expect(importLibrary(pod,source)).rejects.toThrow(/链接/);
    expect(fs.existsSync(pod.selection)).toBe(false);
  });
});
