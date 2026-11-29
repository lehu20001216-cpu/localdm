# v4：保留 v2 方向一第三屏（海报墙选角）作开场；三个新方向都用「原件做主角、控件按需出现」。
from common import ic, HEAD
CSS = '''
.cap{position:absolute}
.hint{position:absolute;z-index:20;font-size:12px;color:#D9B26F;background:rgb(0 0 0/.72);border:1px dashed #D9B26F;border-radius:8px;padding:3px 8px}
.btn{height:44px;padding:0 18px;border-radius:22px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;gap:8px;font-size:15px;font-weight:500;background:var(--panel);color:var(--ink)}
.btn.p{background:var(--brass);color:var(--on);border-color:var(--brass)}.btn.g{background:transparent}
.disp{font-family:"ZCOOL XiaoWei",serif;letter-spacing:.1em;font-weight:400}
/* ===== 方向 A · 放映 ===== */
.a-page{position:absolute;top:0;bottom:0;left:50%;transform:translateX(-50%);height:820px;box-shadow:0 0 80px rgb(0 0 0/.6)}
.a-edge{position:absolute;top:0;bottom:0;width:300px;display:flex;align-items:center;justify-content:center;color:var(--ink3);font-size:13px}
.a-sub{position:absolute;left:50%;transform:translateX(-50%);bottom:112px;max-width:760px;text-align:center;font-size:22px;color:#fff;text-shadow:0 2px 10px #000,0 0 2px #000;line-height:1.5}
.a-sub small{display:block;font:500 12px "Noto Sans SC";letter-spacing:.2em;color:#E8C88A;margin-bottom:4px}
.a-cap{position:absolute;left:50%;transform:translateX(-50%);bottom:24px;height:64px;display:flex;align-items:center;gap:4px;padding:0 8px;border-radius:32px;background:rgb(20 8 10/.82);backdrop-filter:blur(14px);border:1px solid rgb(217 178 111/.25);color:#CDB9A8}
.a-cap i{font-style:normal;height:48px;min-width:48px;padding:0 12px;border-radius:24px;display:flex;align-items:center;justify-content:center;gap:6px;font-size:14px}
.a-cap i.on{background:rgb(217 178 111/.16);color:#F6EBDD}
.a-cap .mic{width:56px;height:56px;border-radius:50%;background:#D9B26F;color:#2A1405;display:grid;place-items:center;margin:0 6px}
.a-cap .dot{width:7px;height:7px;border-radius:50%;background:#D9B26F;margin-left:-4px;margin-top:-14px}
.a-corner{position:absolute;top:18px;display:flex;align-items:center;gap:10px;font-size:13px;color:var(--ink2)}
.a-corner b{width:34px;height:34px;border-radius:50%;background:var(--brass);color:var(--on);display:grid;place-items:center;font-size:15px}
.a-wall{position:absolute;left:0;right:0;top:110px;display:flex;align-items:flex-end;justify-content:center;gap:16px}
.a-wall img{height:150px;border-radius:6px;opacity:.75;box-shadow:0 10px 24px rgb(0 0 0/.4)}
.a-wall img.big{height:330px;opacity:1;outline:2px solid var(--brass);outline-offset:6px}
.a-wall img.seen{opacity:.4}
.a-title{position:absolute;top:30px;left:0;right:0;text-align:center}
.a-title h1{font-size:30px}.a-title p{font-size:13px;color:var(--ink3);margin-top:4px}
.a-bar{position:absolute;left:40px;right:40px;bottom:110px;display:flex;align-items:center;gap:16px;padding:16px 20px;border-radius:18px;border:1px solid var(--line);background:var(--panel)}
.a-bar .d{flex:1}.a-bar .d b{font-size:18px}.a-bar .d small{display:block;font-size:13px;color:var(--ink3);margin-top:2px}
.a-grp{position:absolute;top:470px;left:0;right:0;display:flex;justify-content:center;gap:28px;font-size:14px;color:var(--ink3)}.a-grp b{color:var(--ink);font-weight:500}.a-grp .on{color:var(--brass)}
.a-talk{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;padding-bottom:120px}
.a-talk .old{font-size:15px;color:var(--ink3)}.a-talk .old em{font-style:normal;color:var(--brass);margin-right:10px}
.a-talk .now{font-size:34px;max-width:880px;text-align:center;line-height:1.55}.a-talk .now span{opacity:.35}
.a-q{position:absolute;top:22px;right:24px;display:flex;gap:6px;align-items:center;font-size:13px;color:var(--ink3)}
.a-q u{text-decoration:none;height:30px;padding:0 10px;border-radius:15px;border:1px solid var(--line);display:flex;align-items:center;gap:6px;color:var(--ink2)}.a-q u.now{border-color:var(--brass);color:var(--brass)}
.a-in{position:absolute;left:50%;transform:translateX(-50%);bottom:110px;width:640px;height:52px;border-radius:26px;border:1px solid var(--line);background:var(--panel);display:flex;align-items:center;padding:0 8px 0 20px;font-size:15px;color:var(--ink3);gap:8px}
/* ===== 方向 B · 画册（双页铺满） ===== */
.b-spread{position:absolute;top:0;bottom:0;left:0;right:0;display:flex;justify-content:center;align-items:center;gap:0}
.b-spread img{height:780px;display:block}
.b-spread .gut{width:2px;height:780px;background:linear-gradient(rgb(0 0 0/.0),rgb(0 0 0/.35),rgb(0 0 0/0))}
.b-sealed{position:relative;height:780px;width:530px;overflow:hidden}.b-sealed img{filter:blur(16px) brightness(.45)}
.b-seal{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#fff;font-size:15px}
.b-seal .r{width:110px;height:110px;border-radius:50%;border:2px solid rgb(255 255 255/.35);background:conic-gradient(#D9B26F 0 40%,transparent 40%);-webkit-mask:radial-gradient(circle,transparent 50px,#000 51px)}
.b-tab{position:absolute;top:0;bottom:0;right:0;width:56px;display:flex;flex-direction:column;justify-content:center;gap:2px;z-index:5}
.b-tab i{font-style:normal;writing-mode:vertical-rl;letter-spacing:.3em;padding:14px 0;border-radius:10px 0 0 10px;background:rgb(20 8 10/.78);color:#CDB9A8;font-size:14px;text-align:center;position:relative}
.b-tab i.on{background:#D9B26F;color:#2A1405;font-weight:700}
.b-tab i em{position:absolute;top:6px;left:6px;width:7px;height:7px;border-radius:50%;background:#D9B26F}
.b-mic{position:absolute;left:24px;bottom:24px;width:76px;height:76px;border-radius:50%;background:#D9B26F;color:#2A1405;display:grid;place-items:center;box-shadow:0 0 0 8px rgb(217 178 111/.2),0 10px 26px rgb(0 0 0/.5);z-index:5}
.b-host{position:absolute;left:116px;bottom:30px;max-width:520px;padding:12px 16px;border-radius:16px 16px 16px 4px;background:rgb(20 8 10/.86);color:#F6EBDD;font-size:15px;line-height:1.6;z-index:5}
.b-host small{display:block;font-size:12px;color:#D9B26F}
.b-pg{position:absolute;top:16px;left:24px;font-size:13px;color:#fff;background:rgb(0 0 0/.5);border-radius:12px;padding:3px 10px;z-index:5}
.b-cards{position:absolute;inset:0 56px 0 0;padding:30px 36px;display:grid;grid-template-columns:repeat(3,1fr);gap:22px;align-content:start}
.b-cards figure{display:flex;flex-direction:column;gap:6px}.b-cards img{width:100%;border-radius:6px;box-shadow:0 10px 22px rgb(0 0 0/.25)}
.b-cards figcaption{font-size:13px;color:var(--ink3);display:flex;justify-content:space-between}.b-cards .new img{outline:2px solid var(--brass);outline-offset:3px}.b-cards .seen img{opacity:.5}
.b-h{grid-column:1/-1;display:flex;align-items:baseline;gap:14px}.b-h h2{font-size:26px}.b-h span{font-size:13px;color:var(--ink3)}
.b-h .chips{margin-left:auto;display:flex;gap:6px}.b-h .chips i{font-style:normal;height:32px;padding:0 12px;border-radius:16px;border:1px solid var(--line);font-size:13px;display:flex;align-items:center;color:var(--ink2)}.b-h .chips i.on{background:var(--ink);color:var(--bg)}
/* ===== 方向 C · 胶片 ===== */
.c-stage{position:absolute;top:0;left:0;right:0;bottom:120px;display:flex;justify-content:center;align-items:flex-start;overflow:hidden}
.c-stage>img{width:720px;margin-top:-40px;box-shadow:0 20px 50px rgb(0 0 0/.5)}
.c-film{position:absolute;left:0;right:0;bottom:0;height:120px;background:#0B0405;border-top:1px solid #3A1820;display:flex;align-items:center;gap:10px;padding:0 18px;
 background-image:repeating-linear-gradient(90deg,#2a1a1c 0 10px,transparent 10px 22px),repeating-linear-gradient(90deg,#2a1a1c 0 10px,transparent 10px 22px);background-size:100% 6px,100% 6px;background-position:0 6px,0 108px;background-repeat:no-repeat}
.c-film .lab{color:#9A8274;font-size:12px;writing-mode:vertical-rl;letter-spacing:.3em}
.c-film img{height:78px;border-radius:3px;opacity:.7}.c-film img.on{opacity:1;outline:2px solid #D9B26F;outline-offset:2px}
.c-film .lk{height:78px;width:53px;border-radius:3px;border:1px dashed #4A2229;display:grid;place-items:center;color:#9A8274}
.c-film .sep{width:1px;height:70px;background:#3A1820;margin:0 6px}
.c-film .mic{margin-left:auto;width:70px;height:70px;border-radius:50%;background:#D9B26F;color:#2A1405;display:grid;place-items:center;flex:none}
.c-side{position:absolute;top:24px;right:24px;width:300px;display:flex;flex-direction:column;gap:10px}
.c-line{padding:14px 16px;border-radius:14px;background:rgb(20 8 10/.85);border:1px solid #3A1820;color:#F6EBDD;font-size:15px;line-height:1.6}.c-line small{display:block;font-size:12px;color:#D9B26F}
.c-left{position:absolute;top:24px;left:24px;display:flex;flex-direction:column;gap:8px}
.c-left i{font-style:normal;height:40px;padding:0 14px;border-radius:20px;background:rgb(20 8 10/.85);border:1px solid #3A1820;color:#CDB9A8;display:flex;align-items:center;gap:8px;font-size:14px}
.c-left i.on{color:#2A1405;background:#D9B26F;border-color:#D9B26F;font-weight:500}
.c-left i em{font-style:normal;margin-left:auto;font-size:12px;color:#D9B26F}
'''
def seat(side='left'):
    return f'<div class="a-corner" style="{side}:24px"><b>3</b>角色三 · 第三环 第一轮搜证</div>'
def capsule(on):
    it = [('book','角色本'),('cards','线索'),None,('chat','对话'),('manual','手册'),('draft','草稿')]
    h = []
    for x in it:
        if x is None: h.append(f'<span class="mic">{ic("mic",26)}</span>'); continue
        k, t = x
        h.append(f'<i class="{"on" if t==on else ""}">{ic(k,18)}{t if t==on else ""}</i>' + ('<span class="dot"></span>' if t=='线索' else ''))
    return '<div class="a-cap">' + ''.join(h) + '</div>'
# A1 角色本：整页竖立在幕布正中，字幕压在下方，胶囊导航
A1 = f'''<section class="ipad night"><span class="cap">A · 放映 — 角色本（夜场）</span>
<img class="a-page orig" src="real/page2.jpg">
<div class="a-edge" style="left:0">‹ 第 1 页</div><div class="a-edge" style="right:0">第 3 页 · 按住拆封 ›</div>
{seat()}<div class="a-corner" style="right:24px;gap:6px"><span class="btn g" style="height:34px">{ic("hide",16)}</span><span class="btn g" style="height:34px">{ic("set",16)}</span></div>
<div class="a-sub" style="left:28px;transform:none;bottom:120px;width:250px;text-align:left;font-size:18px;text-shadow:none;color:var(--ink)"><small>主持人 · 正在说</small>前院的线索卡已经发到你们手里，下一位想去哪里？</div>
{capsule("角色本")}
<span class="hint" style="left:40px;top:200px">笔尖一碰屏幕<br>手写工具才出现</span><span class="hint" style="right:40px;top:380px">长按右缘拆下一页</span></section>'''
# A2 线索：海报墙同一套语言
A2 = f'''<section class="ipad night"><span class="cap">A · 放映 — 线索（夜场）</span>
<div class="a-title"><h1 class="disp">线索 · 14 张</h1><p>新到 2 · 已看过 6</p></div>
<div class="a-wall"><img class="orig seen" src="real/card1.jpg"><img class="orig" src="real/card4.jpg"><img class="orig big" src="real/card10.jpg"><img class="orig" src="real/card11.jpg"><img class="orig" src="real/card12.jpg"></div>
<div class="a-grp"><span>人物回忆 <b>4</b></span><span>随身物品 <b>3</b></span><span class="on">调查地点 <b>7</b></span><span>第二轮 · 暂停分发</span></div>
<div class="a-bar"><div class="d"><b>调查前院 · 北厢房</b><small>调查地点 · 第 1 张 · 刚发到</small></div><div class="btn g">{ic("check",16)}已看过</div><div class="btn g">{ic("zoom",16)}放大</div><div class="btn p">{ic("flip",16)}翻到背面</div></div>
{capsule("线索")}</section>'''
# A3 对话：和 PC 放映厅主持页同一画面
A3 = f'''<section class="ipad night"><span class="cap">A · 放映 — 对话（夜场 · 主持人正在说）</span>{seat()}
<div class="a-q">发言队列 <u class="now">2 号</u><u>3 号 · 我</u><u>5 号</u><span class="btn g" style="height:30px">{ic("hand",14)}放下手</span></div>
<div class="a-talk"><div class="old"><em>2 号</em>我想先搜前院。</div><div class="now disp">可以，前院的线索卡已经发到你们手里。<span>下一位想去哪里？</span></div>
<span class="btn g" style="height:34px">{ic("stop",14)}停止朗读</span></div>
<div class="a-in">对主持人说…<span style="margin-left:auto" class="btn p">{ic("send",15)}发送</span></div>
{capsule("对话")}</section>'''
# B 画册：双页铺满，右缘书签导航
def btab(on):
    return '<div class="b-tab">' + ''.join(f'<i class="{"on" if t==on else ""}">{t}{"<em></em>" if t=="线索" else ""}</i>' for t in ['角色本','线索','对话','手册','草稿','环节']) + '</div>'
B1 = f'''<section class="ipad night"><span class="cap">B · 画册 — 角色本（夜场 · 双页铺满）</span>
<div class="b-spread" style="right:56px"><img class="orig" src="real/page2.jpg"><div class="gut"></div><div class="b-sealed"><img class="orig" src="real/handbook1.jpg"><div class="b-seal"><div class="r"></div>按住拆封第 3 页</div></div></div>
<div class="b-pg">2–3 / 15</div>{btab("角色本")}
<div class="b-mic">{ic("mic",30)}</div><div class="b-host"><small>主持人 · 正在说</small>前院的线索卡已经发到你们手里，下一位想去哪里？</div></section>'''
B2 = f'''<section class="ipad day"><span class="cap">B · 画册 — 线索（日场）</span>
<div class="b-cards"><div class="b-h"><h2 class="disp">线索</h2><span>14 张 · 新到 2</span><div class="chips"><i class="on">全部</i><i>人物回忆</i><i>随身物品</i><i>调查地点</i></div></div>
<figure class="new"><img class="orig" src="real/card10.jpg"><figcaption><span>调查地点 · 1</span><span>新</span></figcaption></figure>
<figure class="new"><img class="orig" src="real/card11.jpg"><figcaption><span>调查地点 · 2</span><span>新</span></figcaption></figure>
<figure><img class="orig" src="real/card12.jpg"><figcaption><span>调查地点 · 3</span></figcaption></figure>
<figure class="seen"><img class="orig" src="real/card1.jpg"><figcaption><span>人物回忆 · 1</span><span>✓ 看过</span></figcaption></figure>
<figure class="seen"><img class="orig" src="real/card4.jpg"><figcaption><span>人物回忆 · 2</span><span>✓ 看过</span></figcaption></figure>
<figure><img class="orig" src="real/card5.jpg"><figcaption><span>随身物品 · 1</span></figcaption></figure></div>
{btab("线索")}<div class="b-mic">{ic("mic",30)}</div></section>'''
B3 = f'''<section class="ipad day"><span class="cap">B · 画册 — 点开一张：整屏翻面</span>
<div class="b-spread" style="right:56px;background:#1B0A0E"><img class="orig" src="real/card10.jpg" style="height:auto;width:960px;border-radius:10px"></div>
<div class="a-bar" style="bottom:24px;left:120px;right:180px"><div class="d"><b>调查前院 · 北厢房</b><small>左右滑看同组下一张 · 双指放大</small></div><div class="btn g">{ic("check",16)}已看过</div><div class="btn p">{ic("flip",16)}翻到背面</div></div>
{btab("线索")}<div class="b-mic">{ic("mic",30)}</div></section>'''
# C 胶片：大图 + 底部胶片条既是页码也是导航
C1 = f'''<section class="ipad night"><span class="cap">C · 胶片 — 角色本（夜场）</span>
<div class="c-stage"><img class="orig" src="real/page2.jpg"></div>
<div class="c-left"><i class="on">{ic("book",16)}角色本</i><i>{ic("cards",16)}线索<em>2 新</em></i><i>{ic("chat",16)}对话</i><i>{ic("manual",16)}手册</i><i>{ic("draft",16)}草稿</i></div>
<div class="c-side"><div class="c-line"><small>主持人 · 19:01</small>前院的线索卡已经发到你们手里，下一位想去哪里？</div></div>
<div class="c-film"><span class="lab">角色本</span><img class="orig" src="real/page1.jpg"><img class="orig on" src="real/page2.jpg"><span class="lk">{ic("seal",18)}</span><span class="lk"></span><span class="lk"></span><span class="sep"></span><span class="lab">新线索</span><img class="orig" src="real/card10.jpg"><img class="orig" src="real/card11.jpg"><span class="mic">{ic("mic",28)}</span></div></section>'''
C2 = f'''<section class="ipad night"><span class="cap">C · 胶片 — 线索（夜场）</span>
<div class="c-stage" style="align-items:center"><img class="orig" src="real/card10.jpg" style="width:760px;margin:0;border-radius:10px"></div>
<div class="c-left"><i>{ic("book",16)}角色本</i><i class="on">{ic("cards",16)}线索</i><i>{ic("chat",16)}对话</i><i>{ic("manual",16)}手册</i><i>{ic("draft",16)}草稿</i></div>
<div class="c-side" style="top:auto;bottom:140px;width:auto;flex-direction:row"><span class="btn g">{ic("check",16)}已看过</span><span class="btn g">{ic("zoom",16)}放大</span><span class="btn p">{ic("flip",16)}翻到背面</span></div>
<div class="c-film"><span class="lab">地点</span><img class="orig on" src="real/card10.jpg"><img class="orig" src="real/card11.jpg"><img class="orig" src="real/card12.jpg"><img class="orig" src="real/card13.jpg"><span class="sep"></span><span class="lab">回忆</span><img class="orig" src="real/card1.jpg"><img class="orig" src="real/card4.jpg"><span class="mic">{ic("mic",28)}</span></div></section>'''
html = HEAD.format(title='v4 三个新方向', css=CSS)
for name, secs in [('dir-a', [A1, A2, A3]), ('dir-b', [B1, B2, B3]), ('dir-c', [C1, C2])]:
    open(name + '.html', 'w', encoding='utf-8').write(html + ''.join(secs) + '</body></html>')
print('ok')
