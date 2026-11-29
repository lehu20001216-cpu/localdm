from common import ic, HEAD
import gen1
from gen1 import CSS as BASE, strip
X2 = '''
.coin{position:absolute;top:16px;left:20px;display:flex;align-items:center;gap:10px;z-index:6}
.coin b{width:44px;height:44px;border-radius:50%;background:radial-gradient(circle at 35% 30%,color-mix(in oklch,var(--brass) 70%,white),var(--brass) 60%);color:var(--on);display:grid;place-items:center;font-size:20px;box-shadow:0 4px 12px rgb(0 0 0/.35)}
.coin span{font-size:15px;font-weight:500}.coin small{display:block;font-size:12px;color:var(--ink3)}
.tabs2{position:absolute;top:20px;left:190px;display:flex;gap:4px;padding:4px;border-radius:22px;background:var(--panel);border:1px solid var(--line);z-index:6}
.tabs2 i{font-style:normal;height:32px;padding:0 14px;border-radius:16px;display:flex;align-items:center;gap:6px;font-size:14px;color:var(--ink2)}.tabs2 i.on{background:var(--brass);color:var(--on);font-weight:500}
.r2{position:absolute;top:20px;right:440px;display:flex;gap:8px;z-index:6}
.book2{position:absolute;top:76px;left:20px;width:700px;bottom:0;overflow:hidden;display:flex;gap:10px;justify-content:center}
.book2 img{height:540px;box-shadow:0 18px 36px rgb(0 0 0/.4)}
.book2 .sl{position:relative;height:540px;width:356px;overflow:hidden}.book2 .sl img{filter:blur(12px) brightness(.5);height:540px}
.penbar{position:absolute;top:76px;left:50%;margin-left:-340px;display:flex;gap:4px;padding:5px;border-radius:14px;border:1px solid var(--line);background:var(--panel);z-index:6;align-items:center}
.penbar i{width:40px;height:40px;border-radius:10px;display:grid;place-items:center;color:var(--ink2)}.penbar i.on{background:var(--high);color:var(--brass)}
.penbar hr{width:1px;height:24px;border:0;background:var(--line);margin:0 4px}
.talk2{position:absolute;top:16px;right:20px;width:410px;bottom:190px;border-radius:18px;background:var(--panel);border:1px solid var(--line);padding:14px 16px;display:flex;flex-direction:column;gap:12px;z-index:6}
.talk2 h5{font-size:13px;color:var(--ink3);font-weight:500;display:flex;justify-content:space-between;align-items:center}
.talk2 .l{font-size:15px;line-height:1.65}.talk2 .l small{display:block;font-size:12px;color:var(--ink3)}
.talk2 .l.h{font-family:"ZCOOL XiaoWei",serif;font-size:18px}.talk2 .l.h small{font-family:"Noto Sans SC";color:var(--brass)}
.talk2 .in{margin-top:auto;display:flex;gap:8px;align-items:center}
.talk2 .in .f{flex:1;height:44px;border-radius:22px;border:1px solid var(--line);display:flex;align-items:center;padding:0 14px;font-size:14px;color:var(--ink3)}
.talk2 .in .m{width:54px;height:54px;border-radius:50%;background:var(--brass);color:var(--on);display:grid;place-items:center}
.hand{position:absolute;left:0;right:430px;bottom:-80px;height:250px;z-index:7}
.hand img{position:absolute;bottom:0;left:50%;width:210px;margin-left:-105px;border-radius:8px;box-shadow:-4px 8px 18px rgb(0 0 0/.45);transform-origin:50% 220%}
.hand .new{outline:2px solid var(--brass);outline-offset:3px}
.cnt{position:absolute;bottom:14px;right:24px;width:400px;display:flex;justify-content:space-between;align-items:center;font-size:13px;color:var(--ink3);z-index:7}
.veil{position:absolute;inset:0;background:color-mix(in oklch,var(--deep) 80%,transparent);backdrop-filter:blur(6px);z-index:6}
.big{position:absolute;top:70px;left:50%;width:700px;margin-left:-350px;border-radius:10px;z-index:7;box-shadow:0 30px 60px rgb(0 0 0/.35);outline:2px solid var(--brass);outline-offset:6px}
.acts{position:absolute;top:572px;left:0;right:0;display:flex;justify-content:center;gap:10px;z-index:7}
'''
def coin(): return '<div class="coin"><b>3</b><div><span>角色三 ▾</span><small>雨停之前</small></div></div>'
def tabs2(on): return '<div class="tabs2">' + ''.join(f'<i class="{"on" if t==on else ""}">{ic(k,16)}{t}</i>' for k,t in [('book','角色本'),('manual','手册'),('draft','草稿')]) + '</div>'
def r2(): return f'<div class="r2"><div class="chip ph">第三环 / 7 · 第一轮搜证 <i></i></div><div class="ibtn">{ic("set",18)}</div><div class="ibtn">{ic("hide",18)}</div></div>'
def talk2(full=False):
    q = f'''<div style="border-top:1px solid var(--line);padding-top:10px;display:flex;flex-direction:column;gap:6px"><h5><span>发言队列 · 3 人</span><span style="display:flex;gap:6px"><span class="btn s">{ic("skip",13)}跳过</span><span class="btn s">{ic("trash",13)}清空</span></span></h5>
<div class="q now" style="height:38px"><b style="width:24px;height:24px;border-radius:50%;background:var(--brass);color:var(--on);display:grid;place-items:center;font-size:12px">2</b>角色二<em>正在说</em></div>
<div class="q" style="height:38px"><b style="width:24px;height:24px;border-radius:50%;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-size:12px">3</b>我<em>下一个</em></div></div>''' if full else ''
    return f'''<div class="talk2"><h5><span>桌上 · 主持人正在说</span><span style="display:flex;gap:6px"><span class="btn s">{ic("stop",13)}停止朗读</span><span class="btn s">{ic("hand",13)}举手</span></span></h5>
<div class="l"><small>2 号 · 19:00</small>我想先搜前院。</div>
<div class="l h"><small>主持人 · 19:01</small>可以，前院的线索卡已经发到你们手里。下一位想去哪里？</div>{q}
<div class="in">{'<div class="seg"><i class="on">本人</i><i>全体</i></div>' if full else ''}<div class="f">{'我想去后院看看水井。' if full else '对主持人说…'}</div>{f'<span class="btn s">{ic("undo",13)}撤回</span>' if full else ''}<div class="m">{ic("mic",24)}</div></div></div>'''
def fan(lift=10):
    cs = [(1,-330,-17,''),(4,-200,-10,''),(6,-70,-3,''),(13,60,4,''),(10,190,10,'new'),(11,320,17,'new')]
    return '<div class="hand">' + ''.join(f'<img class="orig {c}" src="real/card{n}.jpg" style="transform:translateX({x}px){" translateY(-56px)" if n==lift else ""} rotate({r}deg)">' for n,x,r,c in cs) + '</div><div class="cnt"><span>手里 14 张 · 新到 2 · 上滑看全部</span><span>已看过 6</span></div>'
pen = f'<div class="penbar"><i class="on">{ic("pen")}</i><i>{ic("hl")}</i><i>{ic("eraser")}</i><hr><i>细</i><i class="on">中</i><i>粗</i><hr><i>{ic("undo")}</i><i>{ic("redo")}</i><i>{ic("trash")}</i><hr><i>{ic("note")}</i><i>{ic("full")}</i></div>'
book = '<div class="book2"><img class="orig" src="real/page2.jpg"><div class="sl"><img class="orig" src="real/handbook1.jpg"><div class="seal"><div class="ring"></div><b>按住拆封</b><small>第 3 页</small></div></div></div>'
A = f'<section class="ipad night"><span class="cap">A · 角色本 + 手写（夜场）</span>{coin()}{tabs2("角色本")}{book}{pen}{talk2()}{fan(10)}</section>'
B = f'''<section class="ipad day"><span class="cap">B · 抽出一张线索（日场）</span>{coin()}<div class="veil"></div><img class="big orig" src="real/card10.jpg">
<div class="acts"><div class="btn p">{ic("flip",18)}翻到背面</div><div class="btn">{ic("zoom",18)}放大查看</div><div class="btn">{ic("check",18)}标记已看过</div><div class="btn">放回手里</div></div>{fan(0)}</section>'''
C = f'<section class="ipad night"><span class="cap">C · 对话展开（夜场 · 管理员 · 语音已填入）</span>{coin()}{tabs2("角色本")}{r2()}{book}{talk2(True)}{fan(0)}</section>'
D = f'<section class="ipad day"><span class="cap">D · 点环节芯片 → 环节面板（日场 · 管理员）</span>{coin()}{r2()}' + gen1.D.split('</span>',1)[1].split(gen1.top(),1)[1].rsplit('<div class="dock">',1)[0] + '</section>'
open('dir-2.html','w',encoding='utf-8').write(HEAD.format(title='方向二 · 手牌', css=BASE+X2) + A + B + C + D + '</body></html>')

X3 = '''
.ipad.lt{display:grid;grid-template-columns:76px 150px 1fr 310px;background:var(--bg)}
.rl{background:var(--deep);display:flex;flex-direction:column;align-items:center;padding:16px 0;gap:4px;border-right:1px solid var(--line)}
.rl b{width:42px;height:42px;border-radius:12px;background:var(--brass);color:var(--on);display:grid;place-items:center;font-size:18px;margin-bottom:12px}
.rl a{width:62px;padding:8px 0;border-radius:10px;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:12px;color:var(--ink2);position:relative}
.rl a.on{background:var(--panel);color:var(--brass);font-weight:500}.rl a em{position:absolute;top:4px;right:10px;width:8px;height:8px;border-radius:50%;background:var(--brass)}
.rl .ft{margin-top:auto;display:flex;flex-direction:column;gap:8px;align-items:center}
.th3{border-right:1px solid var(--line);padding:14px 12px;display:flex;flex-direction:column;gap:10px;overflow:hidden}
.th3 h6{font-size:12px;color:var(--ink3);font-weight:500;display:flex;justify-content:space-between}
.tt{position:relative}.tt img{width:100%;display:block;border-radius:3px;border:1px solid var(--line)}
.tt span{position:absolute;left:5px;bottom:5px;font-size:12px;background:rgb(0 0 0/.6);color:#fff;border-radius:6px;padding:0 6px}
.tt.on img{outline:2px solid var(--brass);outline-offset:2px}
.tt.lk{aspect-ratio:.68;border-radius:3px;background:var(--panel);border:1px dashed var(--line);display:grid;place-items:center;color:var(--ink3);font-size:12px;text-align:center}
.vw{position:relative;overflow:hidden;display:flex;justify-content:center}
.vw>img{width:520px;margin-top:66px;align-self:flex-start;box-shadow:0 16px 34px rgb(0 0 0/.35)}
.vbar{position:absolute;top:12px;left:16px;right:16px;display:flex;gap:6px;align-items:center;z-index:3}
.vbar .g{display:flex;gap:2px;padding:3px;border-radius:12px;border:1px solid var(--line);background:var(--panel)}
.vbar .g i{width:36px;height:36px;border-radius:9px;display:grid;place-items:center;color:var(--ink2);font-style:normal;font-size:13px}.vbar .g i.on{background:var(--high);color:var(--brass)}
.vbar .g i.w{width:auto;padding:0 10px}
.as3{border-left:1px solid var(--line);padding:16px 18px;display:flex;flex-direction:column;gap:12px;background:var(--deep)}
.as3 h6{font-size:12px;color:var(--ink3);font-weight:500;display:flex;justify-content:space-between;align-items:center}
.nt{border-left:2px solid var(--brass);padding:2px 0 2px 12px}.nt small{display:block;font-size:12px;color:var(--brass)}.nt p{font-size:15px;line-height:1.7}
.ptt{height:58px;border-radius:29px;background:var(--brass);color:var(--on);display:flex;align-items:center;justify-content:center;gap:10px;font-size:16px;font-weight:700}
.sh3{grid-column:2/4;padding:18px 24px;position:relative;overflow:hidden}
.sh3 h2{font-size:24px;font-weight:900;display:flex;align-items:baseline;gap:12px}.sh3 h2 small{font-size:13px;font-weight:400;color:var(--ink3)}
.gp{margin-top:14px}.gp h6{font-size:13px;color:var(--brass);font-weight:500;margin-bottom:8px;display:flex;gap:8px}.gp h6 em{font-style:normal;color:var(--ink3);font-weight:400}
.rw{display:flex;gap:10px;flex-wrap:wrap}.rw span{position:relative}.rw img{height:96px;border-radius:5px;border:1px solid var(--line);display:block}
.rw .new img{outline:2px solid var(--brass);outline-offset:2px}.rw .seen img{opacity:.5}.rw .seen:after{content:"✓ 已看过";position:absolute;left:5px;top:5px;font-size:12px;color:#fff;background:rgb(0 0 0/.55);border-radius:6px;padding:0 6px}
.lp{position:absolute;right:24px;top:60px;width:420px;padding:14px;border-radius:16px;background:var(--panel);border:1px solid var(--line);box-shadow:0 24px 50px rgb(0 0 0/.3)}
.lp img{width:100%;border-radius:6px;display:block}.lp .b{display:flex;gap:8px;margin-top:12px}
.tx3{grid-column:2/4;padding:20px 40px;display:flex;flex-direction:column;gap:18px;position:relative}
.tx3 dl{display:grid;grid-template-columns:90px 1fr;row-gap:18px;column-gap:20px;max-width:640px}
.tx3 dt{font-size:13px;color:var(--ink3);text-align:right}.tx3 dt b{display:block;font-size:14px;color:var(--ink)}.tx3 dt.h b{color:var(--brass)}
.tx3 dd{margin:0;font-size:16px;line-height:1.8}.tx3 dd.h{font-family:"ZCOOL XiaoWei",serif;font-size:19px}
.tx3 .cp{position:absolute;left:40px;right:40px;bottom:20px;display:flex;gap:8px;align-items:center}
.tx3 .cp .f{flex:1;height:52px;border-radius:26px;border:1px solid var(--line);background:var(--panel);display:flex;align-items:center;padding:0 8px 0 18px;gap:8px;font-size:15px}
'''
def rl(on):
    it = [('book','角色本',''),('cards','线索','<em></em>'),('chat','对话',''),('manual','手册',''),('draft','草稿',''),('vote','环节','')]
    return '<nav class="rl"><b>3</b>' + ''.join(f'<a class="{"on" if t==on else ""}">{ic(k,20)}{t}{e}</a>' for k,t,e in it) + f'<div class="ft"><div class="ibtn">{ic("set",18)}</div><div class="ibtn">{ic("hide",18)}</div></div></nav>'
def as3(extra=''):
    return f'''<aside class="as3"><h6><span>主持人正在说</span><span class="btn s">{ic("stop",13)}停止朗读</span></h6>
<div class="nt"><small>19:01</small><p>可以，前院的线索卡已经发到你们手里。下一位想去哪里？</p></div>{extra}
<div style="margin-top:auto;display:flex;flex-direction:column;gap:8px"><div class="btn">{ic("hand",18)}举手 · 前面 1 人</div><div class="ptt">{ic("mic",22)}按住说话</div></div></aside>'''
thumbs = f'''<div class="th3"><h6><span>角色本</span><span>2 / 15</span></h6><div class="tt"><img class="orig" src="real/page1.jpg"><span>1</span></div><div class="tt on"><img class="orig" src="real/page2.jpg"><span>2</span></div><div class="tt lk">{ic("seal",20)}<br>3<br>按住拆封</div></div>'''
vbar = f'<div class="vbar"><div class="g"><i class="on">{ic("pen",18)}</i><i>{ic("hl",18)}</i><i>{ic("eraser",18)}</i><i class="w">中</i></div><div class="g"><i>{ic("undo",18)}</i><i>{ic("redo",18)}</i><i>{ic("trash",18)}</i></div><div class="g" style="margin-left:auto"><i class="w">整页</i><i class="w on">适宽</i><i class="w">2×</i></div><div class="g"><i>{ic("note",18)}</i><i>{ic("full",18)}</i></div></div>'
A3 = f'<section class="ipad lt day"><span class="cap">A · 角色本（日场 · 手写工具 · 缩略图里第 3 页待拆封）</span>{rl("角色本")}{thumbs}<div class="vw">{vbar}<img class="orig" src="real/page2.jpg"></div>{as3()}</section>'
def rw(lst): return '<div class="rw">' + ''.join(f'<span class="{c}"><img class="orig" src="real/card{n}.jpg"></span>' for n,c in lst) + '</div>'
B3 = f'''<section class="ipad lt night"><span class="cap">B · 线索（夜场 · 分组印样 + 放大镜）</span>{rl("线索")}<div class="sh3"><h2>线索 <small>手里 14 张 · 新到 2 · 已看过 6</small></h2>
<div class="gp"><h6>调查地点 <em>7</em></h6>{rw([(10,'new'),(11,'new'),(12,''),(13,'')])}</div>
<div class="gp"><h6>人物回忆 <em>4</em></h6>{rw([(1,'seen'),(7,'seen'),(8,'seen'),(4,'')])}</div>
<div class="gp"><h6>随身物品 <em>3</em> <em>· 第二轮暂停分发</em></h6>{rw([(3,'seen'),(5,'seen'),(6,'seen')])}</div>
<div class="lp"><img class="orig" src="real/card10.jpg"><div class="b"><div class="btn p" style="flex:1">{ic("flip",16)}翻到背面</div><div class="btn" style="flex:1">{ic("zoom",16)}放大</div><div class="btn" style="flex:1">{ic("check",16)}已看过</div></div></div></div>{as3()}</section>'''
C3 = f'''<section class="ipad lt day"><span class="cap">C · 对话（日场 · 管理员 · 逐字稿）</span>{rl("对话")}<div class="tx3"><h2 style="font-size:24px;font-weight:900">公开对话 <small style="font-size:13px;font-weight:400;color:var(--ink3)">所有平板都能看到</small></h2>
<dl><dt><b>1 号</b>18:58</dt><dd>我们按座位顺序先介绍一下自己吧。</dd><dt class="h"><b>主持人</b>18:59</dt><dd class="h">好，每人一分钟，从 1 号开始。</dd>
<dt></dt><dd style="font-size:12px;color:var(--brass)">—— 进入第一轮搜证 ——</dd><dt><b>2 号</b>19:00</dt><dd>我想先搜前院。</dd><dt class="h"><b>主持人</b>19:01</dt><dd class="h">可以，前院的线索卡已经发到你们手里。下一位想去哪里？</dd></dl>
<div class="cp"><div class="seg"><i class="on">本人</i><i>全体</i></div><div class="f"><span style="flex:1">我想去后院看看水井。</span><span class="btn s">{ic("undo",13)}撤回</span><span class="btn p s">{ic("send",13)}发送</span></div></div></div>
{as3(f'<h6 style="margin-top:8px"><span>发言队列 · 3 人</span><span style="display:flex;gap:4px"><span class="btn s">{ic("skip",12)}跳过</span><span class="btn s">{ic("trash",12)}清空</span></span></h6><div class="q now" style="height:38px">2 号 角色二<em>正在说</em></div><div class="q" style="height:38px">3 号 我<em>下一个</em></div><div class="q" style="height:38px">5 号 角色五<em>等待</em></div>')}</section>'''
sheet = gen1.D.split('<div class="sheet">',1)[1].rsplit('<div class="dock">',1)[0]
D3 = f'<section class="ipad lt night"><span class="cap">D · 环节（夜场 · 管理员）— 侧栏常驻一项，不用弹窗</span>{rl("环节")}<div style="grid-column:2/5;position:relative"><div class="sheet" style="inset:16px;top:16px;bottom:16px;box-shadow:none">{sheet}</div></section>'
open('dir-3.html','w',encoding='utf-8').write(HEAD.format(title='方向三 · 看片台', css=BASE+X3) + A3 + B3 + C3 + D3 + '</body></html>')
print('ok23')
