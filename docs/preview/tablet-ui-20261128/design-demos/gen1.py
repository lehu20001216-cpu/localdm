from common import ic, HEAD
CSS = '''
.top{position:absolute;inset:0 0 auto 0;height:62px;display:flex;align-items:center;padding:0 20px;gap:10px;z-index:5}
.chip{height:40px;padding:0 14px 0 6px;border-radius:20px;border:1px solid var(--line);background:color-mix(in oklch,var(--panel) 85%,transparent);display:flex;align-items:center;gap:8px;font-size:14px;color:var(--ink)}
.chip b{width:30px;height:30px;border-radius:50%;background:var(--brass);color:var(--on);display:grid;place-items:center;font-size:15px}
.chip small{color:var(--ink3);font-size:12px}
.chip.ph{padding:0 14px}.chip.ph i{width:46px;height:3px;border-radius:2px;background:linear-gradient(90deg,var(--brass) 43%,var(--line) 43%)}
.sub{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;gap:10px;font-family:"ZCOOL XiaoWei",serif;font-size:19px;letter-spacing:.06em}
.sub span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wave{display:flex;gap:2px;align-items:center;height:16px}.wave i{width:3px;border-radius:2px;background:var(--brass)}
.mini{height:30px;padding:0 10px;border-radius:15px;border:1px solid var(--line);display:flex;align-items:center;gap:5px;font:12px "Noto Sans SC";letter-spacing:0;color:var(--ink2)}
.ibtn{width:40px;height:40px;border-radius:20px;border:1px solid var(--line);display:grid;place-items:center;color:var(--ink2);background:color-mix(in oklch,var(--panel) 85%,transparent)}
.dock{position:absolute;left:20px;right:20px;bottom:16px;height:66px;display:grid;grid-template-columns:1fr 1fr 104px 1fr 1fr;gap:8px;z-index:5}
.cell{border:1px solid var(--line);border-radius:12px;background:color-mix(in oklch,var(--panel) 90%,transparent);backdrop-filter:blur(10px);display:flex;align-items:center;gap:10px;padding:0 16px;font-size:15px;font-weight:500;position:relative;color:var(--ink2)}
.cell.on{border-color:var(--brass);background:var(--high);color:var(--ink)}.cell.on:after{content:"";position:absolute;left:16px;right:16px;bottom:-1px;height:3px;background:var(--brass);border-radius:2px}
.badge{margin-left:auto;height:20px;border-radius:10px;background:var(--brass);color:var(--on);font-size:12px;display:grid;place-items:center;padding:0 7px}
.mic{place-self:center;width:90px;height:90px;margin-top:-28px;border-radius:50%;background:var(--brass);color:var(--on);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;box-shadow:0 0 0 9px color-mix(in oklch,var(--brass) 18%,transparent),0 12px 30px rgb(0 0 0/.45);font-size:12px;font-weight:700}
.reader{position:absolute;top:62px;bottom:0;left:50%;width:600px;margin-left:-300px;overflow:hidden}
.reader img{display:block;width:600px;margin-top:12px;box-shadow:0 14px 34px rgb(0 0 0/.35)}
.sealed{position:relative;margin-top:12px;height:500px;overflow:hidden}
.sealed img{margin:0;filter:blur(14px) brightness(.55)}
.seal{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#fff}
.seal .ring{width:96px;height:96px;border-radius:50%;border:3px solid var(--brass);display:grid;place-items:center;background:rgb(0 0 0/.35);background-image:conic-gradient(var(--brass) 0 35%,transparent 35%);-webkit-mask:radial-gradient(circle,transparent 42px,#000 43px)}
.seal b{font-size:17px}.seal small{font-size:13px;opacity:.8}
.fade{position:absolute;left:0;right:0;bottom:0;height:140px;background:linear-gradient(transparent,var(--bg) 78%);z-index:4}
.tools{position:absolute;left:20px;top:84px;display:flex;flex-direction:column;gap:6px;padding:6px;border-radius:16px;border:1px solid var(--line);background:var(--panel);z-index:4}
.tools i{width:44px;height:44px;border-radius:11px;display:grid;place-items:center;color:var(--ink2)}
.tools i.on{background:var(--high);color:var(--brass)}
.tools hr{border:0;border-top:1px solid var(--line);margin:2px 6px}
.dots{display:flex;flex-direction:column;align-items:center;gap:8px;padding:6px 0}.dots u{border-radius:50%;background:var(--ink2)}.dots u.on{background:var(--brass);box-shadow:0 0 0 3px color-mix(in oklch,var(--brass) 30%,transparent)}
.rail{position:absolute;right:20px;top:84px;bottom:100px;width:52px;display:flex;flex-direction:column;align-items:center;gap:8px;z-index:4}
.rail .n{font-size:13px;color:var(--ink3);text-align:center;line-height:1.3}.rail .n b{display:block;font-size:18px;color:var(--ink)}
.rail .trk{flex:1;width:4px;border-radius:2px;background:var(--line);position:relative}
.rail .trk:before{content:"";position:absolute;inset:0 0 87% 0;background:var(--brass);border-radius:2px}
.rail .trk:after{content:"";position:absolute;left:-5px;right:-5px;top:12%;height:5%;border-radius:7px;background:var(--brass)}
.rail .ibtn{width:48px;height:48px;border-radius:14px}
.lbl{font-size:12px;color:var(--ink3)}
/* 线索 */
.groups{position:absolute;top:74px;left:20px;right:20px;display:flex;gap:8px;font-size:14px;z-index:4}
.groups i{font-style:normal;height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--line);display:flex;align-items:center;gap:6px;color:var(--ink2);background:var(--panel)}
.groups i.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}.groups i em{font-style:normal;font-size:12px;opacity:.7}
.groups i.pause{border-style:dashed;color:var(--ink3)}
.cstage{position:absolute;top:126px;left:20px;right:20px;height:440px;display:flex;align-items:center;justify-content:center;gap:28px}
.cstage>img{height:350px;border-radius:6px;outline:2px solid var(--brass);outline-offset:6px;box-shadow:0 14px 34px rgb(0 0 0/.3)}
.cmeta{width:230px;display:flex;flex-direction:column;gap:10px}
.cmeta h2{font-family:"ZCOOL XiaoWei",serif;font-weight:400;font-size:28px;letter-spacing:.08em}.cmeta small{font-size:13px;color:var(--ink3)}
.btn{height:44px;padding:0 18px;border-radius:22px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;gap:8px;font-size:15px;font-weight:500;background:var(--panel);color:var(--ink)}
.btn.p{background:var(--brass);color:var(--on);border-color:var(--brass)}.btn.s{height:36px;font-size:13px;padding:0 12px}
.strip{position:absolute;left:20px;right:20px;bottom:104px;height:84px;display:flex;gap:8px;align-items:flex-end;overflow:hidden}
.strip span.t{position:relative;flex:none}.strip span.t img{height:74px;border-radius:5px;border:1px solid var(--line);display:block}
.strip span.on img{height:84px;outline:2px solid var(--brass)}
.strip span.new:after{content:"";position:absolute;top:5px;right:5px;width:10px;height:10px;border-radius:50%;background:var(--brass);box-shadow:0 0 0 2px var(--bg)}
.strip span.seen img{opacity:.55}.strip span.seen:before{content:"✓";position:absolute;z-index:1;left:6px;top:4px;font-size:12px;color:#fff;background:rgb(0 0 0/.55);border-radius:8px;padding:0 5px}
.strip .gap{flex:none;width:1px;align-self:stretch;background:var(--line);margin:0 6px}
.pop{position:absolute;z-index:8;border-radius:16px;border:1px solid var(--line);background:var(--panel);box-shadow:0 24px 50px rgb(0 0 0/.3);padding:16px}
.pop h4{font-size:16px;margin-bottom:2px}.pop .k{font-size:13px;color:var(--ink3);margin-bottom:12px;line-height:1.6}
.pop .row{display:flex;align-items:center;gap:10px;height:44px;border-top:1px solid var(--line);font-size:14px}
.pop .row.danger{color:var(--brass)}
/* 对话 */
.feed{position:absolute;top:74px;left:40px;width:640px;bottom:190px;display:flex;flex-direction:column;justify-content:flex-end;gap:16px}
.msg{display:flex;gap:12px;align-items:flex-start}.msg .av{width:34px;height:34px;border-radius:50%;background:var(--high);display:grid;place-items:center;font-size:14px;flex:none}
.msg .bd small{font-size:12px;color:var(--ink3)}.msg .bd p{font-size:16px;line-height:1.7}
.msg.host .av{background:var(--brass);color:var(--on)}.msg.host p{font-family:"ZCOOL XiaoWei",serif;font-size:19px;letter-spacing:.04em}
.msg.me{flex-direction:row-reverse;text-align:right}.msg.me .av{background:var(--ink);color:var(--bg)}
.divd{display:flex;align-items:center;gap:12px;font-size:12px;color:var(--brass)}.divd:before,.divd:after{content:"";flex:1;height:1px;background:var(--line)}
.compose{position:absolute;left:40px;width:640px;bottom:104px;display:flex;gap:10px;align-items:center}
.compose .f{flex:1;height:52px;border-radius:26px;border:1px solid var(--line);background:var(--panel);display:flex;align-items:center;padding:0 8px 0 20px;font-size:15px;color:var(--ink);gap:8px}
.compose .f .ph2{flex:1}.compose .f .btn{height:38px}
.queue{position:absolute;top:74px;right:20px;width:420px;border-radius:18px;border:1px solid var(--line);background:var(--panel);padding:16px}
.queue h5{font-size:13px;color:var(--ink3);font-weight:500;display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
.q{display:flex;align-items:center;gap:10px;height:46px;border-top:1px solid var(--line);font-size:15px}.q em{margin-left:auto;font-style:normal;font-size:12px;color:var(--ink3)}
.q.now em{color:var(--brass)}
.seg{display:flex;border:1px solid var(--line);border-radius:18px;overflow:hidden;font-size:13px}.seg i{font-style:normal;padding:7px 12px;color:var(--ink2);display:flex;gap:5px;align-items:center}.seg i.on{background:var(--ink);color:var(--bg)}
/* 环节面板 */
.sheet{position:absolute;left:20px;right:20px;top:74px;bottom:100px;border-radius:20px;border:1px solid var(--line);background:var(--panel);box-shadow:0 30px 60px rgb(0 0 0/.25);display:grid;grid-template-columns:300px 1fr;overflow:hidden;z-index:6}
.phases{background:var(--deep);padding:20px;display:flex;flex-direction:column;gap:4px}
.phases h5{font-size:12px;color:var(--ink3);font-weight:500;margin-bottom:8px}
.ph3{display:flex;align-items:center;gap:12px;height:46px;padding:0 12px;border-radius:10px;font-size:15px;color:var(--ink3)}
.ph3 u{width:22px;height:22px;border-radius:50%;border:1.5px solid var(--line);display:grid;place-items:center;font-size:12px;text-decoration:none}
.ph3.done{color:var(--ink2)}.ph3.done u{background:var(--line);border-color:var(--line)}
.ph3.now{background:var(--panel);color:var(--ink);font-weight:500;box-shadow:inset 3px 0 0 var(--brass)}.ph3.now u{border-color:var(--brass);color:var(--brass)}
.pmain{padding:24px 28px;display:flex;flex-direction:column;gap:16px}
.pmain h2{font-family:"ZCOOL XiaoWei",serif;font-weight:400;font-size:32px;letter-spacing:.1em}
.stat{display:flex;gap:12px}.stat div{flex:1;border:1px solid var(--line);border-radius:12px;padding:12px 14px;font-size:13px;color:var(--ink3)}.stat b{display:block;font-size:20px;color:var(--ink);margin-top:2px}
.admin{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.admin .btn{height:52px;justify-content:flex-start;padding:0 16px}
.danger{display:flex;gap:10px;margin-top:auto;padding-top:14px;border-top:1px dashed var(--line);align-items:center;font-size:13px;color:var(--ink3)}
.danger .btn{color:var(--brass)}
.vote{border:1px solid var(--brass);border-radius:12px;padding:12px 16px;display:flex;align-items:center;gap:14px;font-size:14px}
.vote .bar{flex:1;height:6px;border-radius:3px;background:var(--line);position:relative}.vote .bar:before{content:"";position:absolute;inset:0 33% 0 0;background:var(--brass);border-radius:3px}
.scrim{position:absolute;inset:0;background:rgb(0 0 0/.35);z-index:5}
/* 设置 + 草稿 */
.setpop{right:84px;top:250px;width:330px}
.opt{display:flex;gap:6px;margin:6px 0 12px}.opt i{font-style:normal;flex:1;height:36px;border-radius:10px;border:1px solid var(--line);display:grid;place-items:center;font-size:13px;color:var(--ink2)}.opt i.on{border-color:var(--brass);color:var(--brass);background:var(--high)}
.prog{height:6px;border-radius:3px;background:var(--line);position:relative;margin:8px 0}.prog:before{content:"";position:absolute;inset:0 8% 0 0;background:var(--brass);border-radius:3px}
.draft{position:absolute;top:62px;bottom:0;right:0;width:380px;border-left:1px solid var(--line);background:#F4EEE3;z-index:6;display:flex;flex-direction:column}
.draft .h{height:52px;display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid #DCCBBB;color:#5E4740;font-size:14px}
.draft .pad{flex:1;background:repeating-linear-gradient(#F4EEE3 0 31px,#DCCBBB 31px 32px);position:relative}
.draft .grip{position:absolute;left:-7px;top:50%;width:6px;height:60px;border-radius:3px;background:var(--line)}
.banner{position:absolute;top:62px;left:50%;transform:translateX(-50%);z-index:7;display:flex;align-items:center;gap:12px;padding:8px 10px 8px 16px;border-radius:22px;background:#5A2A1C;color:#FBE3D6;font-size:14px;box-shadow:0 10px 24px rgb(0 0 0/.35)}
.banner .btn{height:32px;font-size:13px;background:transparent;color:#FBE3D6;border-color:rgb(251 227 214/.4)}
'''
def top(sub=True, speaking=False):
    s = f'''<div class="top">
 <div class="chip"><b>3</b>角色三 <small>▾</small></div>
 <div class="sub">''' + (f'''<div class="wave"><i style="height:6px"></i><i style="height:14px"></i><i style="height:9px"></i><i style="height:12px"></i></div><span>主持人：前院的线索卡已经发到你们手里，下一位想去哪里？</span><div class="mini">{ic("stop",14)}停止朗读</div>''' if speaking else ('<span style="color:var(--ink2)">主持人：前院的线索卡已经发到你们手里，下一位想去哪里？</span>' if sub else '')) + f'''</div>
 <div class="chip ph">第三环 / 7 · 第一轮搜证 <i></i></div>
 <div class="ibtn" title="遮住屏幕">{ic("hide",18)}</div>
</div>'''
    return s
def dock(on):
    items = [('book', '角色本', ''), ('cards', '线索', '<span class="badge">2 新</span>'), None, ('chat', '对话', ''), ('manual', '手册', '')]
    out = []
    for it in items:
        if it is None:
            out.append(f'<div class="mic">{ic("mic",28)}按住说</div>'); continue
        k, t, extra = it
        out.append(f'<div class="cell{" on" if t == on else ""}">{ic(k,20)}{t}{extra}</div>')
    return '<div class="dock">' + ''.join(out) + '</div>'
def tools():
    return f'''<div class="tools"><i class="on">{ic("pen")}</i><i>{ic("hl")}</i><i>{ic("eraser")}</i><hr>
<div class="dots"><u style="width:6px;height:6px"></u><u class="on" style="width:10px;height:10px"></u><u style="width:14px;height:14px"></u></div><hr>
<i>{ic("undo")}</i><i>{ic("redo")}</i><i>{ic("trash")}</i></div>'''
def rail():
    return f'''<div class="rail"><div class="n"><b>2</b>/ 15</div><div class="trk"></div>
<div class="ibtn" title="草稿">{ic("draft")}</div><div class="ibtn" title="笔记本">{ic("note")}</div><div class="ibtn" title="阅读设置">{ic("set")}</div><div class="ibtn" title="全屏">{ic("full")}</div></div>'''
def reader():
    return '''<div class="reader"><img class="orig" src="real/page2.jpg"><div class="sealed"><img class="orig" src="real/handbook1.jpg"><div class="seal"><div class="ring"></div><b>按住拆封</b><small>第 3 页 · 只能一页一页往后翻</small></div></div></div><div class="fade"></div>'''
def strip():
    order = [(1,'seen'),(4,'seen'),(7,'seen'),(8,''),'|',(3,'seen'),(5,''),(6,''),'|',(10,'on new'),(11,'new'),(12,''),(13,''),(2,''),(14,'')]
    h = []
    for o in order:
        if o == '|': h.append('<span class="gap"></span>'); continue
        n, c = o; h.append(f'<span class="t {c}"><img class="orig" src="real/card{n}.jpg"></span>')
    return '<div class="strip">' + ''.join(h) + '</div>'

A = f'<section class="ipad night"><span class="cap">A · 角色本（夜场 · 正在朗读 · 手写工具 · 下一页待拆封）</span>{top(speaking=True)}{tools()}{reader()}{rail()}{dock("角色本")}</section>'
B = f'''<section class="ipad day"><span class="cap">B · 线索（日场 · 点开座位）</span>{top()}
<div class="groups"><i class="on">全部 <em>14</em></i><i>新到 <em>2</em></i><i>人物回忆 <em>4</em></i><i>随身物品 <em>3</em></i><i>调查地点 <em>7</em></i><i class="pause">第二轮 · 暂停分发</i></div>
<div class="cstage"><img class="orig" src="real/card10.jpg"><div class="cmeta"><small>调查地点 · 第 1 张 · 刚发到</small><h2>前院 · 北厢房</h2>
<div class="btn p">{ic("flip",18)}翻到背面</div><div class="btn">{ic("zoom",18)}放大查看</div><div class="btn">{ic("check",18)}标记已看过</div></div></div>
{strip()}{dock("线索")}
<div class="pop" style="left:20px;top:68px;width:320px"><h4>你是「角色三」</h4><div class="k">雨停之前 · 连在 192.168.1.20 · 第 2 / 15 页</div>
<div class="row">{ic("pdf",18)}导出角色本 PDF</div><div class="row">{ic("swap",18)}换电脑</div><div class="row danger">{ic("x",18)}退出这个角色，重新选</div></div></section>'''
C = f'''<section class="ipad night"><span class="cap">C · 对话（夜场 · 管理员 · 刚用语音填进输入框）</span>{top(sub=False, speaking=True)}
<div class="feed">
<div class="msg"><div class="av">1</div><div class="bd"><small>1 号 · 18:58</small><p>我们按座位顺序先介绍一下自己吧。</p></div></div>
<div class="msg host"><div class="av">{ic("mic",16)}</div><div class="bd"><small>主持人 · 18:59</small><p>好，每人一分钟，从 1 号开始。</p></div></div>
<div class="divd">进入第一轮搜证</div>
<div class="msg"><div class="av">2</div><div class="bd"><small>2 号 · 19:00</small><p>我想先搜前院。</p></div></div>
<div class="msg host"><div class="av">{ic("mic",16)}</div><div class="bd"><small>主持人 · 19:01</small><p>可以，前院的线索卡已经发到你们手里。下一位想去哪里？</p></div></div>
</div>
<div class="compose"><div class="f"><span class="ph2">我想去后院看看水井。</span><div class="btn s">{ic("undo",14)}撤回</div><div class="btn p s">{ic("send",14)}发送</div></div></div>
<div class="queue"><h5><span>发言队列 · 3 人</span><div class="seg"><i class="on">{ic("mic",13)}本人发言</i><i>{ic("all",13)}全体发言</i></div></h5>
<div class="q now"><div class="chip" style="height:30px;padding:0 10px 0 3px"><b style="width:24px;height:24px;font-size:12px">2</b>角色二</div><em>正在说</em></div>
<div class="q"><div class="chip" style="height:30px;padding:0 10px 0 3px"><b style="width:24px;height:24px;font-size:12px">3</b>我</div><em>下一个</em></div>
<div class="q"><div class="chip" style="height:30px;padding:0 10px 0 3px"><b style="width:24px;height:24px;font-size:12px">5</b>角色五</div><em>等待</em></div>
<div style="display:flex;gap:8px;margin-top:12px"><div class="btn" style="flex:1">{ic("hand",18)}放下手</div><div class="btn s">{ic("skip",14)}跳过</div><div class="btn s">{ic("trash",14)}清空</div></div></div>
{dock("对话")}</section>'''
D = f'''<section class="ipad day"><span class="cap">D · 环节面板（日场 · 管理员平板 · 投票中）</span>{top()}<div class="scrim"></div>
<div class="sheet"><div class="phases"><h5>本局 7 环 · 已发 6 份材料</h5>
<div class="ph3 done"><u>✓</u>开场</div><div class="ph3 done"><u>✓</u>阅读剧本</div><div class="ph3 now"><u>3</u>第一轮搜证</div><div class="ph3"><u>4</u>公开讨论</div><div class="ph3"><u>5</u>第二轮搜证</div><div class="ph3"><u>6</u>投票</div><div class="ph3"><u>7</u>复盘</div></div>
<div class="pmain"><div class="lbl">进行中</div><h2>第一轮搜证</h2>
<div class="stat"><div>本环材料<b>2 / 3 已发</b></div><div>线索卡<b>14 张在手</b></div><div>平板在线<b>6 / 6</b></div></div>
<div class="vote">{ic("vote",18)}匿名投票 · 已投 4 / 6<div class="bar"></div><div class="btn p s">提交我的投票</div></div>
<div class="lbl">管理员</div>
<div class="admin"><div class="btn p">{ic("next",18)}进入下一环节</div><div class="btn">{ic("cards",18)}发本环材料</div><div class="btn">{ic("pause",18)}暂停本局</div>
<div class="btn">{ic("back",18)}退回上一环节</div><div class="btn">{ic("reveal",18)}公开全部真相</div><div class="btn">{ic("play",18)}结束推进进入复盘</div></div>
<div class="danger">每一项都会先弹出确认<div style="margin-left:auto;display:flex;gap:8px"><div class="btn s">{ic("restart",14)}重新开始</div><div class="btn s">{ic("swap",14)}切换剧本</div></div></div></div></div>
{dock("角色本")}</section>'''
E = f'''<section class="ipad night"><span class="cap">E · 角色本（夜场 · 断线 · 阅读设置 · 草稿面板）</span>{top()}
<div class="banner">{ic("off",18)}和电脑断开了，正在重连，只能读已下载的页<div class="btn">重试</div><div class="btn">重新扫码</div></div>
{tools()}<div class="reader" style="margin-left:-420px"><img class="orig" src="real/page2.jpg"></div><div class="fade"></div>
<div class="pop setpop" style="right:400px;top:150px"><h4>阅读设置</h4><div class="k" style="margin:8px 0 0">原稿夜读</div><div class="opt"><i>原样</i><i class="on">压暗</i><i>反白</i></div>
<div class="k" style="margin:0">界面</div><div class="opt"><i class="on">深色</i><i>浅色</i><i>跟随系统</i></div>
<div class="k" style="margin:0">离线阅读 · 已存 198 / 214</div><div class="prog"></div><div style="display:flex;gap:8px"><div class="btn s" style="flex:1">准备 / 重试</div><div class="btn s" style="flex:1">清理本局缓存</div></div></div>
<div class="draft"><div class="grip"></div><div class="h">{ic("draft",18)}草稿 · 第 2 页<span style="margin-left:auto;display:flex;gap:6px"><span class="ibtn" style="width:32px;height:32px">‹</span><span class="ibtn" style="width:32px;height:32px">›</span><span class="ibtn" style="width:32px;height:32px">+</span><span class="ibtn" style="width:32px;height:32px">{ic("x",14)}</span></span></div><div class="pad"></div></div>
{dock("角色本")}</section>'''
open('dir-1.html', 'w', encoding='utf-8').write(HEAD.format(title='方向一 · 座位', css=CSS) + A + B + C + D + E + '</body></html>')
print('ok')
