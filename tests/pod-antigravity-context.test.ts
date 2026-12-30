import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { installWriterHooks, openWriterContext, removeWriterHooks } from '../src/pod/antigravity-context.js';
import { splitIntoInjectChunks } from '../src/core/prompt-assembler.js';

const body = '  开头\r\n' + '中💫文'.repeat(26400) + '\n\n' + '  保留缩进\n'.repeat(3500) + '最终要求  \n';

describe('POD Antigravity native writer hook', () => {
  it('keeps line endings and UTF-8 boundaries even when a single line exceeds the limit', () => {
    for (const cap of [4, 7, 20, 256, 20480]) {
      const sample = cap < 256 ? '  ' + '中文💫\n'.repeat(9) + '\n ' : body;
      const chunks = splitIntoInjectChunks(sample, cap);
      expect(chunks.every(s => s.length > 0 && Buffer.byteLength(s) <= cap)).toBe(true);
      expect(chunks.join('')).toBe(sample);
    }
    expect(splitIntoInjectChunks('\t\n')).toEqual([]);
    expect(() => splitIntoInjectChunks(body, 3)).toThrow();
  });

  it.each([false, true])('delivers only once, bound to the correct conversation and trigger, resume=%s', async resumed => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pod-hook-test-'));
    installWriterHooks(cwd);
    const ctx = await openWriterContext(cwd, body, resumed);
    const trigger = ctx.bind('mine');
    function call(hookEventName:string, conversationId='mine', lastUserInput=trigger) {
      return new Promise<string[]>((resolve, reject) => {
        const child = execFile(process.execPath, ['./pod-writer-hook.mjs'], {
          env: { ...process.env, POD_WRITER_WORKER:'1', POD_INJECT_PIPE:ctx.pipe },
          cwd:path.join(cwd, '.agents'), windowsHide:true, timeout:5000, maxBuffer:2000000,
        }, (err, stdout) => {
          if (err) return reject(err);
          try {
            const data = JSON.parse(stdout);
            resolve((data.injectSteps ?? []).map((step:any) => step.systemMessage.systemMessage));
          } catch (e) { reject(e); }
        });
        child.stdin?.end(JSON.stringify({hookEventName, conversationId, lastUserInput}));
      });
    }
    try {
      expect(Buffer.byteLength(trigger)).toBeLessThan(512);
      expect(await call('PreInvocation','another')).toEqual([]);
      expect(await call('PreInvocation','mine','unrelated')).toEqual([]);
      if (resumed) expect(await call('SessionStart')).toEqual([]);
      expect(ctx.receipt()).toBeUndefined();
      const hook = resumed ? 'PreInvocation' : 'SessionStart';
      const chunks = await call(hook);
      expect(chunks.length).toBeGreaterThan(13);
      expect(chunks.every(s => Buffer.byteLength(s) <= 20480)).toBe(true);
      expect(chunks.join('') === body).toBe(true);
      expect(ctx.receipt()).toEqual({hook, bytes:Buffer.byteLength(body), parts:chunks.length, trigger});
      expect(await call('PreInvocation')).toEqual([]);
      for (const file of fs.readdirSync(path.join(cwd,'.agents'))) {
        expect(fs.readFileSync(path.join(cwd,'.agents',file),'utf8')).not.toContain('最终要求');
      }
    } finally {
      ctx.close();
      removeWriterHooks(cwd);
      fs.rmdirSync(cwd);
    }
  }, 20000);
});
