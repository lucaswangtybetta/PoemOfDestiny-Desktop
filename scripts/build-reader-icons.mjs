// Rasterize the existing title-screen sigil for iOS, installed web apps and Windows.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root,'src/ui/reader/welcome/sigil.svg'),'utf8').trim();
const dest = path.join(root,'plugin/assets/pod');
fs.mkdirSync(dest,{recursive:true});
const svg = source.replace('</defs>', '<radialGradient id="night" cx=".36" cy=".18" r=".92"><stop stop-color="#283d61"/><stop offset=".65" stop-color="#11203a"/><stop offset="1" stop-color="#080f22"/></radialGradient></defs><rect width="256" height="256" fill="url(#night)"/><g transform="translate(25.6 25.6) scale(.8)">').replace('</svg>','</g></svg>');
fs.writeFileSync(path.join(dest,'pod.svg'),svg);
const executablePath = [process.env.TAVERN_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
const browser = await chromium.launch({executablePath,headless:true});
try {
  const page=await browser.newPage();
  const frames=[];
  for (const size of [16,24,32,48,64,128,180,192,256,512]) {
    const file=await page.evaluate(async ({source,size})=>{
      const img=new Image();
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source);
      await img.decode();
      const c=document.createElement('canvas');
      c.width=c.height=size;
      c.getContext('2d').drawImage(img,0,0,size,size);
      return c.toDataURL('image/png').split(',')[1];
    },{source:svg,size});
    const buffer=Buffer.from(file,'base64');
    if ([32,180,192,512].includes(size)) fs.writeFileSync(path.join(dest,'pod-'+size+'.png'),buffer);
    else if(size===256||size<180) frames.push({size,buffer});
    if(size===32) frames.push({size,buffer});
  }
  const header=Buffer.alloc(6+frames.length*16);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(frames.length,4);
  let offset=header.length;
  for(const [i,{size,buffer}] of frames.entries()){
    const at=6+16*i;
    header[at]=header[at+1]=size%256;
    header.writeUInt16LE(1,at+4);
    header.writeUInt16LE(32,at+6);
    header.writeUInt32LE(buffer.length,at+8);
    header.writeUInt32LE(offset,at+12);
    offset+=buffer.length;
  }
  fs.writeFileSync(path.join(dest,'pod.ico'),Buffer.concat([header,...frames.map(f=>f.buffer)]));
} finally { await browser.close(); }
