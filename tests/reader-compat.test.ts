import { describe, expect, it } from 'vitest';
import {
  applyRegexScripts, closeDanglingCotTags, foldUnknownCustomTags, splitFloorSegments,
} from '../src/core/regex-engine.js';
import type { RegexScript } from '../src/core/types.js';
import { readerCsp } from '../src/agy/codex-reader.js';
import { repairCardCss, visibleCardArea } from '../src/ui/reader/card-viewport.js';
import {normalizeCardAssets, prepareMessageSegment} from '../src/ui/reader/message-controls.js';

function hide(findRegex: string): RegexScript {
  return { scriptName: 'hide', placement: [2], findRegex, replaceString: '', disabled: false };
}
const opts = { target: 'display', placement: 2, depth: 0 } as const;

describe('story info cards', () => {
  const html = '<style>.ledger{color:gold}</style>\n<div class="ledger">资产<br><b>300</b></div>';
  const card = '<item_info>\n' + html + '\n</item_info>';
  const display = (text: string, mode: 'fold' | 'hide' | 'keep' = 'fold') =>
    splitFloorSegments(foldUnknownCustomTags(text, mode)).flatMap(prepareMessageSegment);

  it('preserves a styled fragment between the narrative and a separate interactive widget', () => {
    const widget = '<html><body>对话<script>void 0</script></body></html>';
    const result = display('<recorder_body><gametxt>上文' + card + widget + '下文</gametxt></recorder_body>');
    expect(result).toEqual([
      {kind: 'text', content: '上文'}, {kind: 'info', tag: 'item_info', html},
      expect.objectContaining({kind: 'widget', html: widget}), {kind: 'text', content: '下文'},
    ]);
  });

  it('keeps adjacent info cards distinct regardless of the unknown tag preference', () => {
    const task = '<section><details><summary>任务</summary>采集</details></section>';
    const scene = '<table><tr><td>场景</td></tr></table>';
    for (const mode of ['fold', 'hide', 'keep'] as const) {
      expect(display(card + '<TASK_INFO id="3">' + task + '</TASK_INFO><scene_info>' + scene + '</scene_info>', mode))
        .toEqual([{kind: 'info', tag: 'item_info', html}, {kind: 'info', tag: 'task_info', html: task},
          {kind: 'info', tag: 'scene_info', html: scene}]);
    }
  });

  it('honors display rules first and leaves unrelated metadata or active markup folded', () => {
    expect(display(applyRegexScripts(card, [hide('/<item_info>[\\s\\S]*?<\\/item_info>/g')], opts))).toEqual([]);
    for (const body of ['<item_info>只有文字</item_info>', '<other_info>' + html + '</other_info>',
      '<item_info><div onclick="run()">内容</div></item_info>',
      '<task_info><div>内容</div><script>run()</script></task_info>', '<thinking>' + card + '</thinking>']) {
      const folded = foldUnknownCustomTags(body);
      expect(folded).toContain('<details><summary>');
      expect(folded).not.toMatch(/<script\b|<div onclick=|<style>/i);
      expect(display(body).some(s => s.kind === 'info')).toBe(false);
      expect(display(body, 'hide')).toEqual([]);
    }
  });

  it('does not activate cards inside code, reasoning, widget source or user inputs', () => {
    const inline = '<item_info><div>示例</div></item_info>';
    for (const body of ['`' + inline + '`', '~~~text\n' + card + '\n~~~',
      '<thinking>' + card + '</thinking>', '<html><script>let s="' + inline + '"</script></html>']) {
      expect(display(body, 'keep').some(s => s.kind === 'info')).toBe(false);
    }
    expect(splitFloorSegments(inline, 1).some(s => s.kind === 'info')).toBe(false);
  });

  it('keeps structured sheets separate and preserves the original list text for the character viewer', () => {
    const body = '姓名: 店员\n技能:\n  - 名称: 记账\n    标签: [智力][功能]';
    const sheet = '<char_info>\n' + body + '\n</char_info>';
    expect(display(sheet + '间隔' + sheet, 'hide')).toEqual([
      {kind: 'panel', tag: 'char_info', content: body}, {kind: 'text', content: '间隔'},
      {kind: 'panel', tag: 'char_info', content: body},
    ]);
    expect(display('<thinking>' + sheet + '</thinking>', 'keep').some(s => s.kind === 'panel')).toBe(false);
    expect(display('<char_info>说明</char_info>', 'hide')).toEqual([]);
    expect(display('<char_info>姓名: 角色<script>foo()</script></char_info>', 'hide')).toEqual([]);
  });

  const actionRule = {
    ...hide('/<action_info>([\\s\\S]*?)<\\/action_info>/gs'), markdownOnly: true, maxDepth: 10,
    replaceString: '<html><script>const mockBattleText = `$0`; parseActionInfo(mockBattleText)</script></html>',
  };
  const records = '<action_info>\n{战况总览}\n| 回合: 2 |\n{攻击行动}\n招式: 挥剑\n</action_info>' +
    '<action_info>\n【生产准备】\n｜目标: 木杯｜数量: 2｜\n｛制作检定｝\n检定: 成功\n{生产结算}\n|产出: 木杯|\n</action_info>';

  it('feeds every battle and crafting row to the original widget, including full-width separators', () => {
    const out = applyRegexScripts(records, [actionRule], {...opts, depth: 10});
    expect(display(out).map(s => s.kind)).toEqual(['widget', 'widget']);
    expect(out).toContain('{战况总览}\n| 回合: 2 |\n{攻击行动}\n| 招式: 挥剑 |');
    expect(out).toContain('{生产准备}\n| 目标: 木杯|数量: 2 |\n{制作检定}\n| 检定: 成功 |\n{生产结算}\n| 产出: 木杯 |');
    expect(applyRegexScripts(records, [actionRule], {...opts, target: 'prompt'})).toBe(records);
    const custom = {...actionRule, replaceString: '<section>$1</section>'};
    expect(applyRegexScripts(records, [custom], opts)).toContain('【生产准备】\n｜目标: 木杯｜数量: 2｜');
  });

  it('shows old or non-scriptable action panels without running or reviving an expired widget', () => {
    for (const context of [{...opts, depth: 11}, {...opts, staticActionPanels: true}]) {
      const output = applyRegexScripts(records, [actionRule], context);
      expect(output).toBe(records);
      expect(display(output).map(s => s.kind)).toEqual(['panel', 'panel']);
    }
    const literal = '<action_info>{生产准备}\n| 物品: $' + '{value} |</action_info>';
    expect(applyRegexScripts(literal, [actionRule], opts)).toBe(literal);
    expect(display(literal)[0].kind).toBe('panel');
  });
});

describe('front-end card rendering', () => {
  it('limits the avatar proxy and texture host to images',()=>{
    const rules=readerCsp({resourceDomains:['https://example.org'],connectDomains:[],frameDomains:[]}).split('; ');
    for (const domain of ['https://wsrv.nl','https://www.transparenttextures.com']) {
      expect(rules.filter(rule=>rule.includes(domain))).toEqual([expect.stringMatching(/^img-src /)]);
    }
    expect(rules.find(r=>r.startsWith('img-src '))).toContain('https://wsrv.nl https://example.org');
  });
  it('keeps remote album file paths restricted to media playback', () => {
    const rules = readerCsp({
      resourceDomains:['https://example.org', 'https://*.widgets.test', 'blob:'],
      connectDomains:['https://api.example.org'], frameDomains:[],
    }).split('; ');
    const media = rules.find(rule => rule.startsWith('media-src '));
    expect(media).toBeDefined();
    const allowed = media!.split(' ');
    for (const origin of ['https://sharkpan.xyz', 'https://img.baibai.cv']) {
      expect(allowed).toContain(origin + '/f/');
      expect(allowed).not.toContain(origin);
      expect(rules.filter(r => r.includes(origin) && !/^(media|img)-src /.test(r))).toEqual([]);
    }
    expect(allowed).toEqual(expect.arrayContaining(["'self'", 'blob:', 'data:', 'https://example.org', 'https://*.widgets.test']));
    expect(allowed).not.toContain('https:');
    expect(allowed).not.toContain('*');
    expect(allowed).not.toContain('https://api.example.org');
    expect(rules.find(rule => rule.startsWith('img-src '))).toContain('https://img.baibai.cv');
  });


  it('repairs malformed image and font URLs but leaves code and prose intact', () => {
    const font = 'https://fonts.googleapis.com/css2?family=Zcool+KuaiLe';
    const asset = 'https://example.com/photo.png';
    const link = (url: string) => '[' + url + '](' + url + ')';
    const input = '<link href="' + link(font) + '"><style>.photo{background:url(' + link(asset) + ')}</style>';
    expect(normalizeCardAssets(input)).toBe('<link href="' + font.replace('Zcool','ZCOOL') +
      '"><style>.photo{background:url(' + asset + ')}</style>');
    const unchanged = link(asset) + '<script>const img="' + link(asset) + '"</script><img src="[' + font + '](' + asset + ')">';
    expect(normalizeCardAssets(unchanged.replaceAll('Zcool','ZCOOL'))).toBe(unchanged.replaceAll('Zcool','ZCOOL'));
  });

  it('separates colliding replay scenes without splitting scripted documents', () => {
    const scene = (name: string) => '<div class="' + name + '"><label>Replay</label></div><style>.replay{color:red}</style>';
    const cards = [scene('revue-card'),scene('revue-ultimate-mech'),scene('opera-card')];
    const segment = {kind:'widget' as const, html:cards.join('\n')};
    expect(prepareMessageSegment(segment)).toEqual(cards.map(html=>({kind:'widget',html})));
    const scripted = {...segment,html:segment.html + '<script>void 0</script>'};
    expect(prepareMessageSegment(scripted)).toEqual([scripted]);
  });

  it('keeps fixed dialog controls inside the visible story pane',()=>{
    expect(visibleCardArea(94,1809,94,764)).toEqual({above:0,below:1139,available:670});
    expect(visibleCardArea(-376,1809,94,764)).toEqual({above:470,below:669,available:670});
    expect(visibleCardArea(-1045,1809,94,764)).toEqual({above:1139,below:0,available:670});
    expect(visibleCardArea(850,1809,94,764)).toBeUndefined();
    expect(visibleCardArea(150,254,94,764)).toEqual({above:0,below:0,available:254});
  });

  it('repairs concatenated style selectors without rewriting quoted text',()=>{
    const css='\uFEFF.overlay{position:fixed}\n\uFEFF.item{content:"\uFEFF.sample"}';
    expect(repairCardCss(css)).toBe('.overlay{position:fixed}\n.item{content:"\uFEFF.sample"}');
  });

  it.each(['body', 'head'])('keeps bare %s fences separate from adjacent prose', tag => {
    const html = '<' + tag + '><script>void 0</script></' + tag + '>';
    const fence = '\x60\x60\x60';
    const input = ['before', fence, html, fence, 'after'].join('\n');
    const parts = splitFloorSegments(input);
    expect(parts.map(s => s.kind)).toEqual(['text', 'widget', 'text']);
    expect(parts[1]).toMatchObject({ html });
    expect(splitFloorSegments('intro\n' + html)[1]).toMatchObject({ html });
  });

  it.each(['recorder_thinking', 'thinking', 'think'])('does not let quoted tags in %s consume the reply', tag => {
    const reasoning = '<' + tag + '>sample <tp> <lilith> ' + '$&</' + tag + '>';
    const prose = '<gametxt>actual <lilith>dialogue</lilith></gametxt>';
    const input = reasoning + '<tp>clock</tp>' + prose;
    const first = hide('/<tp>[\\s\\S]*?<\\/tp>/gi');
    expect(applyRegexScripts(input, [first], opts)).toBe(reasoning + prose);
    const scripts = [first, hide('/<(recorder_thinking|thinking|think)>[\\s\\S]*?<\\/\\1>/gi')];
    expect(applyRegexScripts(input, scripts, opts)).toBe(prose);
    expect(applyRegexScripts(input, scripts, { ...opts, target: 'prompt' })).toBe(prose);
    expect(foldUnknownCustomTags('<recorder_body><gametxt>text</gametxt></recorder_body>').trim()).toBe('text');
  });

  it('honors an existing end before trying to heal quoted opening tags', () => {
    const text = '<recorder_thinking>sample <recorder_thinking><gametxt></recorder_thinking><gametxt>real</gametxt>';
    expect(closeDanglingCotTags(text)).toBe(text);
    for (const tag of ['gametxt', 'recorder_body']) {
      expect(closeDanglingCotTags('<think>x<' + tag + '>')).toContain('</think>\n<' + tag + '>');
    }
  });
});
