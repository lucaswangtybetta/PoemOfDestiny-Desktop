import {expect, it} from 'vitest';
import {renderEjsTemplateDetailed} from '../src/core/ejs-engine.js';
import type {Lorebook} from '../src/core/types.js';

it('loads active prompt helper definitions, world entries and past public state in this render only', () => {
  const content = '@@generate_before\n@@always_enabled\n<%_ {' +
    'const active = (await getWorldInfoData()).filter(e => !e.disable);' +
    'define("exampleName", () => globalThis.SillyTavern.getContext().substituteParams(active.find(e => e.comment === "label").content));' +
    '} _%>';
  const book={id:'demo',name:'Example',entries:[
    {enabled:true,constant:false,content},
    {enabled:false,comment:'label',content:'disabled'},
    {enabled:true,comment:'label',content:'{{user}} <char>'},
  ]} as Lorebook;
  const src='<%- exampleName() %>|<%- YAML.parse(YAML.stringify({key: getmessagevar("stat_data", {withMsg:{id:0}}).rank})).key %>';
  const ctx={vars:{},statData:{rank:4},userName:'Sailor',lorebooks:[book],
    messageStates:[{is_user:false,statData:{rank:3}}]};
  const first=renderEjsTemplateDetailed(src,ctx);
  expect(first.ok,first.error).toBe(true);
  expect(first.output.trim()).toMatch(/^Sailor [^|]*\|3$/);
  book.entries[0].enabled=false;
  expect(renderEjsTemplateDetailed('<%- typeof exampleName %>',ctx).output).toBe('undefined');
  expect(renderEjsTemplateDetailed('<%- typeof exampleName %>',{...ctx,lorebooks:[]}).output).toBe('undefined');
});
