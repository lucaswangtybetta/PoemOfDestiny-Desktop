import lodash from 'lodash';
import { buildHelperScriptsStageHtml } from '../src/ui/compat/helper-scripts';
import { buildSandboxedSrcDoc } from '../src/ui/sandbox-shim';
import {prepareMessageSegment} from '../src/ui/reader/message-controls';

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const tick = () => new Promise(resolve => setTimeout(resolve, 25));

async function frame(body: string, helperRuntime: boolean, currentMessageId?: number) {
  const element = document.createElement('iframe');
  element.width = element.height = '0';
  const loaded = new Promise<void>(resolve => element.addEventListener('load', () => resolve(), {once: true}));
  element.srcdoc = buildSandboxedSrcDoc(body, {
    helperRuntime, currentMessageId, widgetId: 'stage', cardId: 'book', charName: 'Role', userName: 'Reader', statData: {},
    activePresetName: 'demo', presetNames: ['demo'],
  });
  document.body.appendChild(element);
  await loaded;
  return element.contentWindow as Window & Record<string, any>;
}

async function checkOpeningPlayer() {
  // The opening loads its player as a module through jQuery after the frame is ready.
  const widget = `<script type="module">
    const player = Vue.defineComponent({__name:'VinylPlayer',setup(){
      const folded = Vue.ref(true), playing = Vue.ref(false);
      let audio;
      function load(){ window.loads++; audio = {play(){ window.plays++ }} }
      function outside(){ folded.value = true }
      function expand(){ if (!window.dragged) folded.value = false }
      function toggle(){ if (!audio) load(); if (!playing.value) audio.play(); playing.value = !playing.value }
      (0,Vue.onMounted)(()=>{document.addEventListener('pointerdown',outside,!0),load(),audio?.play(),playing.value=!0});
      return () => Vue.h('div',{class:['vinyl-float',{collapsed:folded.value}]},[
        folded.value ? Vue.h('button',{class:'vinyl-toggle',title:'展开留声机',onClick:expand}) :
          Vue.h('button',{class:'ctrl-btn play-btn',title:playing.value?'暂停':'播放',onClick:toggle})
      ]);
    }});
    window.loads = window.plays = 0;
    Vue.createApp(player).mount('#player');
  </script>`;
  for (const floor of [0, 1]) {
    const win = await frame('<div id="player"></div><div id="loader"></div><script>void Vue</script>', false, floor);
    win.jQuery('#loader').html(widget);
    const button = () => win.document.querySelector<HTMLButtonElement>('#player button');
    for (let n = 0; n < 100 && !button(); n++) await tick();
    assert(button(), 'player did not mount');
    if (floor === 1) {
      assert(win.plays === 1, 'changed playback outside the opening');
      continue;
    }
    win.document.body.click();
    win.dragged = true;
    button()!.click();
    await tick();
    assert(!win.loads && !win.plays, 'opening or dragging loaded music');
    win.dragged = false;
    button()!.click();
    await tick();
    assert(win.loads === 1 && win.plays === 1 && button()?.title === '暂停', 'disc did not start playback');
    win.document.dispatchEvent(new Event('pointerdown'));
    await tick();
    button()!.click();
    await tick();
    assert(win.plays === 1 && button()?.title === '暂停', 'reopening interrupted playback');
    button()!.click();
    await tick();
    assert(button()?.title === '播放', 'pause failed');
  }
}

function checkInlineActions() {
  const action = '<div class="qx"><span class="qx-open">Book</span></div>';
  const prepare = (html: string) => prepareMessageSegment({kind: 'widget', html})[0];
  const result = prepare(action + '<style>.qx .qx-open{color:blue}span{font-size:18px}</style>');
  if (result.kind !== 'html') throw Error('delegated core control stayed in a frame');
  const host = document.createElement('div');
  host.style.fontSize = '14px';
  host.innerHTML = '<span>Test</span>' + result.html;
  document.body.appendChild(host);
  const button = host.querySelector<HTMLElement>('.custom-qx .custom-qx-open')!;
  assert(getComputedStyle(button).fontSize === '18px' && getComputedStyle(button).color === 'rgb(0, 0, 255)', 'scoped controls');
  assert(getComputedStyle(host.firstElementChild!).fontSize === '14px', 'widget style leaked');
  let clicked = false;
  host.addEventListener('click', () => { clicked = true; });
  button.click();
  assert(clicked, 'action did not bubble');
  host.remove();
  for (const html of [
    action + '<script>void 0</script>', action + '<style>}body{display:none}</style>',
    action + '<style>.qx{position:fixed}</style>', action + '<div class="other"></div>',
    '<div class="qx" onclick="void 0">Test</div>', '<div class="qx"><iframe></iframe></div>',
  ]) assert(prepare(html).kind === 'widget', 'unexpected host control: ' + html);
}

async function check() {
  checkInlineActions();
  Object.assign(window, {__TAVERN_LODASH__: lodash});
  await checkOpeningPlayer();
  const globals = await frame(
    '<body><div id="probe"></div><script>if (false) fetch("unused");' +
    'window.checks = [true &amp;&amp; true, "&amp;lt;", window.top.TavernHelper === window.TavernHelper];</script></body>', false);
  assert(globals.Vue.version.startsWith('3.') && globals.VueRouter.createRouter, 'framework preload for fetch loader');
  assert(globals._.chunk([1,2],1).length === 2 && typeof globals._ === 'function', 'lodash');
  assert(globals.jQuery.fn.jquery === '3.7.1' && String(globals.checks) === 'true,&lt;,true', 'static script or entity rewrite');
  globals.jQuery('#probe').html('<script type="module">await Promise.resolve();' +
    'window.loadedModule = globalThis.top.TavernHelper === TavernHelper && self.top.TavernHelper === TavernHelper;</script>');
  for (let n = 0; n < 100 && !globals.loadedModule; n++) await tick();
  assert(globals.loadedModule, 'jQuery discarded module type or missed top rewrite');
  const helpers = ['slow', 'fast'].map((id, i) => {
    const body = [
      'await new Promise(r => setTimeout(r,' + (i ? 10 : 125) + '));',
      'const scope = {type:"script"};',
      'replaceVariables({id:window.getScriptId()},scope);',
      'insertOrAssignVariables({second:TavernHelper.getScriptId()},scope);',
      'await updateVariablesWith(async x => {await Promise.resolve();x.third = getScriptId()},scope);',
      'insertOrAssignVariables(getScriptId(), true, {type:"global"});',
      'replaceScriptButtons([{name:getScriptId(),visible:true}]);',
      'if (getScriptId() === "slow") {const pop=document.createElement("div"); pop.id="test-modal"; pop.style.position="fixed"; document.body.appendChild(pop)}',
      'if (window.top.TavernHelper.getCurrentCharacterId() !== "book") throw Error("wrong host");',
    ].join('\n');
    return { id, name:id, content:'const tmp=URL.createObjectURL(new Blob([' + JSON.stringify(body) +
      '])); try{await import(tmp); window[getScriptId()+"Done"]=true}finally{URL.revokeObjectURL(tmp)}' };
  });
  const helper = await frame(buildHelperScriptsStageHtml(helpers), true);
  for (let n = 0; n < 120 && !(helper.slowDone && helper.fastDone); n++) await tick();
  assert(helper.slowDone && helper.fastDone, 'concurrent module load');
  for (const {id} of helpers) {
    const values = helper.getVariables({type:'script', script_id:id});
    assert([values.id,values.second,values.third].every(x => x === id), 'wrong variable bucket');
    assert(helper.getVariables({type:'global'})[id], 'global variable missing');
    assert(helper.getButtonEvent(id) === 'script_button::' + id + '::' + id, 'button binding lost');
  }
  assert(helper.document.querySelectorAll('script[type="module"]').length === 0, 'completed module nodes left behind');
  assert(document.querySelector('#test-modal')?.parentNode === document.body, 'popup stayed in the hidden frame');
  assert(helper.SillyTavern.getPresetManager('openai').getSelectedPresetName() === 'demo', 'selected preset mismatch');
  assert(helper.isVersionLessThan('4.9.10', '4.12.2') && !helper.isVersionLessThan('4.12.2','4.12.2'), 'version comparison');
}

const report = (body: string) => fetch('/result', {method:'POST', body});
check().then(() => report('ok'), err => report(String(err)));
