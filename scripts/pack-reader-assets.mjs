import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const hashes={
  'wenkai.woff':'22ed84fe99ddfed12c54a1a5ed7a888262deb838c84db1e37557e9d30e775c98',
  'notosanssc.woff2':'67472729b1aa9a7dd6393c24d7463c0834a013197463cd9dc781c4443c2da5fd',
  'notoserifsc.woff2':'5e5ccf7265d70f56c612ba0194eeca1e519397c952bcf0f8a7d2e7c846bf0f21',
  'zcoolxiaowei.woff2':'5437bdb559e47847c8c40d1640f4c50957df660eb974115cdaf923b21b2fc8d7',
  'mashanzheng.woff2':'31563e1b1d107037b3ba46890fd4af7d0bb06d12dc87ab87a53c9757f7cb024a',
};

export function packReaderAssets({app,engine,license,copy}) {
  const fonts='plugin/assets/pod/fonts';
  const notices=path.join(app,'licenses');
  for(const name of Object.keys(hashes)){
    const file=path.join(fonts,name);
    if(createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==hashes[name])
      throw Error('字体资源未通过校验 '+name);
    copy(file,path.join(app,file));
    const ofl=name.split('.')[0]+'-OFL.txt';
    copy(path.join(fonts,ofl),path.join(notices,'fonts',ofl));
  }
  copy(path.join(fonts,'README.md'),path.join(notices,'fonts','README.md'));
  copy('LICENSES/Apache-2.0.txt',path.join(notices,'Apache-2.0.txt'));
  for (const file of ['LICENSE', 'NOTICE.md', 'docs/CODE_ORIGIN.md'])
    copy(file, path.join(notices, path.basename(file)));
  copy(license,path.join(notices,'Node.txt'));
  copy(path.join(engine,'LICENSE'),path.join(notices,'Electron.txt'));
  copy(path.join(engine,'LICENSES.chromium.html'),path.join(notices,'Chromium.html'));
  const dependencies=JSON.parse(fs.readFileSync('package.json','utf8')).dependencies;
  const licenses=[];
  for(const name of Object.keys(dependencies).sort()){
    const dir=path.join('node_modules',name);
    const meta=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
    const file=fs.readdirSync(dir).find(p=>/^(?:licen[cs]e|copying)(?:\.(?:md|txt))?$/i.test(p));
    const text=file?fs.readFileSync(path.join(dir,file),'utf8'):'See node_modules/'+name;
    licenses.push([name+' '+meta.version,meta.license||'',text].join('\n'));
  }
  fs.writeFileSync(path.join(notices,'Dependencies.txt'),licenses.join('\n\n'+'='.repeat(60)+'\n\n'));
}
