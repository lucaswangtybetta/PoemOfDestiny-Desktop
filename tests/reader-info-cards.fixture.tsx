import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { FloorRenderer } from '../src/ui/FloorRenderer';
import styles from '../src/ui/styles.css?inline';

function check(ok: unknown, message: string) {
  if (!ok) throw Error(message);
}

async function run() {
  const root = createRoot(document.querySelector('#root')!);
  const view = (amount: number, enableRegex = true) => {
    const card = '<item_info><style>.ledger{color:#facd70;background:linear-gradient(#112233,#223344)}</style>' +
      '<div class="ledger"><strong>资产</strong><br><span>' + amount + '</span></div></item_info>';
    const extra = '<task_info><style>.ledger{color:#5588cc}</style><section class="ledger">任务</section></task_info>' +
      '<scene_info><style>:host{display:none}</style><style>@import "/unused";</style>' +
      '<div style="background:url(/unused)">场景<img src="/unused"><input autofocus>' +
      '<span is="test-inline">无效标签</span><a href="/unused">链接</a></div></scene_info>';
    flushSync(() => root.render(<>
      <style>{styles + '\n.ledger{color:#123456}'}</style>
      <div className="ledger" id="outside">独立区域</div>
      <div style={{width: 280}}>
        <FloorRenderer narrative={'上文' + card + extra + '下文'} enableRegex={enableRegex}
          regexScripts={[]} messageId={2} depth={10} charName="测试" userName="读者" statData={{}}
          allowSandboxIframe={false} onSendMessage={() => { throw Error('unexpected send'); }} />
      </div>
    </>));
  };
  view(300);
  const cards = document.querySelectorAll<HTMLElement>('.floor-segments [data-info-card]');
  check(cards.length === 3, 'info cards not separated');
  const [item, task, scene] = Array.from(cards, node => node.firstElementChild!.shadowRoot!);
  const block = item.querySelector('.ledger')!;
  check(getComputedStyle(block).color === 'rgb(250, 205, 112)' &&
    getComputedStyle(block).backgroundImage.includes('linear-gradient'), 'missing item styles');
  check(getComputedStyle(task.querySelector('.ledger')!).color === 'rgb(85, 136, 204)', 'task style collision');
  check(getComputedStyle(document.querySelector('#outside')!).color === 'rgb(18, 52, 86)', 'card styles escaped');
  check(block.textContent === '资产300' && !document.querySelector('iframe, details'), 'source or widget in the story');
  check(scene.querySelector('div')?.textContent === '场景' && !scene.querySelector('img,input,a,[is],[style]') &&
    !scene.innerHTML.includes('unused') && !scene.innerHTML.includes('display:none'), 'active markup or unsafe styles');
  check(cards[0].previousElementSibling?.textContent?.trim() === '上文' &&
    cards[2].nextElementSibling?.textContent?.trim() === '下文', 'lost adjacent text');
  check(Array.from(cards).every(el => el.clientHeight > 0 && el.scrollWidth <= el.clientWidth), 'narrow view overflow');
  view(500);
  check(item.querySelector('.ledger')?.textContent === '资产500', 'stale card after editing');
  view(500, false);
  check(!document.querySelector('[data-info-card]') && document.body.innerText.includes('<item_info>'), 'raw view lost');

  const sheet = (name: string) => '<char_info>姓名: ' + name + '\n等级: 6\n资源:\n  HP: 30\n技能:\n' +
    '  - 名称: 速记\n    标签: [智力][功能]\n  - 名称: 回忆\n    品质: 普通</char_info>';
  const actions = '<action_info>\n{攻击行动}\n| 招式: 挥剑 |\n{结算清单}\n| 伤害: 5 |\n</action_info>' +
    '<action_info>\n【生产结算】\n｜产物: 陶碗｜数量: 6｜\n</action_info>';
  const renderSheets = (name: string) => flushSync(() => root.render(<>
    <style>{styles}</style>
    <div style={{width: 272}}>
      <FloorRenderer narrative={sheet(name) + '分隔段' + sheet('乙') + actions} extensionMessage enableRegex
        regexScripts={[]} messageId={3} depth={12} charName="测试" userName="读者" statData={{}}
        allowSandboxIframe={false} onSendMessage={() => { throw Error('unexpected send'); }} />
    </div>
  </>));
  renderSheets('甲');
  const sheets = document.querySelectorAll<HTMLElement>('.mes_text .story-character-card');
  check(sheets.length === 2 && document.body.innerText.includes('分隔段'), 'multi-character layout');
  const local = sheets[0].querySelector<HTMLElement>('.story-character-fields')!;
  local.querySelector('summary')!.click();
  check(local.innerText.includes('HP: 30') && local.innerText.includes('[智力][功能]') &&
    local.querySelectorAll('.story-sheet-entry').length === 2, 'local character data lost');
  const slot = sheets[0].querySelector<HTMLElement>('.story-character-slot')!;
  check(slot.textContent?.includes('名称: 速记') && !slot.textContent?.includes('- 名称'), 'viewer cannot match its list');
  const viewer = document.createElement('div');
  viewer.className = 'char-info-runtime-host';
  viewer.textContent = '外部查看器';
  slot.replaceChildren(viewer);
  check(!local.offsetHeight && viewer.offsetHeight && sheets[1].innerText.includes('乙'), 'duplicate local viewer');
  renderSheets('丙');
  check(!viewer.isConnected && sheets[0].innerText.includes('丙') && local.offsetHeight, 'stale viewer after edit');
  const sections = document.querySelectorAll<HTMLDetailsElement>('.story-action-card details');
  check(sections.length === 3 && sections[0].innerText.includes('挥剑') &&
    sections[2].innerText.includes('陶碗') && sections[2].innerText.includes('数量6'), 'historical rows missing');
  sections[0].querySelector('summary')!.click();
  check(!sections[0].open && sections[1].open, 'independent action toggles');
  check(!document.querySelector('iframe') && sheets[0].scrollWidth <= sheets[0].clientWidth, 'panel overflow');
}

const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
