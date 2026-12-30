import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { InlineRegexWidget } from '../src/ui/FloorRenderer';
import { bindOpeningTheme } from '../src/ui/reader/opening/opening-theme';
import theme from '../src/ui/reader/destiny/theme.css?inline';
import floor from '../src/ui/reader/astrolabe.css?inline';

// Some cards sample their host's color scheme only once, at script startup.
const dialogue = '<!doctype html><html><body><button style="background:hotpink">0</button><script>' +
  'document.documentElement.style.colorScheme=getComputedStyle(window.frameElement).colorScheme;' +
  'document.querySelector("button").onclick=e=>e.target.textContent=Number(e.target.textContent)+1;' +
  'document.body.dataset.ready="true"</script></body></html>';
const tick = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

async function checkPersonaShortcut(shell: HTMLElement, root: ReturnType<typeof createRoot>) {
  const html = '<body><div id="app"><div class="creator-app"><div class="layout">' +
    '<div class="header-controls"><span class="points-display"></span></div>' +
    '<form class="basic-info"><input value="23"></form></div></div></div></body>';
  const events: string[] = [];
  const open = () => events.push('open');
  flushSync(() => root.render(<main className="chat-stream"><section className="st-opening-body">
    <InlineRegexWidget html={html} messageId={0} rawNarrative="" charName="Guide" userName="Reader"
      statData={{}} onOpenPersonas={open} onSendMessage={() => events.push('send')} />
  </section></main>));
  const frame = shell.querySelector('iframe')!;
  for (let i = 0; i < 90 && frame.dataset.tavernOpening !== 'creator'; i++) await tick();
  const doc = frame.contentDocument!;
  const view = doc.defaultView!;
  const info = doc.querySelector('form')!;
  view.addEventListener('pagehide', event => { if (event.persisted) events.push('save'); });
  // The step is mounted late and recreated on return from the equipment step.
  for (let i = 0; i < 2; i++) {
    info.querySelector('.persona-notice')?.remove();
    const notice = info.appendChild(doc.createElement('div'));
    notice.className = 'persona-notice';
    notice.textContent = 'Reader';
    await tick();
    const button = notice.querySelector('button');
    if (notice.children.length !== 1 || button?.textContent !== '玩家设置' || button.type !== 'button')
      throw Error('missing or duplicated player shortcut');
    button.click();
    await tick();
    if (info.querySelector('input')?.value !== '23' || '__tavernPagehideDispatched' in view)
      throw Error('player shortcut discarded the creator');
  }
  if (events.join() !== 'save,open,save,open') throw Error('wrong draft or navigation order: ' + events);
  view.dispatchEvent(new view.Event('pagehide'));
  if (!('__tavernPagehideDispatched' in view)) throw Error('real unload no longer cleans up the creator');
}

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = theme + '\n' + floor;
  const shell = document.getElementById('root')!;
  shell.className = 'app-shell is-codex';
  shell.dataset.uiTheme = 'classic';
  const root = createRoot(shell);
  const cards = [dialogue, dialogue, dialogue.replace('<body>', '<body style="background:#132234">'),
    '<body><button>unchanged</button></body>'];
  flushSync(() => root.render(
    <main className="chat-stream"><article className="story-paper"><div className="astrolabe-floor">
      {cards.map((html, i) => <InlineRegexWidget key={i} html={html} messageId={i + 1}
        rawNarrative="" charName="Guide" userName="Reader" statData={{}} onSendMessage={() => {}} />)}
    </div></article></main>
  ));
  const frames = Array.from(shell.querySelectorAll('iframe'));
  if (frames.length !== cards.length) throw Error('missing embedded cards');
  const ready = () => frames.every((frame, i) => i === 3
    ? frame.contentDocument?.querySelector('button') : frame.contentDocument?.body?.dataset.ready);
  for (let i = 0; i < 90 && !ready(); i++) await tick();
  const docs = frames.map(frame => frame.contentDocument!);
  const controls = docs.map(doc => doc.querySelector('button')!);
  if (!ready() || docs[0].documentElement.style.colorScheme !== 'dark')
    throw Error('missing starting scheme: ' + frames.map(f => [
      f.contentDocument?.readyState, !!f.contentDocument?.body?.dataset.ready,
      getComputedStyle(f).colorScheme, f.contentDocument?.documentElement.style.colorScheme,
    ].join('/')).join(', '));
  controls[0].click();
  for (const skin of ['day', 'parchment', 'pine', 'day', 'agy', 'classic']) {
    shell.dataset.uiTheme = skin;
    await tick();
    const expected = skin === 'day' || skin === 'parchment' ? 'light' : 'dark';
    for (const i of [0, 1]) {
      const child = getComputedStyle(docs[i].documentElement);
      if (getComputedStyle(frames[i]).colorScheme !== expected || child.colorScheme !== expected)
        throw Error('stale canvas on ' + skin + ': ' + child.colorScheme);
      if (frames[i].contentDocument !== docs[i] || controls[i].style.background !== 'hotpink')
        throw Error('reloaded or recolored the card');
    }
    if (controls[0].textContent !== '1') throw Error('lost card state');
    if (docs[2].documentElement.style.colorScheme !== 'dark' || docs[3].documentElement.style.colorScheme)
      throw Error('overrode an independent card');
  }
  await checkPersonaShortcut(shell, root);
  flushSync(() => root.unmount());

  const opening = shell.appendChild(document.createElement('section'));
  opening.className = 'st-opening-body';
  const frame = opening.appendChild(document.createElement('iframe'));
  const doc = frame.contentDocument!;
  const detach = bindOpeningTheme(frame, doc);
  doc.body.innerHTML = '<div id="app"><div class="selector-scroll"><div class="page-title-section">' +
    '<h1 class="page-super-title">开场白</h1><p class="page-subtitle-english">Old title</p></div></div></div>';
  await tick();
  const subtitle = doc.querySelector('.page-subtitle-english');
  if (subtitle?.textContent !== 'POEM OF DESTINY' || subtitle.getAttribute('lang') !== 'en')
    throw Error('wrong opening title');
  detach?.();
  opening.remove();
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
void run().then(() => report('ok'), error => report(String(error)));
