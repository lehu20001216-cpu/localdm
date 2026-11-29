# v5：方向 A · 放映定稿后的全页面稿。每屏左夜场右日场。麦克风降级：只在对话页输入框旁。
# 生成 a.html；截图见 HANDOFF。手册页一律用灰块占位，不用真图。
from common import ic, HEAD

CSS = '''
body{gap:28px}
.night{--cap:rgb(20 8 10/.84);--capline:rgb(217 178 111/.22);--scrim:rgb(8 3 4/.62);--ok:#8FBF8A}
.day{--cap:rgb(255 251 245/.92);--capline:rgb(142 43 51/.16);--scrim:rgb(60 30 20/.28);--ok:#4E7A4A}
.pair{display:flex;gap:20px;position:relative}
.pair>h3{position:absolute;left:0;top:-22px;color:#D9B26F;font:500 14px "Noto Sans SC";z-index:60}
.pair{margin-top:26px}
.disp{font-family:"ZCOOL XiaoWei",serif;letter-spacing:.1em;font-weight:400}
.btn{height:44px;padding:0 18px;border-radius:22px;border:1px solid var(--line);display:inline-flex;align-items:center;justify-content:center;gap:8px;font-size:15px;font-weight:500;background:var(--panel);color:var(--ink);white-space:nowrap}
.btn.p{background:var(--brass);color:var(--on);border-color:var(--brass)}.btn.g{background:transparent}.btn.s{height:34px;padding:0 12px;font-size:13px}
.btn.o{width:44px;padding:0}.btn.s.o{width:34px}
.btn.warn{color:#C9503F;border-color:#C9503F55}
/* 全局：左上座位+环节，右上工具，底部胶囊 */
.tl{position:absolute;left:20px;top:16px;display:flex;gap:8px;z-index:10}
.chip{height:36px;padding:0 14px 0 4px;border-radius:18px;background:var(--cap);border:1px solid var(--capline);backdrop-filter:blur(12px);display:flex;align-items:center;gap:8px;font-size:13px;color:var(--ink2)}
.chip.np{padding:0 14px}.chip b{width:28px;height:28px;border-radius:50%;background:var(--brass);color:var(--on);display:grid;place-items:center;font-size:14px}
.chip .sub{color:var(--ink3)}
.tr{position:absolute;right:20px;top:16px;display:flex;gap:8px;z-index:10}
.tr .chip{padding:0;width:36px;justify-content:center}
.host{position:absolute;left:50%;transform:translateX(-50%);top:16px;z-index:10}
.host .chip{padding:0 6px 0 14px}.host i{width:6px;height:6px;border-radius:50%;background:var(--brass);box-shadow:0 0 0 4px rgb(217 178 111/.25)}
.host u{text-decoration:none;height:26px;padding:0 10px;border-radius:13px;background:var(--high);color:var(--ink);display:flex;align-items:center;gap:4px;font-size:12px}
.cap2{position:absolute;left:50%;transform:translateX(-50%);bottom:18px;height:56px;display:flex;align-items:center;gap:2px;padding:0 6px;border-radius:28px;background:var(--cap);backdrop-filter:blur(14px);border:1px solid var(--capline);color:var(--ink3);z-index:10;box-shadow:0 10px 30px rgb(0 0 0/.25)}
.cap2 i{font-style:normal;height:44px;padding:0 14px;border-radius:22px;display:flex;align-items:center;gap:6px;font-size:14px;position:relative}
.cap2 i.on{background:var(--brass);color:var(--on);font-weight:500}
.cap2 i em{position:absolute;top:8px;right:8px;width:7px;height:7px;border-radius:50%;background:var(--brass)}
/* 阅读：原件整页居中 */
.page{position:absolute;top:0;left:50%;transform:translateX(-50%);height:820px;box-shadow:0 0 80px rgb(0 0 0/.5)}
.pgph{position:absolute;top:0;left:50%;transform:translateX(-50%);height:820px}
.edge{position:absolute;top:0;bottom:0;width:290px;display:flex;align-items:center;justify-content:center;color:var(--ink3);font-size:13px;gap:6px}
.prog{position:absolute;right:20px;bottom:30px;font-size:12px;color:var(--ink3);display:flex;align-items:center;gap:8px;z-index:10}
.prog s{display:block;width:120px;height:3px;border-radius:2px;background:var(--line);position:relative}.prog s::after{content:"";position:absolute;left:0;top:0;bottom:0;width:var(--w);background:var(--brass);border-radius:2px}
.sealed{position:absolute;top:0;left:50%;transform:translateX(-50%);height:820px;overflow:hidden}
.sealed img{height:820px;filter:blur(18px) brightness(.4)}
.ring{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:#fff;font-size:16px}
.ring .r{width:120px;height:120px;border-radius:50%;background:conic-gradient(#D9B26F 0 62%,rgb(255 255 255/.18) 62%);-webkit-mask:radial-gradient(circle,transparent 54px,#000 55px);position:relative}
.toast{position:absolute;left:50%;transform:translateX(-50%);z-index:20;height:40px;padding:0 18px;border-radius:20px;background:var(--ink);color:var(--bg);display:flex;align-items:center;gap:8px;font-size:14px;box-shadow:0 8px 24px rgb(0 0 0/.3)}
/* 笔工具：靠笔尖唤出的竖条 */
.pens{position:absolute;left:20px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:26px;background:var(--cap);border:1px solid var(--capline);backdrop-filter:blur(12px);z-index:10;color:var(--ink2)}
.pens i{font-style:normal;width:44px;height:44px;border-radius:22px;display:grid;place-items:center}
.pens i.on{background:var(--brass);color:var(--on)}
.pens hr{border:0;height:1px;background:var(--line);margin:4px 6px}
.pens .w{display:grid;place-items:center;width:44px;height:30px}.pens .w span{border-radius:50%;background:currentColor}
.ink1{position:absolute;z-index:5;pointer-events:none}
/* 侧边面板 */
.side{position:absolute;top:0;right:0;bottom:0;background:var(--panel);border-left:1px solid var(--line);z-index:15;display:flex;flex-direction:column;box-shadow:-20px 0 60px rgb(0 0 0/.25)}
.side .grip{position:absolute;left:-7px;top:50%;width:14px;height:64px;transform:translateY(-50%);border-radius:7px;background:var(--panel);border:1px solid var(--line);display:grid;place-items:center}
.side .grip::after{content:"";width:2px;height:28px;border-left:2px dotted var(--ink3)}
.side header{display:flex;align-items:center;gap:10px;padding:18px 20px 12px}.side header h2{font-size:22px;flex:1}
.tabs{display:flex;gap:4px;padding:3px;border-radius:20px;background:var(--high)}.tabs i{font-style:normal;height:30px;padding:0 12px;border-radius:15px;display:flex;align-items:center;font-size:13px;color:var(--ink2)}.tabs i.on{background:var(--panel);color:var(--ink);font-weight:500;box-shadow:0 1px 4px rgb(0 0 0/.15)}
.paper{flex:1;margin:0 20px 20px;border-radius:12px;border:1px solid var(--line);background:repeating-linear-gradient(180deg,transparent 0 35px,var(--line) 35px 36px),var(--glow);position:relative;overflow:hidden}
.note{margin:0 20px 10px;padding:12px 14px;border-radius:12px;background:var(--glow);border:1px solid var(--line);font-size:14px;line-height:1.6}
.note small{display:flex;justify-content:space-between;color:var(--ink3);font-size:12px;margin-bottom:2px}
.field{margin:0 20px 12px;height:96px;border-radius:12px;border:1px solid var(--brass);background:var(--glow);padding:12px 14px;font-size:14px;color:var(--ink3)}
/* 底部抽屉 / 弹窗 */
.dim{position:absolute;inset:0;background:var(--scrim);z-index:30}
.sheet{position:absolute;left:50%;transform:translateX(-50%);bottom:0;width:720px;border-radius:24px 24px 0 0;background:var(--panel);z-index:31;padding:10px 28px 28px;box-shadow:0 -20px 60px rgb(0 0 0/.35)}
.sheet .hdl{width:44px;height:5px;border-radius:3px;background:var(--line);margin:0 auto 14px}
.sheet h2{font-size:24px;margin-bottom:4px}.sheet .lead{font-size:13px;color:var(--ink3);margin-bottom:18px}
.row{display:flex;align-items:center;gap:12px;padding:14px 0;border-top:1px solid var(--line);font-size:15px}
.row .k{flex:1}.row .k small{display:block;font-size:12px;color:var(--ink3);margin-top:2px}
.seg{display:flex;gap:2px;padding:3px;border-radius:20px;background:var(--high)}.seg i{font-style:normal;height:34px;padding:0 14px;border-radius:17px;display:flex;align-items:center;font-size:13px;color:var(--ink2)}.seg i.on{background:var(--brass);color:var(--on);font-weight:500}
.dlg{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:440px;border-radius:22px;background:var(--panel);z-index:40;padding:26px;box-shadow:0 30px 80px rgb(0 0 0/.5);text-align:center}
.dlg h2{font-size:22px;margin-bottom:8px}.dlg p{font-size:14px;color:var(--ink2);line-height:1.6;margin-bottom:22px}.dlg .bt{display:flex;gap:10px;justify-content:center}.dlg .bt .btn{flex:1}
/* 线索墙 */
.title{position:absolute;top:70px;left:0;right:0;text-align:center}.title h1{font-size:30px}.title p{font-size:13px;color:var(--ink3);margin-top:4px}
.grp{position:absolute;top:136px;left:0;right:0;display:flex;justify-content:center;gap:6px}
.grp i{font-style:normal;height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--line);font-size:13px;color:var(--ink2);display:flex;align-items:center;gap:6px}.grp i b{font-weight:500;color:var(--ink3)}
.grp i.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}.grp i.on b{color:var(--bg);opacity:.6}.grp i.pause{border-style:dashed;color:var(--ink3)}
.wall{position:absolute;left:0;right:0;top:200px;display:flex;align-items:center;justify-content:center;gap:18px}
.wall figure{position:relative}.wall img{display:block;height:170px;border-radius:6px;box-shadow:0 10px 24px rgb(0 0 0/.35)}
.wall .big img{height:340px;outline:2px solid var(--brass);outline-offset:6px}.wall .seen img{opacity:.42}
.wall figure em{position:absolute;top:-10px;right:-10px;height:22px;padding:0 8px;border-radius:11px;background:var(--brass);color:var(--on);font:500 12px/22px "Noto Sans SC"}
.wall figure u{position:absolute;bottom:6px;right:6px;width:22px;height:22px;border-radius:50%;background:rgb(0 0 0/.55);color:#fff;display:grid;place-items:center;text-decoration:none}
.bar{position:absolute;left:50%;transform:translateX(-50%);bottom:94px;width:820px;display:flex;align-items:center;gap:10px;padding:14px 16px 14px 22px;border-radius:18px;border:1px solid var(--line);background:var(--panel)}
.bar .d{flex:1}.bar .d b{font-size:17px;font-weight:500}.bar .d small{display:block;font-size:13px;color:var(--ink3);margin-top:2px}
.empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;color:var(--ink3);font-size:15px;padding-bottom:60px}
.empty .stk{width:150px;height:200px;position:relative}.empty .stk span{position:absolute;inset:0;border-radius:10px;border:1.5px dashed var(--line)}
.empty h2{font-size:26px;color:var(--ink)}
/* 对话 */
.talk{position:absolute;left:0;right:0;top:70px;bottom:170px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:18px;padding:0 160px}
.msg{width:100%;font-size:17px;line-height:1.65;color:var(--ink2)}.msg em{font-style:normal;font-size:12px;letter-spacing:.1em;color:var(--ink3);display:block;margin-bottom:2px}
.msg.me{text-align:right}.msg.me span{display:inline-block;background:var(--high);color:var(--ink);padding:10px 16px;border-radius:18px 18px 4px 18px;text-align:left}
.msg.hm{font-size:26px;color:var(--ink);line-height:1.6}.msg.hm em{color:var(--brass)}
.div{width:100%;display:flex;align-items:center;gap:12px;color:var(--ink3);font-size:12px;letter-spacing:.2em}.div::before,.div::after{content:"";flex:1;height:1px;background:var(--line)}
.input{position:absolute;left:50%;transform:translateX(-50%);bottom:94px;width:860px;display:flex;align-items:center;gap:8px}
.input .f{flex:1;height:52px;border-radius:26px;border:1px solid var(--line);background:var(--panel);display:flex;align-items:center;padding:0 20px;font-size:15px;color:var(--ink3)}
.queue{position:absolute;right:20px;top:64px;width:220px;padding:12px;border-radius:16px;background:var(--panel);border:1px solid var(--line);z-index:9;font-size:13px}
.queue h4{font-size:12px;letter-spacing:.15em;color:var(--ink3);font-weight:500;margin-bottom:8px;display:flex;justify-content:space-between}
.queue p{display:flex;align-items:center;gap:8px;height:34px;padding:0 8px;border-radius:10px;color:var(--ink2)}.queue p.now{background:var(--high);color:var(--ink);font-weight:500}.queue p b{width:22px;height:22px;border-radius:50%;background:var(--line);display:grid;place-items:center;font-size:12px}.queue p.now b{background:var(--brass);color:var(--on)}
.queue .adm{display:flex;gap:6px;margin-top:8px}.queue .adm .btn{flex:1}
/* 环节面板 */
.steps{display:flex;gap:4px;margin:6px 0 18px}.steps i{flex:1;height:6px;border-radius:3px;background:var(--line)}.steps i.d{background:var(--brass);opacity:.5}.steps i.on{background:var(--brass)}
.vote{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}
.vote i{font-style:normal;height:56px;border-radius:14px;border:1px solid var(--line);display:flex;align-items:center;gap:10px;padding:0 14px;font-size:15px}.vote i b{width:30px;height:30px;border-radius:50%;background:var(--high);display:grid;place-items:center;font-size:13px}
.vote i.on{border:2px solid var(--brass);background:var(--glow)}.vote i.on b{background:var(--brass);color:var(--on)}
.adm8{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:12px}.adm8 .btn{height:64px;flex-direction:column;gap:4px;border-radius:16px;font-size:13px}
/* 遮屏 / 断线 / 连接 */
.cover{position:absolute;inset:0;background:#000;display:flex;align-items:center;justify-content:center;color:#3a3a3a;font-size:14px;z-index:50}
.banner{position:absolute;left:50%;transform:translateX(-50%);top:16px;z-index:20;height:44px;padding:0 6px 0 16px;border-radius:22px;background:#B8462F;color:#fff;display:flex;align-items:center;gap:10px;font-size:14px;box-shadow:0 10px 30px rgb(0 0 0/.35)}
.banner .btn{height:32px;font-size:13px;padding:0 12px;background:rgb(255 255 255/.18);border:0;color:#fff}
.prep{position:absolute;left:50%;transform:translateX(-50%);top:16px;z-index:20;width:360px;padding:10px 16px;border-radius:16px;background:var(--cap);border:1px solid var(--capline);backdrop-filter:blur(12px);font-size:13px;color:var(--ink2)}
.prep s{display:block;height:4px;margin-top:8px;border-radius:2px;background:var(--line);position:relative}.prep s::after{content:"";position:absolute;inset:0 auto 0 0;width:64%;background:var(--brass);border-radius:2px}
.conn{position:absolute;inset:0;display:grid;grid-template-columns:1fr 1fr;align-items:center;padding:0 80px;gap:60px}
.cam{aspect-ratio:1;border-radius:28px;background:#0d0d0d;position:relative;overflow:hidden;display:grid;place-items:center}
.cam::before{content:"";position:absolute;inset:18%;border-radius:18px;box-shadow:0 0 0 999px rgb(0 0 0/.45)}
.cam .cn{position:absolute;width:44px;height:44px;border:4px solid #D9B26F}
.cam .off{color:#9A8274;font-size:15px;text-align:center;line-height:1.8;z-index:2}
.conn h1{font-size:40px;margin-bottom:10px}.conn .lead{font-size:15px;color:var(--ink3);margin-bottom:30px;line-height:1.7}
.addr{height:56px;border-radius:16px;border:1px solid var(--line);background:var(--panel);display:flex;align-items:center;padding:0 6px 0 20px;font-size:17px;gap:10px;font-variant-numeric:tabular-nums}
.addr span{flex:1;color:var(--ink)}
'''

CSS += '.sl{position:relative;width:260px;height:28px}.sl s{position:absolute;left:0;right:0;top:12px;height:4px;border-radius:2px;background:linear-gradient(90deg,var(--brass) var(--v),var(--line) var(--v))}.sl b{position:absolute;top:2px;width:24px;height:24px;margin-left:-12px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgb(0 0 0/.3),inset 0 1px 0 #fff}'
def seat(phase=True):
    p = '<span class="chip np">第三环 · 第一轮搜证 <span class="sub">3 / 7</span></span>' if phase else ''
    return f'<div class="tl"><span class="chip"><b>3</b>角色三</span>{p}</div>'
def tools(*k): return '<div class="tr">' + ''.join(f'<span class="chip">{ic(x,16)}</span>' for x in k) + '</div>'
def host(): return f'<div class="host"><span class="chip"><i></i>主持人正在说<u>{ic("stop",12)}停止</u></span></div>'
def cap(on, new=True, left='50%'):
    it = [('book','角色本'),('cards','线索'),('manual','手册'),('chat','对话')]
    h = ''.join(f'<i class="{"on" if t==on else ""}">{ic(k,18)}{t}{"<em></em>" if t=="线索" and new and on!="线索" else ""}</i>' for k,t in it)
    return f'<div class="cap2" style="left:{left}">{h}</div>'
def pg(cls='aged', red=True):
    r = '<span class="red" style="left:20%;top:38%;width:30%"></span><span class="red" style="left:44%;top:61%;width:22%"></span>' if red else ''
    return f'<div class="pg {cls}" style="height:100%"><span class="hd"></span><span class="tx"></span>{r}</div>'
def page(src='real/page2.jpg'): return f'<img class="page orig" src="{src}">'
def prog(n, N): return f'<div class="prog">{n} / {N}<s style="--w:{n*100//N}%"></s></div>'

def AMB(src): return f'<img class="amb" src="{src}">'
S = []  # (标题, 内容)
S.append(('01 角色本 · 阅读', page() + seat() + tools('note','draft','hide','set') +
  '<div class="edge" style="left:0">‹ 第 1 页</div><div class="edge" style="right:0">长按拆第 3 页 ›</div>' + prog(2,15) + cap('角色本')))
S.append(('02 角色本 · 拆封中 + 跳页提示', '<div class="sealed"><img src="real/page2.jpg"><div class="ring"><div class="r"></div>继续按住，拆开第 3 页</div></div>' + seat() + tools('note','draft','hide','set') +
  '<div class="toast" style="top:70px">先拆第 3 页</div>' + prog(2,15) + cap('角色本')))
PENS = (f'<div class="pens"><i class="on">{ic("pen",20)}</i><i>{ic("hl",20)}</i><i>{ic("eraser",20)}</i><hr>'
  '<span class="w"><span style="width:4px;height:4px"></span></span><span class="w" style="color:var(--brass)"><span style="width:8px;height:8px"></span></span><span class="w"><span style="width:13px;height:13px"></span></span><hr>'
  f'<i>{ic("undo",20)}</i><i>{ic("redo",20)}</i><i>{ic("trash",20)}</i></div>')
INK = '<svg class="ink1" style="left:420px;top:300px" width="300" height="160"><path d="M10 120 C60 100 100 130 150 110 S250 100 290 118" stroke="#C0392B" stroke-width="3" fill="none" stroke-linecap="round"/><rect x="30" y="20" width="220" height="18" rx="4" fill="#F4D03F" opacity=".45"/></svg>'
S.append(('03 角色本 · 笔尖一碰，手写工具出现', page() + INK + seat() + tools('note','draft','hide','set') + PENS + prog(2,15) + cap('角色本')))
S.append(('04 角色本 · 全屏（控件全收起，轻点一下回来）', page()))
S.append(('05 草稿 · 右侧面板，可拖宽，只用笔', '<img class="page orig" src="real/page2.jpg" style="left:330px">' + seat(False) +
  '<div class="side" style="width:460px"><span class="grip"></span><header><h2 class="disp">草稿</h2><div class="tabs"><i class="on">第 1 张</i><i>第 2 张</i><i>＋</i></div></header>'
  '<div class="paper"><svg width="420" height="560" style="position:absolute;inset:0"><g stroke="var(--ink)" stroke-width="2.2" fill="none" stroke-linecap="round"><path d="M40 60 h90 v50 h-90z M190 60 h90 v50 h-90z M130 85 h60"/><path d="M85 110 v60 M235 110 v60"/><circle cx="85" cy="200" r="28"/><path d="M40 300 c40-20 80 20 120 0 s80-20 120 0"/><path d="M60 380 l40 40 l80-80"/></g></svg></div></div>' + cap('角色本', left='360px')))
S.append(('06 笔记本 · 按页记', page() + seat(False) +
  '<div class="side" style="width:380px"><header><h2 class="disp">笔记</h2><span class="btn s o g">' + ic('x',16) + '</span></header>'
  '<div class="field">在第 2 页记一条…</div>'
  '<div class="note"><small><span>第 2 页</span><span>' + ic('trash',14) + '</span></small>时间线对不上：他说九点在前院，可前面写的是八点半就离开了。</div>'
  '<div class="note"><small><span>第 1 页</span><span>' + ic('trash',14) + '</span></small>问 2 号那封信是谁先拿到的。</div>'
  '<div class="note"><small><span>第 1 页</span><span>' + ic('trash',14) + '</span></small>北厢房的钥匙在谁手里？</div></div>' + cap('角色本', left='400px')))
S.append(('07 阅读设置', page() + seat() + tools('note','draft','hide','set') + '<div class="dim"></div><div class="sheet"><div class="hdl"></div><h2 class="disp">阅读设置</h2><p class="lead">只影响这台平板</p>'
  '<div class="row"><div class="k">原稿夜读<small>白纸太亮时用</small></div><div class="seg"><i>原样</i><i class="on">压暗</i><i>反白</i></div></div>'
  '<div class="row"><div class="k">界面</div><div class="seg"><i class="on">深色</i><i>浅色</i><i>跟随系统</i></div></div>'
  '<div class="row"><div class="k">玻璃<small>导航、抽屉、按钮的质感</small></div><div class="seg"><i>清透</i><i class="on">常规</i><i>实色</i></div></div>'
  '<div class="row"><div class="k">透明度</div><div class="sl"><s style="--v:62%"></s><b style="left:62%"></b></div><span style="width:40px;text-align:right;font-size:13px;color:var(--ink3)">62%</span></div>'
  '<div class="row"><div class="k">离线阅读<small>已存 38 / 52 页 · 断网也能翻</small></div><span class="btn s g">准备全部</span><span class="btn s g">清理本局缓存</span></div></div>'))
def mpg(h, cls, op=1):
    return f'<div style="height:{h}px;width:{round(h*.68)}px;opacity:{op}">{pg(cls, False)}</div>'
S.append(('08 手册 · 三页并排，两本随时切换（点中间页全屏）', seat() + tools('note','draft','hide','set') +
  '<div style="position:absolute;left:50%;transform:translateX(-50%);top:16px;z-index:10"><div class="seg"><i class="on">流程手册</i><i>真相复盘</i></div></div>'
  '<div class="trio">' + mpg(400,'white',.5) + mpg(620,'white') + mpg(400,'white',.5) + '</div>'
  '<div class="pno">4 / 22</div>' + cap('手册')))
WALL = ('<figure class="seen"><img class="orig" src="real/card1.jpg"><u>' + ic('check',12) + '</u></figure><figure><img class="orig" src="real/card4.jpg"></figure>'
  '<figure class="big"><img class="orig" src="real/card10.jpg"><em>新</em></figure><figure><img class="orig" src="real/card11.jpg"><em>新</em></figure><figure><img class="orig" src="real/card12.jpg"></figure>')
GRP = '<div class="grp"><i>全部 <b>14</b></i><i>人物回忆 <b>4</b></i><i>随身物品 <b>3</b></i><i class="on">调查地点 <b>7</b></i><i class="pause">第二轮 · 暂停分发</i></div>'
S.append(('09 线索 · 海报墙', AMB('real/card10.jpg') + seat() + tools('note','draft','hide','set') + host() + '<div class="title"><h1 class="disp">线索</h1><p>新到 2 · 已看过 6</p></div>' + GRP + f'<div class="wall">{WALL}</div>'
  f'<div class="bar"><div class="d"><b>调查地点 · 第 1 张</b><small>刚发到 · 左右滑换一张</small></div><span class="btn g">{ic("check",16)}已看过</span><span class="btn g">{ic("zoom",16)}放大</span><span class="btn p">{ic("flip",16)}翻到背面</span></div>' + cap('线索')))
S.append(('10 线索 · 放大看 + 没有背面提示', '<img class="orig" src="real/card10.jpg" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(1);width:1060px;border-radius:10px;box-shadow:0 30px 80px rgb(0 0 0/.5)">'
  + f'<div class="tr"><span class="chip">{ic("x",16)}</span></div><div class="toast" style="bottom:40px">这张卡没有背面</div>'))
S.append(('11 线索 · 空 + 首次进局准备卡片', seat() + tools('note','draft','hide','set') + '<div class="prep">正在准备线索卡 9 / 14<s></s></div>'
  '<div class="empty"><div class="stk"><span style="transform:rotate(-8deg)"></span><span style="transform:rotate(4deg)"></span><span></span></div><h2 class="disp">还没有线索卡</h2>等主持人发放</div>' + cap('线索', False)))
QUEUE = '<div class="queue"><h4>发言队列<span>3 人</span></h4><p class="now"><b>2</b>角色二 · 正在说</p><p><b>3</b>我</p><p><b>5</b>角色五</p>{adm}</div>'
TALK = ('<div class="talk"><div class="div">第三环 · 第一轮搜证</div><div class="msg"><em>2 号</em>我想先搜前院。</div>'
  '<div class="msg me"><em>我</em><span>北厢房那把锁是新换的吗？</span></div>'
  '<div class="msg hm"><em>主持人</em>可以，前院的线索卡已经发到你们手里。下一位想去哪里？</div></div>')
def inp(extra=''):
    return f'<div class="input">{extra}<div class="f">对大家说…</div><span class="btn o" title="按住说话">{ic("mic",20)}</span><span class="btn p o">{ic("send",18)}</span></div>'
S.append(('12 对话 · 玩家（麦克风只在这里，和发送一样大）', seat() + host() + QUEUE.format(adm='') + TALK + inp(f'<span class="btn">{ic("hand",18)}放下手</span>') + cap('对话')))
S.append(('13 对话 · 管理员', seat() + host() + QUEUE.format(adm=f'<div class="adm"><span class="btn s">{ic("skip",14)}跳过</span><span class="btn s warn">清空</span></div>') + TALK +
  inp(f'<div class="seg"><i>本人</i><i class="on">全体</i></div>') + cap('对话')))
STEPS = '<div class="steps">' + '<i class="d"></i>'*2 + '<i class="on"></i>' + '<i></i>'*4 + '</div>'
S.append(('14 环节面板 · 玩家（点左上环节打开）', page() + seat() + tools('note','draft','hide','set') + '<div class="dim"></div><div class="sheet"><div class="hdl"></div>'
  '<h2 class="disp">第三环 · 第一轮搜证</h2><p class="lead">3 / 7 · 已发材料 2 份</p>' + STEPS +
  '<div class="row" style="border:0;padding-bottom:0"><div class="k">匿名投票：谁最可疑<small>已投 4 / 6 · 结果全部投完才公开</small></div></div>'
  '<div class="vote"><i><b>1</b>角色一</i><i class="on"><b>2</b>角色二</i><i><b>4</b>角色四</i><i><b>5</b>角色五</i><i><b>6</b>角色六</i><i><b>—</b>弃票</i></div>'
  '<div style="display:flex;justify-content:flex-end"><span class="btn p">提交</span></div></div>'))
A8 = [('next','下一环节'),('cards','发材料'),('reveal','公开真相'),('back','退回上一环节'),('vote','结束推进 · 复盘'),('pause','暂停'),('restart','重新开始'),('swap','切换剧本')]
S.append(('15 环节面板 · 管理员 + 二次确认', page() + seat() + '<div class="dim"></div><div class="sheet"><div class="hdl"></div>'
  '<h2 class="disp">第三环 · 第一轮搜证</h2><p class="lead">3 / 7 · 已发材料 2 份 · 你是管理员</p>' + STEPS +
  '<div class="adm8">' + ''.join(f'<span class="btn{" p" if i==0 else ""}{" warn" if i>=6 else ""}">{ic(k,20)}{t}</span>' for i,(k,t) in enumerate(A8)) + '</div></div>'
  '<div class="dim" style="z-index:35"></div><div class="dlg"><h2>进入下一环节？</h2><p>第四环 · 集中讨论。所有平板会同时切过去。</p><div class="bt"><span class="btn g">取消</span><span class="btn p">进入</span></div></div>'))
S.append(('16 我的座位（点左上角色打开）', page() + seat() + '<div class="dim"></div><div class="sheet"><div class="hdl"></div>'
  '<div style="display:flex;gap:18px;align-items:center;margin-bottom:6px"><div class="pt-art a3" style="width:84px"><span class="sil"></span></div><div><h2 class="disp">角色三</h2><p class="lead" style="margin:0">演示剧本 · 3 号座</p></div></div>'
  '<div class="row"><div class="k">连在<small>客厅电脑 · 192.168.1.20</small></div><span class="btn s g">换电脑</span></div>'
  f'<div class="row"><div class="k">角色本 PDF<small>全部 15 页</small></div><span class="btn s g">{ic("pdf",14)}导出</span></div>'
  '<div class="row"><div class="k">退出这个角色<small>回到选角，别人可以选它</small></div><span class="btn s warn">退出重选</span></div></div>'))
S.append(('17 遮住屏幕（防偷看，轻点两下回来）', '<div class="cover">轻点两下回来</div>'))
S.append(('18 断线 · 只能读已下载的', page() + seat() + f'<div class="banner">{ic("off",16)}正在重连，只能读已下载的内容<span class="btn">重试</span><span class="btn">重新扫码</span></div>' + prog(2,15) + cap('角色本')))
def conn(off):
    cam = ('<div class="cam"><div class="off">相机不可用<br><small>到系统设置里允许相机，或在右边手动输入</small></div></div>' if off else
      '<div class="cam"><span class="cn" style="left:18%;top:18%;border-width:4px 0 0 4px;border-radius:14px 0 0 0"></span><span class="cn" style="right:18%;top:18%;border-width:4px 4px 0 0;border-radius:0 14px 0 0"></span><span class="cn" style="left:18%;bottom:18%;border-width:0 0 4px 4px;border-radius:0 0 0 14px"></span><span class="cn" style="right:18%;bottom:18%;border-width:0 4px 4px 0;border-radius:0 0 14px 0"></span></div>')
    return (f'<div class="conn">{cam}<div><h1 class="disp">连上主持电脑</h1><p class="lead">扫电脑屏幕上的二维码。<br>扫不了就输地址。</p>'
      f'<div class="addr"><span>192.168.1.20:5180</span><span class="btn p">连接</span></div></div></div>')
S.append(('19 连接 · 扫码', conn(False)))
S.append(('20 连接 · 相机不可用', conn(True)))

CSS += '''
.trio{position:absolute;left:0;right:0;top:60px;height:640px;display:flex;align-items:center;justify-content:center;gap:44px}
.trio img,.trio .lk{display:block;border-radius:3px}
.trio .c{height:620px;box-shadow:0 24px 60px rgb(0 0 0/.45)}
.trio .sd{height:400px;opacity:.5;box-shadow:0 12px 30px rgb(0 0 0/.35)}
.trio .lk{position:relative;height:400px;overflow:hidden;box-shadow:0 12px 30px rgb(0 0 0/.35)}
.trio .lk img{height:400px;filter:blur(10px) brightness(.45)}
.trio .lk div{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#fff;font-size:13px}
.pno{position:absolute;left:0;right:0;top:712px;text-align:center;font-size:13px;color:var(--ink3);letter-spacing:.1em}
'''
S.append(('21 角色本 · 当前页居中放大，前后页缩小在两侧（01 改版）', AMB('real/page2.jpg') + seat() + tools('note','draft','hide','set') +
  '<div class="trio"><img class="sd orig" src="real/page1.jpg"><img class="c orig" src="real/page2.jpg">'
  f'<div class="lk"><img src="real/page1.jpg"><div>{ic("seal",24)}长按拆开第 3 页</div></div></div>'
  '<div class="pno">2 / 15</div>' + cap('角色本')))
GLASS = '''
/* 玻璃层：iOS 26 液态玻璃的近似——底下有颜色可透、强模糊+提饱和、上缘高光、内外双层阴影 */
.ipad::before{content:"";position:absolute;inset:-10%;z-index:0;pointer-events:none;filter:blur(60px);
 background:radial-gradient(40% 35% at 18% 30%,var(--blobA),transparent 70%),radial-gradient(45% 40% at 85% 75%,var(--blobB),transparent 70%),radial-gradient(30% 30% at 60% 10%,var(--blobC),transparent 70%)}
.night{--blobA:rgb(140 40 55/.55);--blobB:rgb(217 178 111/.28);--blobC:rgb(90 30 60/.5);
 --gl:linear-gradient(180deg,rgb(255 255 255/.13),rgb(255 255 255/.04));--glb:rgb(255 255 255/.16);--hi:rgb(255 255 255/.32);--gsh:0 14px 28px rgb(0 0 0/.22)}
.day{--blobA:rgb(214 150 140/.45);--blobB:rgb(217 178 111/.4);--blobC:rgb(190 120 130/.35);
 --gl:linear-gradient(180deg,rgb(255 255 255/.62),rgb(255 255 255/.34));--glb:rgb(255 255 255/.75);--hi:rgb(255 255 255/.95);--gsh:0 14px 28px rgb(0 0 0/.08)}
.amb{display:block!important;position:absolute;inset:-20%;width:140%;height:140%;object-fit:cover;filter:blur(70px) saturate(1.3);opacity:.2;mix-blend-mode:screen;z-index:0;pointer-events:none}
.day .amb{opacity:.28;mix-blend-mode:multiply}
.cap2{color:var(--ink2)!important}
.chip,.cap2,.pens,.seg,.queue,.bar,.toast,.prep,.sheet,.dlg,.side,.tr .chip{
 background:var(--gl)!important;backdrop-filter:blur(28px) saturate(1.8);-webkit-backdrop-filter:blur(28px) saturate(1.8);
 border:1px solid var(--glb)!important;box-shadow:inset 0 1px 0 var(--hi),inset 0 -1px 0 rgb(255 255 255/.05),var(--gsh)!important}
.cap2{height:62px;padding:0 7px;border-radius:31px}
.cap2 i.on,.seg i.on,.btn.p{background:linear-gradient(180deg,color-mix(in srgb,var(--brass) 80%,#fff),var(--brass))!important;box-shadow:inset 0 1px 0 rgb(255 255 255/.45),0 4px 14px color-mix(in srgb,var(--brass) 45%,transparent)}
.chip b{box-shadow:inset 0 1px 0 rgb(255 255 255/.45)}
.btn:not(.p){background:var(--gl);border-color:var(--glb);box-shadow:inset 0 1px 0 var(--hi);backdrop-filter:blur(16px)}
.sheet{border-bottom:0!important}.side{border-radius:24px 0 0 24px}
.dim{backdrop-filter:blur(6px)}
.input .f{background:var(--gl);border-color:var(--glb);box-shadow:inset 0 1px 0 var(--hi);backdrop-filter:blur(20px)}
.trio .c{box-shadow:0 30px 70px rgb(0 0 0/.5),0 0 0 1px rgb(255 255 255/.08)}
'''
body = ''.join(f'<div class="pair"><h3>{t}</h3><section class="ipad night">{c}</section><section class="ipad day">{c}</section></div>' for t, c in S)
CSS += '.amb{display:none}'
open('a.html', 'w', encoding='utf-8').write(HEAD.format(title='A 放映 全页面', css=CSS) + body + '</body></html>')
open('a-glass.html', 'w', encoding='utf-8').write(HEAD.format(title='A 放映 玻璃', css=CSS+GLASS) + body + '</body></html>')
print(len(S), 'screens')
