// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { describe, expect, it } from 'vitest';
import { createMessageFormatter } from '../src/ui/compat/message-formatting';

describe('extension message formatting', () => {
  const chat = [
    { is_system: false }, { is_system: false }, { is_system: true },
    { is_system: false, extra: { type: 'narrator' } },
  ];
  const format = createMessageFormatter({
    chat, name1: 'User', name2: 'Character', substituteParams: text => text.replace('{{char}}', 'Character'),
    scripts: [
      { scriptName: 'user', disabled: false, placement: [1], minDepth: 1, maxDepth: 1, findRegex: 'hello', replaceString: '**hi**' },
      { scriptName: 'narrator', disabled: false, placement: [3], findRegex: 'hello', replaceString: 'narration' },
      { scriptName: 'hidden', disabled: false, placement: [6], findRegex: 'hello', replaceString: '<img src=x>' },
    ],
  });

  it('uses visible chat depth, speaker and reasoning placement without exposing markup', () => {
    expect(format('hello', 'User', false, true, '1')).toBe('<p><strong>hi</strong></p>');
    expect(format('hello', 'User', false, true, 0)).toBe('<p>hello</p>');
    expect(format('hello', 'Narrator', false, false, 3)).toBe('<p>narration</p>');
    expect(format('hello', 'Character', false, false, 3, {}, true)).toBe('<p>&lt;img src=x&gt;</p>');
  });

  it('expands macros only for the opening greeting and never rewrites the source row', () => {
    expect(format('{{char}}', 'Character', false, false, 0)).toBe('<p>Character</p>');
    expect(format('{{char}}', 'User', false, true, 0)).toBe('<p>{{char}}</p>');
    expect(format('{{char}}', 'Character', false, false, 1)).toBe('<p>{{char}}</p>');
    expect(chat[0]).toEqual({ is_system: false });
  });

  it('formats a passive inline notice returned by a display regex', () => {
    const render = createMessageFormatter({
      chat, name1:'Player', name2:'Guide', substituteParams:s=>s,
      scripts:[{scriptName:'notice',disabled:false,placement:[2],findRegex:'notice',
        replaceString:'<b>入口<br />登记</b>'}],
    });
    expect(render('notice','Guide',false,false,1)).toBe('<p><b>入口<br>登记</b></p>');
  });
});
