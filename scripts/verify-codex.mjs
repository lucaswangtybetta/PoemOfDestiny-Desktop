// End-to-end test using a read-only import of an existing trusted card. Never mutate its save.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium } from 'playwright-core';
import {seedDemo, liveTest, runInfo, testDispatch} from './verify-codex-writer.mjs';
import {checkApiWriter} from './verify-codex-api.mjs';
import {checkBreakline} from './verify-breakline.mjs';
import {checkQuickSetup} from './verify-quick-setup.mjs';
import {resumeCurrentSave} from './verify-codex-entry.mjs';
import {checkRichCard, checkDisplayRules, pickRichFixture} from './verify-codex-render.mjs';
import {seedFields, checkFields} from './verify-codex-fields.mjs';
import {coreIds, seedCore, checkCore, installSilentMedia} from './verify-codex-cores.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = path.resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || path.join(root, '.tavern-data'));
const rich = process.argv.includes('--rich');
const fields = process.argv.includes('--fields');
const live = process.argv.includes('--live');
const api = process.argv.includes('--api');
const breakline = process.argv.includes('--breakline');
const setup = process.argv.includes('--setup');
const coreId = process.argv.find(arg => arg.startsWith('--core='))?.slice(7);
const readerTheme = process.argv.find(arg => arg.startsWith('--reader-theme='))?.slice('--reader-theme='.length);
if (readerTheme !== undefined) assert(coreId === 'tsukumo' && ['cafe','summer','ink'].includes(readerTheme),
  'Use --core=tsukumo with --reader-theme=cafe, summer or ink');
const allCores = process.argv.includes('--cores');
assert([rich,fields,live,api,breakline,setup,!!coreId,allCores].filter(Boolean).length <= 1, 'Choose one test mode. Live checks only use a synthetic story.');
if (allCores) {
  const failed = [];
  for (const id of coreIds) {
    const args = [fileURLToPath(import.meta.url), source, '--core=' + id];
    if (process.argv.includes('--screenshots')) args.push('--screenshots');
    try { execFileSync(process.execPath, args, {stdio:'inherit'}); }
    catch { failed.push(id); }
  }
  assert.deepEqual(failed, [], 'Failed cores: ' + failed.join(', '));
  console.log('PASS  All ' + coreIds.length + ' core choices');
  process.exit(0);
}
const temp = path.join(root, 'data');
fs.mkdirSync(temp, {recursive:true});
const data = fs.mkdtempSync(path.join(temp, 'codex-verify-'));
const clients = [];
let browser;
async function nextPort() {
  const s = net.createServer();
  await new Promise((resolve, reject) => s.once('error', reject).listen(0, '127.0.0.1', resolve));
  const {port} = s.address();
  await new Promise(resolve => s.close(resolve));
  return String(port);
}

async function connect(port) {
  const client = new Client({name:'codex-reader-check', version:'1.0'});
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(root, 'dist/agy/mcp-server.js'), '--codex'],
    env: {...process.env, TAVERN_DATA_DIR: data, TAVERN_READER_PORT: port,
      ...(api || breakline || setup ? {TAVERN_ART_ROOT:data} : {}),
      ...(!live ? {TAVERN_CODEX_BIN:path.join(root,'tests/fixtures/codex-writer.mjs')} : {})}, stderr: 'inherit',
  }));
  const call = async (name, args = {}, expectFailure = false) => {
    const result = await client.callTool({name, arguments: args}, undefined, {timeout:120000});
    assert.equal(!!result.isError, expectFailure, name + ' ' + (result.isError ? result.content[0].text.slice(0,160) : 'unexpected success'));
    return result;
  };
  return {call, client};
}

try {
  if (fields) seedFields(data);
  else if (live || api || breakline || setup) seedDemo(data);
  else {
    assert(fs.existsSync(path.join(source,'config.json')), 'Pass the directory of an imported, trusted story.');
    execFileSync(process.execPath, [path.join(root, 'scripts/copy-story-data.mjs'), source, data]);
  }
  if (rich) pickRichFixture(data);
  const audit = coreId ? seedCore(data, coreId, readerTheme) : null;
  const port = await nextPort();
  const reader = await connect(port);
  const {client, call} = await connect(port);
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(), [
    'story_commit_turn', 'story_get_state', 'story_open_reader', 'story_save_snapshot', 'story_search_lorebook', 'story_update_state',
  ]);
  const {url, placement} = (await reader.call('story_open_reader', {open:false})).structuredContent;
  assert.equal(url, 'http://127.0.0.1:' + port + '/');
  assert.equal(placement, 'right');
  assert.equal((await call('story_open_reader')).structuredContent.url, url);
  const home = await fetch(url);
  const csp = home.headers.get('content-security-policy');
  for (const part of ['default-src','connect-src','frame-src']) {
    assert(csp.split('; ').find(chunk => chunk.startsWith(part + ' '))?.includes('https://*.workers.dev'));
  }
  assert(csp.split('; ').some(part => part.startsWith('img-src ') && part.includes('https://wsrv.nl')));
  assert.equal((await fetch(url+'api/rpc',{method:'POST', headers:{Origin:'https://example.com'}})).status,403);
  assert.equal((await fetch(url+'api/events')).status,401);
  await home.body.cancel();
  console.log('PASS  Six stdio tools, shared loopback endpoint, CSP and request checks');
  const executablePath = [process.env.TAVERN_CHROME, process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(p => p && fs.existsSync(p));
  assert(executablePath, 'Set TAVERN_CHROME to the local Chrome or Edge executable');
  browser = await chromium.launch({executablePath, headless:true});
  const page = await browser.newPage({serviceWorkers:'block',viewport:{width:audit ? 425 : 480,height:930}});
  if (coreId || rich) await installSilentMedia(page.context());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0,180)));
  let installed = false;
  page.on('console', m => {
    const message = m.text();
    if (/自适应正则: 准备了 \d+ 条规则用于检测/.test(message)) installed = true;
    if (m.type() !== 'error') return;
    if (/TavernScriptError|violates the following Content Security Policy/.test(message)) errors.push(message.slice(0,180));
  });
  page.setDefaultTimeout(20000);
  await page.goto(url,{waitUntil:'domcontentloaded'});
  if (!setup) {
    await resumeCurrentSave(page);
    await page.locator('#send_textarea:enabled').waitFor();
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (rich) await checkRichCard(page);
  const state = async () => (await call('story_get_state')).structuredContent;
  if (setup) {
    await checkQuickSetup(page, data);
    assert.deepEqual(errors, []);
  } else if (fields) {
    const output=process.argv.includes('--screenshots') ? path.join(temp,'floor-fields') : null;
    if(output) fs.mkdirSync(output,{recursive:true});
    await checkFields(page,data,output);
    assert.deepEqual(errors,[]);
  } else if (audit) {
    const output = process.argv.includes('--screenshots') ? path.join(temp,'core-audit',readerTheme || '') : null;
    if (output) fs.mkdirSync(output,{recursive:true});
    await checkCore(page,audit,()=>installed,output);
    assert.deepEqual(errors,[]);
  } else if (breakline) {
    const output = process.argv.includes('--screenshots') ? path.join(temp,'breakline') : null;
    if (output) fs.mkdirSync(output, {recursive:true});
    await checkBreakline(page, data, state, output);
    assert.deepEqual(errors,[]);
  } else if (api) {
    const output = process.argv.includes('--screenshots') ? path.join(temp,'writer-api') : null;
    if (output) fs.mkdirSync(output, {recursive:true});
    await checkApiWriter(page, data, state, output);
    assert.deepEqual(errors,[]);
  } else if (live) {
    await liveTest(page,data,state);
    assert.deepEqual(errors,[]);
  } else {
  const before = await state();
  const text = '去看桥头的灯。';
  const submit = async (delayWrite = false, enter = false) => {
    await page.locator('#send_textarea').fill(text);
    if (delayWrite) await page.evaluate(() => {
      const original = window.fetch;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      window.fetch = async (...args) => {
        if (args[0] === '/api/rpc') await gate;
        return original(...args);
      };
      window.releaseReaderWrites = () => {
        window.fetch = original;
        release();
        delete window.releaseReaderWrites;
      };
    });
    try {
      if (enter) await page.locator('#send_textarea').press('Enter');
      else await page.locator('#send_but').click();
      if (delayWrite) {
        // Until the service acknowledges this action, only local cancellation is available.
        await page.getByRole('button', {name:'取消发送',exact:true}).waitFor();
        assert.equal(await page.getByRole('button',{name:'停止生成并恢复输入',exact:true}).count(),0);
        assert.equal((await state()).pendingInput,null);
      }
    } finally {
      if (delayWrite) await page.evaluate(() => window.releaseReaderWrites());
    }
    await page.getByRole('button',{name:'停止生成并恢复输入',exact:true}).waitFor();
    assert.equal((await state()).pendingInput, text);
  };
  const stale = (await call('story_get_state',{pullTurnContext:true,userMessage:text})).structuredContent.turnId;
  await submit();
  await runInfo(page,data,1);
  await call('story_get_state',{pullTurnContext:true},true);
  const other = await browser.newPage();
  await other.goto(url,{waitUntil:'domcontentloaded'});
  await resumeCurrentSave(other);
  await other.getByRole('button',{name:'停止生成并恢复输入',exact:true}).click();
  await page.getByRole('button',{name:'停止生成并恢复输入',exact:true}).waitFor({state:'hidden'});
  // The original tab can receive the cancellation before the other tab restores its draft.
  await other.waitForFunction(expected => document.getElementById('send_textarea')?.value === expected, text);
  await other.close();
  await call('story_commit_turn',{turnId:stale,narrative:'stale'},true);
  console.log('PASS  Cross-tab cancellation, draft recovery and stale ID rejection');
  const first = await call('story_get_state',{pullTurnContext:true,userMessage:text});
  const {turnId, contextParts, triggeredLorebookKeys, floor} = first.structuredContent;
  const pages = [first.content[0].text];
  for (let i = 2; i <= contextParts; i++) {
    const pageData = await call('story_get_state',{pullTurnContext:true,turnId,contextPart:i});
    assert.equal(pageData.structuredContent.turnId,turnId);
    pages.push(pageData.content[0].text);
  }
  assert(pages.join('').includes(text));
  if (rich) assert(triggeredLorebookKeys.length > 0);
  await call('story_search_lorebook',{query:'世界'});
  await call('story_update_state',{location:'临时测试站'});
  await call('story_save_snapshot',{title:'临时检查点'});
  const marker = '小桥上亮起一盏新灯。';
  const hasWorld = typeof before.statData?.['世界']?.['地点']==='string';
  const statePatch = hasWorld ? {op:'add',path:'/世界/地点',value:'验收桥边'} :
    {op:'add',path:'/reader_fixture',value:true};
  const narrative = '<tp>清晨 @ 石桥 | 晴</tp><gametxt>'+marker+'</gametxt>\n<summary>灯亮了。</summary>\n' +
    '<UpdateVariable><JSONPatch>'+JSON.stringify([statePatch])+'</JSONPatch></UpdateVariable>';
  const result = (await call('story_commit_turn',{turnId,narrative})).structuredContent;
  assert.equal(result.index, floor);
  assert.equal(result.mvuAppliedCount, 1);
  await page.locator('#chat').getByText(marker,{exact:false}).first().waitFor();
  await call('story_commit_turn',{turnId,narrative},true);
  const after = await state();
  assert.equal(after.turnCount,before.turnCount+1);
  assert.equal(after.pendingInput,null);
  assert.equal(hasWorld ? after.statData?.['世界']?.['地点'] : after.statData.reader_fixture,statePatch.value);
  assert.equal(after.state.location,'临时测试站');
  assert.deepEqual(errors,[]);
  console.log('PASS  Story context (' + contextParts + ' pages), world info, state, snapshot, MVU and live floor #' + floor);
  await testDispatch(page,data,submit,state);
  if (rich) await checkDisplayRules(page,data);
  assert.deepEqual(errors,[]);
  }
} finally {
  await browser?.close();
  await Promise.allSettled(clients.map(client=>client.close()));
  if (path.dirname(data) === temp && path.basename(data).startsWith('codex-verify-') && !fs.lstatSync(data).isSymbolicLink()) {
    fs.rmSync(data,{recursive:true,force:true,maxRetries:3});
  }
}
