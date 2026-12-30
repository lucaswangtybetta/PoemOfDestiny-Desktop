import { bindCardViewport } from '../src/ui/reader/card-viewport';

async function run() {
  const host = document.getElementById('root')!;
  host.className = 'app-shell is-codex';
  host.dataset.uiTheme = 'classic';
  host.style.cssText = 'color-scheme:dark;--ff-ink:#eaedf8;--ink-accent:#edcf99;--ui-face:sans-serif';
  host.innerHTML = '<div class="chat-stream"><iframe></iframe></div>';
  const frame = host.querySelector('iframe')!;
  const doc = frame.contentDocument!;
  const next = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  const release = bindCardViewport(frame)!;
  doc.body.innerHTML = '<button class="opt-btn">无关组件</button>';
  await next();
  if (doc.documentElement.hasAttribute('data-tavern-palette')) throw Error('unrelated widget was restyled');

  // Mount after load, as the card script does. Keep the very same button on a palette change.
  doc.body.innerHTML = '<textarea id="raw-options-data" hidden></textarea><div id="opt-shell">' +
    '<div class="opt-bar"><button id="mode-toggle-btn">追加填入</button><button id="theme-toggle-btn">白天</button></div>' +
    '<div id="opt-list"><button class="opt-btn"><span class="opt-num">1</span>' +
    '<span class="opt-content"><span class="opt-text">去码头</span></span></button></div></div>';
  const button = doc.querySelector<HTMLButtonElement>('.opt-btn')!;
  const text = doc.querySelector('.opt-text')!;
  let clicks = 0;
  button.onclick = () => clicks++;
  await next();
  if (getComputedStyle(text).color !== 'rgb(234, 237, 248)' || doc.getElementById('theme-toggle-btn')!.offsetWidth)
    throw Error('card palette did not follow the floor');
  host.dataset.uiTheme = 'parchment';
  host.style.colorScheme = 'light';
  host.style.setProperty('--ff-ink', '#213632');
  host.style.setProperty('--prose-font-size', '19px');
  await next();
  doc.querySelector<HTMLButtonElement>('.opt-btn')!.click();
  if (clicks !== 1 || doc.querySelectorAll('.tavern-options-heading').length !== 1 ||
      getComputedStyle(text).color !== 'rgb(33, 54, 50)' || getComputedStyle(text).fontSize !== '19px' ||
      getComputedStyle(doc.body).colorScheme !== 'light') throw Error('lost custom button or reader style');
  release();
  host.dataset.uiTheme = 'day';
  await next();
  if (frame.hasAttribute('data-tavern-options') || doc.documentElement.hasAttribute('data-tavern-palette') ||
      doc.querySelector('.tavern-options-heading') || !doc.getElementById('theme-toggle-btn')!.offsetWidth)
    throw Error('options theme remained attached after closing');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
