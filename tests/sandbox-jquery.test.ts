// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installPanelBridge, buildProseBeautifierSrcDoc, buildSandboxedSrcDoc, proseTextToStMesHtml } from '../src/ui/sandbox-shim';

const require = createRequire(import.meta.url);
const distribution = readFileSync(require.resolve('jquery/dist/jquery.min.js'), 'utf8');
const opts = { widgetId: 'fixture', charName: 'Fixture', userName: 'User', statData: {} };

function firstScript(srcDoc: string) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(srcDoc);
  expect(script).toBeTruthy();
  return script![1];
}

describe('offline jQuery installation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('executes the shared library in each normal widget document before card code', () => {
    const host = {};
    vi.stubGlobal('window', host);
    const markup = '<html><head><script>window.fixtureVersion = jQuery.fn.jquery;</script></head></html>';
    const srcDoc = buildSandboxedSrcDoc(markup, opts);
    const bootstrap = firstScript(srcDoc);
    expect(srcDoc).not.toContain(distribution);
    expect(srcDoc.indexOf(bootstrap)).toBeLessThan(srcDoc.indexOf('window.fixtureVersion'));

    for (let i = 0; i < 2; i++) {
      let installed = '';
      const script = { textContent: '', remove: vi.fn() };
      const document = {
        createElement: () => script,
        head: { appendChild: (element: typeof script) => { installed = element.textContent; } },
      };
      runInNewContext(bootstrap, { window: { parent: host }, document });
      expect(installed).toContain(distribution);
      expect(script.remove).toHaveBeenCalledOnce();
    }
    expect(host).not.toHaveProperty('jQuery');
  });

  it('scopes panel globals to the live helper iframe and preserves existing host properties', () => {
    const host = { $: vi.fn(), z: { existing: true } };
    vi.stubGlobal('window', host);
    const frame = { contentWindow: { Mvu: { stage: 1 }, TavernHelper: {} } };
    const remove = installPanelBridge(frame as unknown as HTMLIFrameElement);
    expect(host).toHaveProperty('Mvu.stage', 1);
    frame.contentWindow = { Mvu: { stage: 2 }, TavernHelper: {} };
    expect(host).toHaveProperty('Mvu.stage', 2);
    Object.defineProperty(host, 'TavernHelper', { value: 'replacement' });
    remove();
    expect(host).not.toHaveProperty('Mvu');
    expect(host).toHaveProperty('TavernHelper', 'replacement');
    expect(host).toHaveProperty('z.existing', true);
    expect(host.$).toBeTypeOf('function');
  });

  it('includes the distribution locally in opaque prose frames', () => {
    vi.stubGlobal('window', {});
    const srcDoc = buildProseBeautifierSrcDoc('Some prose', [], opts);
    expect(firstScript(srcDoc)).toContain(distribution);
    expect(srcDoc.indexOf(distribution)).toBeLessThan(srcDoc.indexOf('id="chat"'));
  });

  it('shows quoted speech and the formatted clock without printing its private HTML comment', () => {
    const html = proseTextToStMesHtml('> **起：亥时** <!--wave-clock:1-->\n“到此。”\n<ordinary> & text', true);
    expect(html).toBe('<blockquote class="story-quote"><strong>起：亥时</strong></blockquote>\n<p><q>“到此。”</q></p>\n<p>&lt;ordinary&gt; &amp; text</p>');
    expect(proseTextToStMesHtml('``a`b\n<!--keep-->`` · <!--hide-->').trim())
      .toBe('<p><code>a`b &lt;!--keep--&gt;</code> ·</p>');
  });

  it('keeps a two-line notice bold in the reader and the isolated prose beautifier', () => {
    const source = '<b>访客入口。<br/>请在此登记。</b>';
    const expected = '<p><b>访客入口。<br>请在此登记。</b></p>';
    expect(proseTextToStMesHtml(source, true)).toBe(expected);
    expect(proseTextToStMesHtml(source.replaceAll('<', '\\<'), true)).toBe(expected);
    expect(buildProseBeautifierSrcDoc(source, [], opts)).toContain('<div class="mes_text">' + expected + '</div>');
  });

  it('distinguishes a core speaker line from ordinary quotes inside prose', () => {
    const format = (s: string) => proseTextToStMesHtml(s, true);
    for(const line of ['梅林: 「河面很平静。」','莉莉：「白百合开花了。」','先祖: “长夜将尽。”']) {
      expect(format('> '+line)).toContain('<blockquote class="story-quote" data-core-speaker="">');
    }
    expect(format('> 「谁在那边？」')).toBe('<blockquote class="story-quote"><q>「谁在那边？」</q></blockquote>');
    expect(format('他说："你好"')).toBe('<p>他说：<q>&quot;你好&quot;</q></p>');
    expect(format('她说：「你好」')).toBe('<p>她说：<q>「你好」</q></p>');
  });

  it('allows only plain inline tags outside code and leaves incomplete formatting literal', () => {
    const format = (s: string) => proseTextToStMesHtml(s, true);
    expect(format('“<B>前<BR />后</B>” 与 **<i>说明</i>**')).toBe(
      '<p><q>“<b>前<br>后</b>”</q> 与 <strong><i>说明</i></strong></p>');
    expect(format('<b>甲<u>乙</u><br>丙</b>\n丁')).toBe('<p><b>甲<u>乙</u><br>丙</b></p>\n<p>丁</p>');
    expect(format('`<b>示例<br/></b>`')).toBe('<p><code>&lt;b&gt;示例&lt;br/&gt;&lt;/b&gt;</code></p>');
    expect(format('<b>未闭合\n下一段')).toBe('<p>&lt;b&gt;未闭合</p>\n<p>下一段</p>');
    const unsafe = format('<b onclick="x()">文字</b><br onmouseover=x()><script>x()</script>');
    expect(unsafe).not.toMatch(/<(?:b|br|script)\b/i);
    expect(unsafe).toContain('&lt;script&gt;');
  });
});
