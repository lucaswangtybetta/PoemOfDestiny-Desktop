import { installToolFrames } from '../src/ui/reader/tool-frames/theme';
import readerTheme from '../src/ui/reader/destiny/theme.css?inline';

const check = (test: boolean, reason: string) => { if (!test) throw Error(reason); };
const prop = (element: Element, key: string) => getComputedStyle(element).getPropertyValue(key).trim();

async function run() {
  document.head.appendChild(document.createElement('style')).textContent = readerTheme;
  const shell = document.getElementById('root')!;
  shell.className = 'app-shell is-codex';
  shell.dataset.uiTheme = 'classic';

  const library = document.body.appendChild(document.createElement('div'));
  library.className = 'char-info-library-host';
  library.innerHTML = '<section class="char-info-character-library" style="--ci-primary:#ae8836">' +
    '<header class="char-info-character-library-header"></header><div class="char-info-library-list-dialog"></div>' +
    '<div class="char-info-library-current-viewer"><header class="char-info-library-header"></header>' +
    '<main class="char-info-library-viewer"><div class="viewer-root" style="color:var(--ci-primary)">Card</div></main></div></section>';
  const header = library.querySelector('header')!;
  const card = library.querySelector('.viewer-root')!;
  const original = prop(card, 'color');

  const host = document.body.appendChild(document.createElement('div'));
  const helper = host.attachShadow({mode: 'open'});
  helper.innerHTML = '<style>.destined-root { --gold: #aa8623; }</style><div class="destined-root" data-theme="default">' +
    '<div class="panel"><label class="theme-control"><select data-action="ui-theme">' +
    '<option value="default">Default</option><option value="other">Other</option></select></label></div></div>';
  const panel = helper.querySelector('.destined-root')!;
  const picker = helper.querySelector('select')!;
  const selected: string[] = [];
  picker.addEventListener('change', () => selected.push(picker.value));
  const unrelated = document.createElement('div').attachShadow({mode: 'open'});
  const existingSheet = new CSSStyleSheet();
  helper.adoptedStyleSheets = [existingSheet];
  const frames = installToolFrames()!;
  frames.inspect(unrelated);
  frames.inspect(helper);
  frames.inspect(helper);
  check(!unrelated.adoptedStyleSheets.length, 'styled an unrelated helper');
  check(picker.options.length === 3 && picker.selectedOptions[0].text === '跟随酒馆', 'missing/duplicate follow option');
  const daily = document.createElement('main');
  daily.className = 'content content-daily';
  daily.innerHTML = '<section class="placement-section"><h3>变量处理模式</h3><div class="variable-slot">' +
    '<article class="variable-card"><button data-action="variable-mode" data-value="main">主 API</button>' +
    '<button data-action="variable-mode" data-value="extra" aria-pressed="true">额外 API</button>' +
    '<p class="mvu-reminder">变量更新方式</p><div class="world-link-status checking"></div></article></div></section>' +
    '<section class="placement-section"><button>回复摘要</button></section>';
  panel.querySelector('.panel')!.append(daily);
  const main = daily.querySelector('button')!;
  let saves = 0;
  main.onclick = () => { saves++; main.setAttribute('aria-pressed', 'true'); };
  frames.inspect(helper);
  check(!saves && !daily.firstElementChild!.getClientRects().length &&
    !!daily.lastElementChild!.getClientRects().length, 'unexpected variable selector or early preset write');
  daily.querySelector('.checking')!.className = 'world-link-status ready';
  host.setAttribute('data-quick-helper', '');
  frames.inspect(helper);
  check(!saves, 'normal helper competed with the setup guide');
  host.removeAttribute('data-quick-helper');
  frames.inspect(helper);
  frames.inspect(helper);
  check(saves === 1 && main.getAttribute('aria-pressed') === 'true', 'did not switch the old daily mode once');
  const headerColors = new Set<string>();
  for (const theme of ['classic', 'day', 'agy', 'parchment', 'pine']) {
    shell.dataset.uiTheme = theme;
    await new Promise(requestAnimationFrame);
    const accent = prop(shell, '--glow');
    check(!!accent && prop(header, '--ci-primary') === accent && prop(panel, '--gold') === accent, 'stale frame ' + theme);
    check(prop(card, 'color') === original && prop(card, '--ci-primary') === '#ae8836', 'overwrote the character sheet');
    headerColors.add(prop(header, '--ci-header'));
  }
  check(headerColors.size === 5, 'lost reader palette');
  function choose(index: number) {
    picker.selectedIndex = index;
    for (const type of ['input', 'change']) picker.dispatchEvent(new Event(type, {bubbles: true}));
    frames.inspect(helper);
  }
  choose(2);
  check(prop(panel, '--gold') === '#aa8623', 'native preset theme did not take over');
  check(!daily.firstElementChild!.getClientRects().length && saves === 1, 'theme exposed the MVU reminder');
  choose(0);
  check(selected.join() === 'other', 'synthetic choice reached the original settings writer');
  check(prop(panel, '--gold') === prop(shell, '--glow'), 'failed to resume following');
  host.remove();
  frames.prune();
  check(picker.options.length === 2 && helper.adoptedStyleSheets.length === 1 &&
    helper.adoptedStyleSheets[0] === existingSheet, 'detachment changed plugin state');
  frames.dispose();
  check(prop(header, '--ci-primary') === '#ae8836', 'library styles leaked after closing');
}

const report = (body: string) => fetch('/result', {method: 'POST', body});
run().then(() => report('ok'), e => report(String(e)));
