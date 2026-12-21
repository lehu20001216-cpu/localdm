import {createRequire} from 'module';import {pathToFileURL} from 'url';import fs from 'fs';
const src=fs.readFileSync('D:/2/dev/dm/.local/design/第三版/源/拍.mjs','utf8');
const m=src.match(/createRequire\(([^)]*)\)/);
const require=createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
let pw;for(const n of ['playwright','@playwright/test','playwright-core'])try{pw=require(n);break}catch{}
if(!pw){console.log('no pw',m&&m[0],src.slice(0,400));process.exit(1)}
const out=process.argv[2]+'/';const b=await pw.chromium.launch();const L=[];
for(const f of ['第三版.html','第三版-单文件.html']){
 const p=await b.newPage({viewport:{width:1536,height:816}});p.on('pageerror',e=>L.push(f+' ERR '+e.message));p.on('requestfailed',r=>L.push(f+' FAIL '+r.url().slice(0,120)));
 const u=pathToFileURL('D:/2/dev/dm/.local/design/第三版/'+f).href;await p.goto(u);await p.waitForTimeout(1200);
 const tag=f.includes('单')?'one':'multi';await p.screenshot({path:out+tag+'-home.png'});
 if(tag==='one'){await p.goto(u+'#p25');await p.waitForTimeout(600);await p.screenshot({path:out+'one-p25.png'});await p.close();continue}
 const at=()=>p.evaluate(()=>location.hash);
 await p.click('.hero .go');await p.waitForTimeout(400);L.push('hero '+await at());
 for(const id of ['p25','t10','t10v','t50']){await p.evaluate(i=>{location.hash=i},id);await p.waitForTimeout(500);await p.screenshot({path:out+'d-'+id+'.png'})}
 await p.keyboard.press('ArrowRight');L.push('right '+await at());await p.keyboard.press('ArrowLeft');L.push('left '+await at());
 await p.evaluate(()=>{document.activeElement&&document.activeElement.blur()});await p.keyboard.press(' ');L.push('space '+await p.textContent('.sg .on'));await p.keyboard.press(' ');L.push('space '+await p.textContent('.sg .on'));
 await p.evaluate(()=>{location.hash='p25'});await p.waitForTimeout(400);const h=p.locator('.scr [data-hold][data-go]').first();const bx=await h.boundingBox();
 await p.mouse.move(bx.x+bx.width/2,bx.y+bx.height/2);await p.mouse.down();await p.waitForTimeout(300);await p.mouse.up();L.push('short hold '+await at());
 await p.mouse.down();await p.waitForTimeout(1100);await p.mouse.up();L.push('long hold '+await at());
 // 目录全走一遍，查溢出和空说明
 const ids=await p.$$eval('#nav [data-to]',e=>e.map(x=>x.dataset.to).filter(Boolean));L.push('nav '+ids.length);
 for(const [w,hh] of [[1920,1032],[1100,760],[760,900]]){await p.setViewportSize({width:w,height:hh});await p.waitForTimeout(250);for(const id of ids){await p.evaluate(i=>{location.hash=i},id);await p.waitForTimeout(25);const r=await p.evaluate(()=>{const m=document.querySelector('#m');return [m.scrollWidth-m.clientWidth,document.querySelectorAll('figcaption').length,[...document.querySelectorAll('.fr img')].some(i=>i.complete&&!i.naturalWidth)]});if(r[0]>1||r[2])L.push(`${w} ${id} 溢出${r[0]} 坏图${r[2]}`)}
 await p.evaluate(()=>{location.hash='p25'});await p.waitForTimeout(300);await p.screenshot({path:out+'w'+w+'.png'})}
 await p.close()}
console.log(L.slice(0,40).join('\n'));await b.close();
