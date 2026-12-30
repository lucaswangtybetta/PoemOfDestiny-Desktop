// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { expect, it, vi } from 'vitest';
import { compilePreset, parsePresetJson } from '../src/core/preset-parser.js';
import { reconcileReaderMacros } from '../src/core/managed-preset.js';
import { toTavernPreset } from '../src/core/tavern-helper-compat.js';
import { createPresetMacroRegistry } from '../src/ui/compat/preset-macros';
import type { MacroContext } from '../src/core/macro-engine.js';
import type { PresetMacroSnapshot, ScopedVariablesBuckets } from '../src/core/types.js';

const ctx = (): MacroContext => ({user:'Sailor',char:'Harbor',vars:{},rng:()=>0});
const make = (prompts: string[]) => parsePresetJson({
  prompts: prompts.map((content,i) => ({identifier:'item-' + i, content})),
}, {id:'book'});

it('snapshots a registered helper once per active token and captures only the mode read by this preset', () => {
  const preset = make(['<|voice|>/<|voice|> {{week}} {{getvar::mode}}', '<|skip|>']);
  preset.prompts[1].enabled = false;
  const api = createPresetMacroRegistry();
  let current = 'one';
  const resolve = vi.fn((_context:string, _whole:string, field:string) => field + '-' + current);
  const subscription = api.registerMacroLike(/<\|(voice|skip)\|>/gu, resolve);
  api.variables.set('other','unrelated');
  api.variables.set('mode','1');
  const capture = () => api.capture('book',toTavernPreset(preset), t => t === '{{week}}' ? 'sun' : t);
  expect(capture()).toEqual({presetId:'book',values:[['<|voice|>','voice-one'],['{{week}}','sun']],variables:[['mode','1']]});
  expect(resolve).toHaveBeenCalledTimes(1);
  current = 'two';
  const snapshot = capture()!;
  const result = compilePreset(preset,ctx(),{},{macros:{storyKey:'one',snapshot}});
  expect(result.staticText).toBe('voice-two/voice-two sun 1');
  expect(result.variables.mode).toBeUndefined();
  subscription.unregister();
  expect(capture()!.values).toEqual([['{{week}}','sun']]);
});

it('lets the original ready listener fill unresolved slots without adding messages or sampling twice', () => {
  const template = toTavernPreset(make(['<|voice|> <|other|> <user>']));
  const helper = createPresetMacroRegistry();
  const roll = vi.fn(() => 'rolled');
  helper.registerMacroLike(/<\|voice\|>/g, roll);
  const input = {role:'user', content:'<|other|> is literal in a story'};
  const original: unknown[] = [input];
  const payload = {chat: original};
  helper.begin();
  const finish = helper.exposeSlots(template, payload);
  payload.chat = structuredClone(payload.chat);
  const row = payload.chat[0] as {content: {text:string}[]};
  expect(row.content.map(item => item.text)).toEqual(['<|other|>','<user>']);
  row.content[0].text = 'changed';
  row.content[1].text = 'reader';
  finish!();
  expect(original).toEqual([input]);
  expect(payload.chat).toEqual([input]);
  expect(helper.capture('book', template)?.values).toEqual([
    ['<|voice|>','rolled'],['<|other|>','changed'],['<user>','reader'],
  ]);
  expect(roll).toHaveBeenCalledTimes(1);
  helper.begin();
  expect(helper.capture('book',template)?.values).toEqual([['<|voice|>','rolled']]);
});

it('carries literal settings through block variables to post-history rules without re-running them', () => {
  const preset = make(['{{#setvar body}}<|phrase|>{{/setvar}}', '', '{{getvar::body}} + <|third-party|>']);
  Object.assign(preset.prompts[1],{marker:true,identifier:'chatHistory'});
  const literal = '{{setvar::injected::1}} <%= 2+2 %> $&';
  const snapshot:PresetMacroSnapshot = {presetId:preset.id, values:[['<|phrase|>',literal]],variables:[]};
  const result = compilePreset(preset,ctx(),{},{macros:{storyKey:'one',snapshot},ejsRender:raw=>raw.replace('<%= 2+2 %>','4')});
  expect(result.postHistoryText).toContain(literal + ' + <|third-party|>');
  expect(result.variables).toEqual({body:literal});
  expect(result.presetSections).toEqual([expect.objectContaining({id:'item-2',text:literal + ' + <|third-party|>'})]);
  expect(compilePreset(preset,ctx(),{}, {macros:{storyKey:'one',snapshot},includePostHistory:false}).presetSections).toEqual([]);
  expect(preset.prompts[0].content).toContain('<|phrase|>');
  expect(compilePreset(preset,ctx(),{}, {macros:{storyKey:'one',snapshot:{...snapshot,presetId:'elsewhere'}}})
    .postHistoryText).toContain('<|phrase|>');
});

it('runs only the selected branch of a per-turn switch and restores previous session values', () => {
  const preset = make(['{{#if {{getvar::mode}}}}A{{else}}B{{/if}}']);
  const context = ctx();
  context.vars.mode='saved';
  const output=(value:string) => compilePreset(preset,context,{},{
    macros:{storyKey:'one',snapshot:{presetId:'book',values:[],variables:[['mode',value]]}},
  });
  expect(output('0').staticText).toBe('B');
  expect(output('1').staticText).toBe('A');
  expect(context.vars.mode).toBe('saved');
});

it('uses the enabled preset helper for this save without a browser and lets the live selection win', () => {
  const preset = make(['<|人称|> <|人称要求|> <|字数要求|> <|正文语言|> <|战斗回合|> <|用户附加设定|>',
    '<|对白比例|> <|对白轮次|> <|全局偏好|>', '<|unknown|>']);
  preset.tavernHelperScripts=[{id:'writer',name:'Example',enabled:true,content:'',data:{
    managed_values_version:1,managed_values:{narration_person:'third',min_hanzi:'800',max_hanzi:'1200',
      dialogue_ratio:'35',dialogue_round_trips:'4',body_language:'中文',combat_rounds:'2'},
  }}];
  const scopes: ScopedVariablesBuckets = {scriptByStoryKey:{
    a:{writer:{managed_values:{narration_person:'first',length_mode:'range',
      user_additional_settings:[{enabled:true,text:'{{user}} left\n<user> arrived'},{enabled:false,text:'not active'}],
      global_settings:[{enabled:true,text:'航线'}]}}},
    b:{writer:{managed_values:{narration_person:'second',length_mode:'maximum'}}},
  }};
  const run = (storyKey:string, snapshot?:PresetMacroSnapshot) =>
    compilePreset(preset,ctx(),{},{macros:{storyKey,scopes,snapshot}}).staticText;
  expect(run('a')).toContain('first 必须以第一人称有限视角创作正文 800—1200 中文 2 - Sailor left\n  Sailor arrived');
  expect(run('a')).toContain('35 4 - 航线');
  expect(run('a')).not.toMatch(/not active|第三人称/);
  expect(run('b')).toContain('second 必须以第二人称有限视角创作正文 不多于1200');
  expect(run('b')).not.toContain('航线');
  expect(run('c')).toContain('third 必须以第三人称有限视角创作正文 不少于800');
  expect(run('a',{presetId:'book',values:[['<|人称要求|>','最新'],['<|用户附加设定|>','']],variables:[]})).toContain('first 最新');
  expect(run('a',{presetId:'book',values:[['<|用户附加设定|>','']],variables:[]})).not.toContain('Sailor');
  expect(run('a')).toContain('<|unknown|>');
  preset.tavernHelperScripts[0].enabled=false;
  expect(run('a')).toContain('<|人称要求|>');
});

it('reconciles another window’s persisted fields for the selected save, retaining rolls and third-party slots', () => {
  const preset = make(['<|人称要求|> <|字数要求|> <|对白比例|> <|用户附加设定|> <|男性体型池|> <|other|>']);
  preset.tavernHelperScripts=[{id:'writer',name:'Example',enabled:true,content:'',data:{
    managed_values_version:1,managed_values:{narration_person:'third',min_hanzi:'800',length_mode:'minimum'},
  }}];
  const scopes:ScopedVariablesBuckets = {scriptByStoryKey:{
    a:{writer:{managed_values:{min_hanzi:2111,narration_person:'second',dialogue_ratio:'43',
      user_additional_settings:[{text:'<user> 归航'},{enabled:false,text:'muted'}]}}},
    b:{writer:{managed_values:{min_hanzi:1111,narration_person:'first'}}},
  }};
  const snapshot:PresetMacroSnapshot={presetId:preset.id,variables:[],values:[
    ['<|人称要求|>','过期'],['<|字数要求|>','不少于800'],['<|对白比例|>','35'],
    ['<|用户附加设定|>',''],['<|男性体型池|>','roll'],['<|other|>','third-party'],
  ]};
  const run=(storyKey:string) => compilePreset(preset,ctx(),{},{macros:{storyKey,scopes,
    snapshot:reconcileReaderMacros(snapshot,preset,ctx(),scopes,storyKey)}}).staticText;
  expect(run('a')).toContain('必须以第二人称有限视角创作正文 不少于2111 43 - Sailor 归航 roll third-party');
  expect(run('b')).toContain('必须以第一人称有限视角创作正文 不少于1111 35');
  expect(run('b')).not.toContain('归航');
  expect(run('c')).toContain('过期 不少于800');
  expect(reconcileReaderMacros(snapshot,{...preset,id:'elsewhere'},ctx(),scopes,'a')).toBe(snapshot);
  preset.tavernHelperScripts[0].enabled=false;
  expect(reconcileReaderMacros(snapshot,preset,ctx(),scopes,'a')).toBe(snapshot);
});
