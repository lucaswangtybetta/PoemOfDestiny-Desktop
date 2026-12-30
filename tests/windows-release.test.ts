import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { inspectRelease } from '../scripts/windows-release.mjs';

let root: string;
beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'pod-package-'));
  fs.mkdirSync(path.join(root,'resources/app/desktop'),{recursive:true});
  fs.writeFileSync(path.join(root,'resources/app/desktop/main.cjs'),'const apiKey = "";');
});
afterEach(()=>{
  if(path.dirname(root)===os.tmpdir() && path.basename(root).startsWith('pod-package-'))
    fs.rmSync(root,{recursive:true,force:true});
});

it('allows the packaged desktop but refuses user libraries and local writer profiles',()=>{
  expect(()=>inspectRelease(root)).not.toThrow();
  for(const name of ['Desktop','Library','sessions','floor-images','analyzer-secrets.json',
      'reader-writer.local.json','reader-breakline.local.json','.env.local','turn.JSONL','auth.json']){
    const file=path.join(root,name);
    fs.writeFileSync(file,'{}');
    expect(()=>inspectRelease(root)).toThrow(/Unexpected release entry/);
    fs.unlinkSync(file);
  }
});

it('stops a package containing a populated key and keeps its value out of the error',()=>{
  const file=path.join(root,'resources/app/reader.json');
  fs.writeFileSync(file,JSON.stringify({apiKey:'fixture'.repeat(5)}));
  expect(()=>inspectRelease(root)).toThrow(/^Possible embedded credential in resources\/app\/reader.json$/);
});
