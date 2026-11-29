# v6：方向 A · 放映 + 玻璃 的动效原型。生成 motion.html（可点可长按；?auto=1 自动演示一遍，用于录屏）。
# 曲线取 iOS 常用：抽屉/翻页 cubic-bezier(.32,.72,0,1)，回弹 cubic-bezier(.34,1.4,.64,1)。
import gen5
from common import ic, HEAD

def pp(i, inner, sealed=False):
    lock = f'<div class="lock">{ic("seal",24)}<span>长按拆开</span><svg class="ringsvg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44"/></svg></div>'
    return f'<div class="pp{" sealed" if sealed else ""}" data-i="{i}"><div class="in">{inner}</div>{lock}</div>'
PG = lambda: '<div class="pg aged" style="height:100%;box-shadow:none"><span class="hd"></span><span class="tx"></span></div>'
PAGES = [pp(0, '<img src="real/page1.jpg">'), pp(1, '<img src="real/page2.jpg">'), pp(2, PG(), True), pp(3, PG(), True), pp(4, PG(), True)]

MCSS = '''
body{display:block;margin:0;background:#000}
#pad{--ga:1;--E:cubic-bezier(.32,.72,0,1);--S:cubic-bezier(.34,1.4,.64,1)}
.night{--gl:linear-gradient(180deg,rgb(255 255 255/calc(.13*var(--ga))),rgb(255 255 255/calc(.04*var(--ga)))),rgb(27 10 14/calc(.9 - .8*var(--ga)))}
.amb{transition:opacity .8s}
.chrome{transition:opacity .35s var(--E),transform .45s var(--E)}
#pad.fs .tl,#pad.fs .tr{opacity:0;transform:translateY(-24px)}
#pad.fs .cap2{opacity:0;transform:translate(-50%,40px)}#pad.fs .pno{opacity:0}
.view{position:absolute;inset:0;transition:opacity .32s var(--E),transform .42s var(--E),filter .32s;will-change:transform}
.view.off{opacity:0;transform:scale(.97);filter:blur(8px);pointer-events:none}
.pp{position:absolute;left:379px;top:60px;width:422px;height:620px;transition:transform .62s var(--E),opacity .5s var(--E);cursor:pointer}
.pp .in{position:absolute;inset:0;border-radius:3px;overflow:hidden;box-shadow:0 30px 70px rgb(0 0 0/.5);transition:filter .7s var(--E)}
.pp .in img{width:100%;height:100%;object-fit:cover;display:block}
.pp.sealed .in{filter:blur(12px) brightness(.42)}
.pp .lock{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#fff;font-size:20px;transition:opacity .4s}
.pp.sealed .lock{display:flex}.pp.opening .lock{opacity:0}
.ringsvg{position:absolute;left:50%;top:50%;width:160px;height:160px;margin:-80px;transform:rotate(-90deg);fill:none;stroke:#D9B26F;stroke-width:4;stroke-linecap:round;stroke-dasharray:277;stroke-dashoffset:277}
.pno{position:absolute;left:0;right:0;top:712px;text-align:center;font-size:13px;color:var(--ink3);letter-spacing:.1em;transition:opacity .3s}
.cap2 i{z-index:1;cursor:pointer;transition:color .3s}.cap2 i.on{background:none!important;box-shadow:none!important}
#ind{position:absolute;top:9px;height:44px;border-radius:22px;background:linear-gradient(180deg,color-mix(in srgb,var(--brass) 80%,#fff),var(--brass));box-shadow:inset 0 1px 0 rgb(255 255 255/.45),0 4px 14px color-mix(in srgb,var(--brass) 45%,transparent);transition:left .5s var(--S),width .5s var(--S)}
.cap2 i em{transform:scale(0);transition:transform .45s var(--S)}.cap2 i em.pop{transform:scale(1)}
.pens{transform:translate(-110px,-50%);opacity:0;transition:transform .5s var(--S),opacity .3s}#pad.pen .pens{transform:translate(0,-50%);opacity:1}
#pad.pen .pp.side{opacity:.12!important}
.stroke{position:absolute;left:470px;top:330px;z-index:5;pointer-events:none;fill:none;stroke:#C0392B;stroke-width:3.5;stroke-linecap:round;stroke-dasharray:420;stroke-dashoffset:420}
.wall figure{transition:transform .7s var(--S),opacity .4s}
.wall figure.fly{transform:translateY(-260px) rotate(-10deg) scale(1.25);opacity:0}
.wall figure.glow img{box-shadow:0 0 0 3px var(--brass),0 0 40px color-mix(in srgb,var(--brass) 60%,transparent)}
.wall figure img{transition:box-shadow .8s}
.host{transition:opacity .4s,transform .5s var(--S)}.host.off{opacity:0;transform:translate(-50%,-20px)}
.host i{animation:pulse 1.2s ease-in-out infinite}@keyframes pulse{50%{box-shadow:0 0 0 8px rgb(217 178 111/0)}}
.msg{transition:opacity .45s var(--E),transform .55s var(--E)}.msg.pre{opacity:0;transform:translateY(16px)}
#dim{opacity:0;pointer-events:none;transition:opacity .4s}#pad.sh #dim{opacity:1;pointer-events:auto}
.sheet{transform:translate(-50%,105%);transition:transform .55s var(--E)}#pad.sh .sheet{transform:translate(-50%,0);transition:transform .6s var(--S)}
.sl b{transition:none}
.tip{position:absolute;right:20px;bottom:24px;z-index:60;font:500 13px "Noto Sans SC";color:#D9B26F;background:rgb(0 0 0/.55);padding:6px 12px;border-radius:14px;opacity:0;transition:opacity .3s}.tip.on{opacity:1}
.touch{position:absolute;z-index:70;width:44px;height:44px;margin:-22px;border-radius:50%;background:rgb(255 255 255/.35);border:2px solid rgb(255 255 255/.7);pointer-events:none;opacity:0;transition:opacity .2s,transform .2s}.touch.on{opacity:1}
'''
TOOLS = ''.join(f'<span class="chip">{ic(x,16)}</span>' for x in ('note','draft','hide','set'))
CAP = ''.join(f'<i data-v="{v}">{ic(k,18)}{t}{"<em></em>" if v=="cards" else ""}</i>' for k,t,v in [('book','角色本','reader'),('cards','线索','cards'),('manual','手册','reader'),('chat','对话','talk')])
PENS = gen5.PENS
WALL = ('<figure class="seen"><img src="real/card1.jpg"></figure><figure><img src="real/card4.jpg"></figure>'
  '<figure class="big"><img src="real/card10.jpg"></figure><figure id="newcard" class="fly"><img src="real/card11.jpg"></figure><figure><img src="real/card12.jpg"></figure>')
HTML = f'''<section class="ipad night" id="pad">
<img class="amb" id="amb" src="real/page2.jpg">
<div class="tl chrome"><span class="chip"><b>3</b>角色三</span><span class="chip np">第三环 · 第一轮搜证 <span class="sub">3 / 7</span></span></div>
<div class="tr chrome">{TOOLS}</div>
<div class="host off" id="host"><span class="chip"><i></i>主持人正在说<u>{ic("stop",12)}停止</u></span></div>
<div class="view" id="v-reader">{''.join(PAGES)}<svg class="stroke" id="stroke" width="260" height="60"><path d="M5 40 C50 20 90 50 130 30 S220 25 255 42"/></svg><div class="pno" id="pno">2 / 15</div></div>
<div class="view off" id="v-cards"><div class="title"><h1 class="disp">线索</h1><p>新到 1 · 已看过 6</p></div>{gen5.GRP}<div class="wall">{WALL}</div></div>
<div class="view off" id="v-talk"><div class="talk"><div class="div">第三环 · 第一轮搜证</div><div class="msg"><em>2 号</em>我想先搜前院。</div>
<div class="msg me"><em>我</em><span>北厢房那把锁是新换的吗？</span></div><div class="msg hm pre" id="hostmsg"><em>主持人</em>是新换的。前院的线索卡已经发到你们手里。</div></div>
<div class="input"><div class="f">对大家说…</div><span class="btn o">{ic("mic",20)}</span><span class="btn p o">{ic("send",18)}</span></div></div>
{PENS}
<div class="cap2 chrome" id="cap"><span id="ind"></span>{CAP}</div>
<div class="dim" id="dim"></div>
<div class="sheet" id="sheet"><div class="hdl"></div><h2 class="disp">阅读设置</h2><p class="lead">只影响这台平板</p>
<div class="row"><div class="k">玻璃</div><div class="seg"><i>清透</i><i class="on">常规</i><i>实色</i></div></div>
<div class="row"><div class="k">透明度</div><div class="sl" id="sl"><s style="--v:62%"></s><b style="left:62%"></b></div><span id="slv" style="width:40px;text-align:right;font-size:13px;color:var(--ink3)">62%</span></div>
<div class="row"><div class="k">原稿夜读</div><div class="seg"><i>原样</i><i class="on">压暗</i><i>反白</i></div></div></div>
<div class="tip" id="tip"></div><div class="touch" id="touch"></div>
</section>'''

JS = r'''
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],pad=$('#pad');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let cur=1,unsealed=1,view='reader',busy=false;
const N=$$('.pp').length;
function layout(){
  $$('.pp').forEach(p=>{const d=+p.dataset.i-cur;let x=0,s=1,o=1;
    if(pad.classList.contains('fs')&&d===0){s=820/620;x=0;p.style.transform=`translate(0,40px) scale(${s})`;p.style.opacity=1;p.classList.remove('side');return}
    if(d!==0){s=.645;x=Math.sign(d)*(391+(Math.abs(d)-1)*300);o=Math.abs(d)>1||pad.classList.contains('fs')?0:.5}
    p.style.transform=`translateX(${x}px) scale(${s})`;p.style.opacity=o;p.classList.toggle('side',d!==0);p.style.zIndex=10-Math.abs(d)});
  $('#pno').textContent=`${cur+1} / 15`;
  const im=$$('.pp')[cur].querySelector('img');if(im){$('#amb').style.opacity=0;setTimeout(()=>{$('#amb').src=im.src;$('#amb').style.opacity=''},300)}
}
function go(i){if(i<0||i>=N||i>unsealed)return;cur=i;layout()}
async function unseal(){const p=$$('.pp')[unsealed+1];if(!p)return;const r=p.querySelector('.ringsvg');
  const a=r.animate([{strokeDashoffset:277},{strokeDashoffset:0}],{duration:1000,easing:'linear',fill:'forwards'});await a.finished;
  p.classList.add('opening');p.classList.remove('sealed');unsealed++;await wait(500);p.classList.remove('opening');a.cancel();}
function ind(){const it=$$('.cap2 i').find(i=>i.classList.contains('on'));$('#ind').style.left=it.offsetLeft+'px';$('#ind').style.width=it.offsetWidth+'px'}
function tab(v,el){$$('.cap2 i').forEach(i=>i.classList.toggle('on',i===el));ind();if(v===view)return;
  $('#v-'+view).classList.add('off');$('#v-'+v).classList.remove('off');view=v}
function glass(v){pad.style.setProperty('--ga',v);const p=Math.round(v*100)+'%';$('#sl s').style.setProperty('--v',p);$('#sl b').style.left=p;$('#slv').textContent=p}
// 手动交互
$$('.pp').forEach(p=>{p.addEventListener('pointerdown',()=>{if(p.classList.contains('sealed')&&+p.dataset.i-cur===1)unseal()});
  p.addEventListener('click',()=>{const d=+p.dataset.i-cur;if(d===0){pad.classList.toggle('fs');layout()}else if(!p.classList.contains('sealed'))go(+p.dataset.i)})});
$$('.cap2 i').forEach(i=>i.addEventListener('click',()=>tab(i.dataset.v,i)));
$$('.tr .chip')[3].addEventListener('click',()=>pad.classList.add('sh'));$('#dim').addEventListener('click',()=>pad.classList.remove('sh'));
$$('.tr .chip')[1].addEventListener('click',()=>pad.classList.toggle('pen'));
$('#sl').addEventListener('pointerdown',e=>{const r=$('#sl').getBoundingClientRect();const f=e=>glass(Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)));f(e);
  const up=()=>{removeEventListener('pointermove',f);removeEventListener('pointerup',up)};addEventListener('pointermove',f);addEventListener('pointerup',up)});
// 自动演示
async function tip(t){$('#tip').textContent=t;$('#tip').classList.add('on')}
async function tap(el,hold=0){const r=el.getBoundingClientRect(),pr=pad.getBoundingClientRect(),t=$('#touch');
  t.style.left=(r.left+r.width/2-pr.left)+'px';t.style.top=(r.top+r.height/2-pr.top)+'px';t.classList.add('on');t.style.transform='scale(.85)';await wait(hold||180);t.style.transform='';t.classList.remove('on')}
async function auto(){
  await wait(900);
  tip('长按拆开下一页');const nx=$$('.pp')[2];tap(nx,1500);await unseal();await wait(400);
  tip('翻页');await tap(nx);go(2);await wait(1100);await tap($$('.pp')[1]);go(1);await wait(1000);await tap($$('.pp')[2]);go(2);await wait(1100);
  tip('点中间页全屏');await tap($$('.pp')[2]);pad.classList.add('fs');layout();await wait(1600);await tap($$('.pp')[2]);pad.classList.remove('fs');layout();await wait(1100);
  tip('笔尖一碰，手写工具出现');go(1);await wait(700);pad.classList.add('pen');await wait(600);
  $('#stroke').animate([{strokeDashoffset:420},{strokeDashoffset:0}],{duration:900,easing:'ease-in-out',fill:'forwards'});await wait(1500);pad.classList.remove('pen');await wait(700);
  tip('新线索到达');$('.cap2 i em').classList.add('pop');await wait(700);const ci=$$('.cap2 i')[1];await tap(ci);tab('cards',ci);await wait(450);
  $('#newcard').classList.remove('fly');await wait(500);$('#newcard').classList.add('glow');await wait(1300);$('.cap2 i em').classList.remove('pop');
  tip('主持人说话');const ti=$$('.cap2 i')[3];await tap(ti);tab('talk',ti);await wait(400);$('#host').classList.remove('off');await wait(600);$('#hostmsg').classList.remove('pre');await wait(1800);
  tip('设置 · 玻璃透明度');const bi=$$('.cap2 i')[0];await tap(bi);tab('reader',bi);await wait(500);await tap($$('.tr .chip')[3]);pad.classList.add('sh');await wait(800);
  for(const [a,b] of [[.62,.1],[.1,1],[1,.62]]){const t0=performance.now();await new Promise(r=>{const f=n=>{const k=Math.min(1,(n-t0)/1100);const e=k<.5?2*k*k:1-(-2*k+2)**2/2;glass(a+(b-a)*e);k<1?requestAnimationFrame(f):r()};requestAnimationFrame(f)})}
  await wait(500);pad.classList.remove('sh');await wait(900);$('#tip').classList.remove('on');$('#host').classList.add('off');await wait(600);window.__done=true}
document.fonts.ready.then(()=>{$$('.cap2 i')[0].classList.add('on');ind();layout();if(location.search.includes('auto'))auto()});
'''
open('motion.html', 'w', encoding='utf-8').write(HEAD.format(title='A 放映 动效', css=gen5.CSS + gen5.GLASS + MCSS) + HTML + f'<script>{JS}</script></body></html>')
print('ok')
