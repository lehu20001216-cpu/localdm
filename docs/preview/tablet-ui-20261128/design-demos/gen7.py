# v7（11-29 iPad 第二轮实测后）：剧本大厅三版 + 开本修正两版 + 下载页「空间不够」。
# 沿用 A · 放映 + 玻璃令牌（gen5）。左夜场右日场；左右可放不同状态。占位图不含剧情。
# 生成 v7.html；截图：node shoot.mjs v7.html v7
import contextlib, io
with contextlib.redirect_stdout(io.StringIO()):
    import gen5
from common import ic, HEAD

ROLES = [('角色一', '二十多岁，留学归来，衣着讲究。'), ('角色二', '律师助理，话不多，难以亲近。'),
         ('角色三', '在街上颇有名气，常在公寓出现。'), ('角色四', '三十多岁，风情万种。'),
         ('角色五', '武馆拳师，待人和善。'), ('角色六', '刚到此地，身份不明。')]
PKGS = [('血色唐人街', 6, None, 'a3'), ('加个 V 呗', 4, None, 'a2'), ('孽岛疑云', 5, 240, 'a6'), ('瑾园孤花', 6, None, 'a5')]

def meta(n, d): return f'{n} 人' + (f' · {d // 60} 小时' if d else '')
def art(c, cls=''): return f'<div class="pt-art {c} {cls}"><span class="sil"></span></div>'
def noart(name): return f'<div class="pt-art noimg"><span>{name[-1]}</span></div>'
def top(admin=True, title='剧本大厅'):
    who = '你是管理员' if admin else '等管理员选剧本'
    return (f'<div class="lt"><span class="chip np"><i class="dot"></i>已连接电脑</span><span class="chip np sub2">{who}</span></div>'
            f'<div class="rt"><span class="chip np">{ic("all",15)}&nbsp;4 台平板</span><span class="chip np">{ic("swap",15)}&nbsp;换电脑</span></div>')
def act(admin):
    return '<span class="btn p big">选定这本，开始选角</span>' if admin else '<span class="wait">管理员选定后，所有平板一起进入选角</span>'
def cover(c, big=False):  # 包里没有封面字段：用前 4 个角色图拼成封面
    cs = ['a1', 'a2', 'a3', 'a4'] if c != 'none' else []
    return '<div class="cov' + (' big' if big else '') + '">' + ''.join(art(x) for x in cs) + '</div>'

# 方向一 · 台前：当前剧本居中放大，前后剧本缩小调暗在两侧（同阅读页布局），下方角色一排
def l1(admin, synopsis=True, imgs=True):
    side = lambda p, s: f'<div class="l1s {s}">{cover(p[3])}<b>{p[0]}</b></div>'
    roles = ''.join(f'<div class="l1r">{art("a"+str(i+1)) if imgs or i < 3 else noart(n)}<b>{n}</b></div>' for i, (n, _) in enumerate(ROLES))
    syn = '<p class="syn">民国年间的唐人街，一场酒宴之后的意外。六个人各怀心事，谁都不愿先开口。</p>' if synopsis else ''
    return (top(admin) + side(PKGS[3], 'l') + side(PKGS[1], 'r') +
            f'<div class="l1c">{cover("x", True)}<div class="l1t"><h1 class="disp">{PKGS[0][0]}</h1><p class="m">{meta(6, None)}</p>{syn}'
            f'<div class="l1rs">{roles}</div>{act(admin)}</div></div>'
            '<div class="dots">' + ''.join(f'<i class="{"on" if i == 0 else ""}"></i>' for i in range(4)) + '</div>')

# 方向二 · 片单：左列剧本名大字排开（像影院排片表），右侧角色海报 3×2，点海报看一句介绍
def l2(admin, synopsis=True, imgs=True):
    lst = ''.join(f'<div class="l2i {"on" if i == 0 else ""}"><b class="disp">{p[0]}</b><span>{meta(p[1], p[2])}</span></div>' for i, p in enumerate(PKGS))
    roles = ''.join(f'<div class="l2r">{art("a"+str(i+1)) if imgs or i < 4 else noart(n)}<div><b>{n}</b><span>{d}</span></div></div>' for i, (n, d) in enumerate(ROLES))
    syn = '<p class="syn">民国年间的唐人街，一场酒宴之后的意外。六个人各怀心事。</p>' if synopsis else ''
    return (top(admin) + f'<div class="l2l">{lst}</div><div class="l2d"><div class="l2h"><div><h1 class="disp">{PKGS[0][0]}</h1><p class="m">{meta(6, None)}</p>{syn}</div>{act(admin)}</div>'
            f'<div class="l2g">{roles}</div></div>')

# 方向三 · 合影：所有剧本做成大卡片横向一排，卡面是角色并排「合影」，名字压在下缘；点开后底部抽屉看角色
def l3(admin, open_=False):
    cards = ''.join(f'<div class="l3c {"on" if i == 0 else ""}"><div class="grp">{"".join(art("a"+str((i+k)%6+1)) for k in range(p[1]))}</div>'
                    f'<div class="cap3"><b class="disp">{p[0]}</b><span>{meta(p[1], p[2])}</span></div></div>' for i, p in enumerate(PKGS))
    sheet = ''
    if open_:
        roles = ''.join(f'<div class="l2r">{art("a"+str(i+1))}<div><b>{n}</b><span>{d}</span></div></div>' for i, (n, d) in enumerate(ROLES))
        sheet = f'<div class="dim"></div><div class="sheet l3sh"><i class="grab"></i><div class="l2h"><div><h1 class="disp">{PKGS[0][0]}</h1><p class="m">{meta(6, None)}</p></div>{act(admin)}</div><div class="l2g">{roles}</div></div>'
    return top(admin) + f'<div class="l3h"><h1 class="disp">今晚玩哪本</h1></div><div class="l3row">{cards}</div>' + sheet

def empty(): return top(True) + f'<div class="empty"><h2>电脑上还没有导入剧本</h2><p>在电脑端「剧本库」导入后，这里会自动出现。</p><span class="btn">{ic("restart",16)}重新读取</span></div>'
def devices():
    rows = [('平板 87ab', '本机 · 管理员', ''), ('平板 3c10', '', '转让管理员'), ('平板 f2e9', '', '转让管理员'), ('平板 0a77', '离线', '')]
    r = ''.join(f'<div class="dv"><span class="av">{ic("all",16)}</span><b>{a}</b><span class="m">{b}</span>{f"<span class=\"btn s\">{c}</span>" if c else ""}</div>' for a, b, c in rows)
    return l1(True) + f'<div class="pop"><h3>4 台平板</h3>{r}</div>'

# 开本修正
def book(variant, sealed_from=9):
    pages = f'<div class="bk"><div class="bp">{gen5.pg("aged")}</div><div class="bp">{gen5.pg("aged", False)}</div><i class="gut"></i></div>'
    dots = '<div class="bdots">' + ''.join(f'<i class="{"cur" if n == 4 else "nx" if n == sealed_from else "lk" if n > sealed_from else ""}"></i>' for n in range(1, 13)) + '</div>'
    if variant == 'a':  # 沉浸：进入开本自动收起顶栏和底部导航，点书页中间再出来
        return pages.replace('class="bk"', 'class="bk a"') + dots.replace('bdots', 'bdots a') + f'<span class="chip np exit">{ic("x",14)}&nbsp;合上</span>'
    return gen5.seat() + gen5.tools('note', 'draft', 'set') + pages.replace('class="bk"', 'class="bk b"') + dots.replace('bdots', 'bdots b') + gen5.cap('角色本')

def dl_space(day=False):
    return (f'<div class="dlc">{art("a3")}</div><div class="dlp"><h2>平板空间不够</h2>'
            '<p class="m">这本剧本需要 <b>55 MB</b>，平板只剩 <b>31 MB</b> 可用。</p>'
            '<p class="m">到 iPad「设置 › 通用 › iPad 储存空间」清一点，或者先不存、连着电脑看。</p>'
            '<div class="row"><span class="btn p">清理后重新检查</span><span class="btn">连着电脑看</span></div></div>')
OK = f'<i class="okc">{ic("check",12)}</i>'
def dl_run():
    cats = [('角色本', 12, 12), ('流程手册', 12, 12), ('真相复盘', 0, 0), ('线索卡', 35, 125)]
    r = ''.join(f'<div class="ct"><span>{a}</span><s style="--w:{(b*100//c) if c else 100}%"></s><em>{OK if b == c else f"{b} / {c}"}</em></div>' for a, b, c in cats if c or True)
    return (f'<div class="dlc">{art("a3")}<i class="shade" style="height:42%"></i></div><div class="dlp"><h2>把剧本存到这台平板</h2>'
            '<div class="pct">58<small>%</small></div><s class="bar1" style="--w:58%"></s><p class="m sp"><span>32 / 55 MB</span><span>还要不到 1 分钟</span></p>'
            f'{r}<span class="btn p wide">先进去看，后台接着下</span></div>')

CSS = '''
.lt{position:absolute;left:20px;top:16px;display:flex;gap:8px;z-index:10}
.rt{position:absolute;right:20px;top:16px;display:flex;gap:8px;z-index:10}.rt .chip{white-space:nowrap}
.lt .dot{width:7px;height:7px;border-radius:50%;background:var(--ok);margin-right:8px}
.chip.sub2{color:var(--ink3)}
.btn.big{height:52px;padding:0 26px;font-size:16px;border-radius:26px}
.wait{font-size:14px;color:var(--ink3);display:inline-flex;align-items:center;height:52px}
.m{color:var(--ink3);font-size:14px}.syn{color:var(--ink2);font-size:15px;line-height:1.7;max-width:520px}
.pt-art.noimg{display:grid;place-items:center;background:var(--high);color:var(--ink3);font:400 26px "ZCOOL XiaoWei";filter:none}
.cov{display:grid;grid-template-columns:1fr 1fr;gap:2px;aspect-ratio:.72;border-radius:10px;overflow:hidden;box-shadow:0 24px 60px rgb(0 0 0/.45)}
.cov .pt-art{aspect-ratio:auto;border-radius:0}
/* 一 · 台前 */
.l1c{position:absolute;left:150px;right:150px;top:92px;bottom:70px;display:flex;gap:40px;align-items:center;z-index:2}
.l1c>.cov{height:100%;flex:none}
.l1t{display:flex;flex-direction:column;gap:14px;min-width:0}
.l1t h1{font-size:46px;line-height:1.1}
.l1rs{display:flex;gap:10px;margin:8px 0 10px}.l1r{width:62px;text-align:center;font-size:12px;color:var(--ink2)}.l1r .pt-art{border-radius:8px;margin-bottom:6px}
.l1s{position:absolute;top:50%;transform:translateY(-50%) scale(.62);opacity:.38;width:230px;text-align:center;filter:saturate(.6)}
.l1s.l{left:-120px}.l1s.r{right:-120px}.l1s b{display:block;margin-top:12px;font-size:20px}
.dots{position:absolute;left:50%;bottom:30px;transform:translateX(-50%);display:flex;gap:10px}.dots i{width:8px;height:8px;border-radius:50%;background:var(--line)}.dots i.on{width:24px;border-radius:4px;background:var(--brass)}
/* 二 · 片单 */
.l2l{position:absolute;left:20px;top:84px;bottom:20px;width:330px;display:flex;flex-direction:column;gap:6px;z-index:2}
.l2i{padding:18px 22px;border-radius:20px;display:flex;flex-direction:column;gap:6px;color:var(--ink3)}
.l2i b{font-size:30px;color:var(--ink2);font-weight:400}.l2i span{font-size:13px}
.l2i.on{background:var(--gl);border:1px solid var(--glb);box-shadow:inset 0 1px 0 var(--hi),var(--gsh);backdrop-filter:blur(24px)}.l2i.on b{color:var(--ink)}
.l2d{position:absolute;left:372px;right:20px;top:84px;bottom:20px;display:flex;flex-direction:column;gap:18px;z-index:2}
.l2h{display:flex;align-items:flex-end;justify-content:space-between;gap:24px}.l2h h1{font-size:44px;margin-bottom:6px}
.l2g{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;flex:1;min-height:0}
.l2r{display:flex;gap:14px;padding:12px;border-radius:18px;background:var(--gl);border:1px solid var(--glb);box-shadow:inset 0 1px 0 var(--hi);backdrop-filter:blur(20px);min-height:0}
.l2r .pt-art{height:100%;width:42%;flex:none;aspect-ratio:auto;border-radius:10px}.l2r div{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--ink3);line-height:1.5}.l2r b{font-size:17px;color:var(--ink);font-weight:500}
/* 三 · 合影 */
.l3h{position:absolute;left:40px;top:90px;z-index:2}.l3h h1{font-size:40px}
.l3row{position:absolute;left:40px;right:-200px;top:170px;bottom:60px;display:flex;gap:24px;z-index:2}
.l3c{width:430px;flex:none;border-radius:24px;overflow:hidden;position:relative;box-shadow:0 20px 50px rgb(0 0 0/.35);opacity:.8}
.l3c.on{opacity:1;box-shadow:0 0 0 2px var(--brass),0 24px 60px rgb(0 0 0/.45)}
.grp{position:absolute;inset:0;display:flex}.grp .sil{width:110%!important;left:-5%!important;height:58%!important}.grp .pt-art{flex:1;aspect-ratio:auto;border-radius:0;height:100%}
.cap3{position:absolute;left:0;right:0;bottom:0;padding:70px 26px 24px;background:linear-gradient(transparent,rgb(10 4 6/.88));color:#F6EBDD;display:flex;flex-direction:column;gap:6px}
.cap3 b{font-size:34px;font-weight:400}.cap3 span{font-size:14px;opacity:.75}
.sheet.l3sh{position:absolute;left:0!important;right:0!important;width:auto!important;top:auto!important;transform:none!important;bottom:0;height:560px;border-radius:28px 28px 0 0;padding:16px 28px 28px;z-index:31;display:flex;flex-direction:column;gap:18px}
.grab{display:block;width:44px;height:5px;border-radius:3px;background:var(--ink3);opacity:.5;margin:0 auto}
/* 状态 */
.empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;z-index:2}.empty h2{font-size:26px;font-weight:500}.empty p{color:var(--ink3);margin-bottom:10px}
.pop{position:absolute;right:20px;top:62px;width:340px;padding:16px;border-radius:22px;z-index:20;background:var(--gl);border:1px solid var(--glb);box-shadow:inset 0 1px 0 var(--hi),0 20px 50px rgb(0 0 0/.35);backdrop-filter:blur(30px) saturate(1.8)}
.pop h3{font-size:15px;font-weight:500;margin:2px 4px 10px}
.dv{display:flex;align-items:center;gap:10px;padding:8px 4px;border-top:1px solid var(--line)}.dv b{font-weight:500;font-size:14px}.dv .m{flex:1;font-size:12px}
.av{width:30px;height:30px;border-radius:50%;background:var(--high);display:grid;place-items:center;color:var(--ink2)}
/* 开本 */
.bk{position:absolute;left:50%;transform:translateX(-50%);display:flex;z-index:2;box-shadow:0 30px 80px rgb(0 0 0/.5)}
.bk.a{top:24px;height:690px}.bk.b{top:68px;height:610px}
.bp{height:100%;aspect-ratio:.68}.bp .pg{border-radius:0;box-shadow:none}
.gut{position:absolute;left:50%;top:0;bottom:0;width:60px;transform:translateX(-50%);background:linear-gradient(90deg,transparent,rgb(0 0 0/.18) 45%,rgb(0 0 0/.28) 50%,rgb(0 0 0/.18) 55%,transparent)}
.bdots{position:absolute;left:50%;transform:translateX(-50%);height:44px;padding:0 20px;display:flex;align-items:center;gap:18px;border-radius:22px;z-index:10;background:var(--gl);border:1px solid var(--glb);box-shadow:inset 0 1px 0 var(--hi),var(--gsh);backdrop-filter:blur(24px)}
.bdots.a{bottom:34px}.bdots.b{bottom:96px}
.bdots i{width:9px;height:9px;border-radius:50%;background:var(--brass)}.bdots i.cur{width:22px;border-radius:5px}
.bdots i.nx{background:transparent;box-shadow:inset 0 0 0 1.5px var(--brass)}.bdots i.lk{background:transparent;box-shadow:inset 0 0 0 1px var(--ink3);opacity:.6}
.exit{position:absolute;right:20px;top:16px;z-index:10}
/* 下载 */
.dlc{position:absolute;left:120px;top:110px;height:600px;aspect-ratio:.66;z-index:2;border-radius:12px;overflow:hidden;box-shadow:0 24px 60px rgb(0 0 0/.45)}
.dlc .pt-art{height:100%;border-radius:0}.dlc .shade{position:absolute;left:0;right:0;top:0;background:rgb(0 0 0/.55)}
.dlp{position:absolute;left:600px;right:110px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:12px;z-index:2}
.dlp h2{font-size:26px;font-weight:500}.dlp .m b{color:var(--ink)}.dlp .row{display:flex;gap:10px;margin-top:12px}
.pct{font-size:64px;font-weight:300;color:var(--brass);line-height:1}.pct small{font-size:24px;margin-left:4px}
.bar1{display:block;height:4px;border-radius:2px;background:var(--line);position:relative}.bar1::after{content:"";position:absolute;inset:0 auto 0 0;width:var(--w);border-radius:2px;background:var(--brass)}
.sp{display:flex;justify-content:space-between}
.ct{display:grid;grid-template-columns:72px 1fr 60px;align-items:center;gap:14px;font-size:14px;color:var(--ink2)}
.ct s{display:block;height:2px;background:var(--line);position:relative}.ct s::after{content:"";position:absolute;inset:0 auto 0 0;width:var(--w);background:var(--ok)}.ct em{font-style:normal;text-align:right;color:var(--ink3)}
.btn.wide{height:50px;margin-top:14px;font-size:16px}
.okc{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;border:1.5px solid var(--ok);color:var(--ok);vertical-align:middle}.okc svg{stroke:currentColor;stroke-width:2.5;fill:none}
.okc.big{width:56px;height:56px;border-width:2px}.okc.big svg{width:26px;height:26px}
'''
P = [
    ('大厅 方向一 · 台前：当前剧本居中，前后剧本缩小在两侧；左右滑换本（左：管理员 · 右：非管理员、无简介）', l1(True), l1(False, synopsis=False, imgs=False)),
    ('大厅 方向二 · 片单：左列剧本名像排片表，右侧角色 3×2（左：管理员 · 右：非管理员、部分角色无图）', l2(True), l2(False, synopsis=False, imgs=False)),
    ('大厅 方向三 · 合影：每本一张横排大卡，卡面是全部角色并排（左：浏览 · 右：点开后底部抽屉）', l3(True), l3(True, open_=True)),
    ('大厅 共用状态（左：点右上「4 台平板」弹出设备与转让 · 右：电脑上没有剧本）', devices(), empty()),
    ('开本 A · 沉浸：进开本自动收起顶栏和导航，只剩圆点条和「合上」；无页码数字、无侧边黑条', book('a'), book('a')),
    ('开本 B · 保留导航：书缩到顶栏下方、圆点条放在导航上方，三者不重叠', book('b'), book('b')),
    ('下载（已定稿上补两处，左：开始前就发现空间不够 · 右：「后台接着下」做成主按钮、剩余时间只说粗档）', dl_space(), dl_run()),
]
body = ''.join(f'<div class="pair"><h3>{t}</h3><section class="ipad night">{n}</section><section class="ipad day">{d}</section></div>' for t, n, d in P)
open('v7.html', 'w', encoding='utf-8').write(HEAD.format(title='平板 v7 大厅 开本 下载', css=gen5.CSS + gen5.GLASS + '.amb{display:none}' + CSS) + body + '</body></html>')
print(len(P), 'screens')
