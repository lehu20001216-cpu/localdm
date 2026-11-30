# v9（11-30）：第 9 条管理员（可多个）——PC 设置页每台平板可设为/撤销管理员；平板游戏中顶栏「管理员」标识；
# 另加下载完成页（对号改成圆圈里的绿色对号）。沿用 v7 的令牌与组件。生成 v9.html；截图：node shoot.mjs v9.html v9
import contextlib, io
with contextlib.redirect_stdout(io.StringIO()):
    import gen5, gen7
from common import ic, HEAD

DEV = [('平板 87ab', '角色三', '在线', True), ('平板 3c10', '角色一', '在线', True),
       ('平板 f2e9', '还没选角', '在线', False), ('平板 0a77', '角色五', '离线', False)]

def pc():
    nav = ''.join(f'<i class="{"on" if t == "平板" else ""}">{t}</i>' for t in ['主持模型', '语音', '平板', '显示'])
    rows = ''.join(
        f'<div class="pr{" off" if s == "离线" else ""}"><span class="av">{ic("all", 18)}</span><b>{n}</b><span class="rl">{r}</span>'
        f'<span class="st"><i></i>{s}</span>'
        + ('<span class="badge">管理员</span><span class="btn s">撤销</span>' if a else
           ('<span></span><span class="btn s">设为管理员</span>' if s == '在线' else ''))
        + '</div>' for n, r, s, a in DEV)
    return (f'<div class="pcnav"><h2 class="disp">设置</h2>{nav}</div>'
            f'<div class="pcm"><h1>平板</h1><p class="m">本局 4 台平板 · 局域网 192.168.1.20:5188</p>'
            f'<div class="plist">{rows}</div>'
            '<p class="m tip">管理员能在平板上选剧本、开局、推进环节，可以有多个。</p></div>')

def tab(admin):
    seat = '<div class="tl"><span class="chip"><b>3</b>角色三</span>' + \
           ('<span class="chip np adm">管理员</span>' if admin else '') + \
           '<span class="chip np">第三环 · 第一轮搜证 <span class="sub">3 / 7</span></span></div>'
    def act(n, a, s):
        if n == '平板 87ab': return '<span class="m">本机 · 管理员</span>'
        btn = '<span class="btn s">撤销</span>' if a else '<span class="btn s">设为管理员</span>' if s == '在线' else ''
        return f'<span class="m">{"管理员" if a else s if s == "离线" else ""}</span>{btn}'
    pop = ('<div class="pop"><h3>4 台平板</h3>' + ''.join(
        f'<div class="dv"><span class="av">{ic("all",16)}</span><b>{n}</b>{act(n, a, s)}</div>' for n, r, s, a in DEV) + '</div>') if admin else ''
    return seat + gen5.tools('note', 'draft', 'set') + f'<div class="bgpg">{gen5.pg("aged")}</div>' + gen5.cap('角色本') + pop

def dl_done():
    rows = ''.join(f'<div class="ct"><span>{a}</span><s style="--w:100%"></s><em>{gen7.OK}</em></div>' for a in ['角色本', '流程手册', '真相复盘', '线索卡'])
    return (f'<div class="dlc">{gen7.art("a3")}</div><div class="dlp"><i class="okc big">{ic("check",26)}</i><h2>都存好了</h2>'
            '<p class="m">断网也能看角色本、手册、真相和线索。</p>' + rows + '</div>')

CSS = '''
.pc{width:1180px;height:820px;border-radius:14px;overflow:hidden;position:relative;display:flex;background:var(--bg);color:var(--ink)}
.pcnav{width:220px;padding:28px 16px;border-right:1px solid var(--line);display:flex;flex-direction:column;gap:4px}
.pcnav h2{font-size:22px;font-weight:400;margin:0 10px 18px}
.pcnav i{font-style:normal;padding:10px 12px;border-radius:10px;color:var(--ink2);font-size:15px}.pcnav i.on{background:var(--high);color:var(--ink)}
.pcm{flex:1;padding:36px 48px}.pcm h1{font-size:26px;font-weight:500;margin:0 0 6px}
.plist{margin-top:26px;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.pr{display:grid;grid-template-columns:36px 140px 1fr 90px 80px 120px;align-items:center;gap:12px;padding:16px 20px;border-top:1px solid var(--line);font-size:15px}
.pr:first-child{border-top:0}.pr b{font-weight:500}.pr .rl{color:var(--ink2)}
.pr .av{width:36px;height:36px;border-radius:10px;background:var(--high);display:grid;place-items:center;color:var(--ink2)}
.pr .st{display:flex;align-items:center;gap:6px;color:var(--ink2);font-size:14px}.pr .st i{width:7px;height:7px;border-radius:50%;background:var(--ok)}
.pr.off{opacity:.5}.pr.off .st i{background:var(--ink3)}
.pr .btn.s{justify-self:end}
.badge{justify-self:start;padding:3px 10px;border-radius:12px;font-size:13px;color:var(--brass);border:1px solid var(--brass)}
.tip{margin-top:16px}
.chip.adm{color:var(--brass);border-color:color-mix(in srgb,var(--brass) 55%,transparent)}
.bgpg{position:absolute;left:50%;top:80px;transform:translateX(-50%);width:440px;height:620px}
.bgpg>*{width:100%;height:100%}
'''
PC = ('PC 设置 › 平板：管理员可以有多个；在线的能设为管理员，管理员那行能撤销（左夜场 · 右日场）', pc(), pc())
TAB = ('平板游戏中：管理员顶栏多一个「管理员」，点它弹出设备列表，可设为/撤销管理员 · 右：非管理员没有这个标识', tab(True), tab(False))
DL = ('下载完成：大对号和每行对号都改成圆圈里的绿色对号（左夜场 · 右日场）', dl_done(), dl_done())
body = f'<div class="pair"><h3>{PC[0]}</h3><section class="pc night">{PC[1]}</section><section class="pc day">{PC[2]}</section></div>'
body += f'<div class="pair"><h3>{TAB[0]}</h3><section class="ipad night">{TAB[1]}</section><section class="ipad night">{TAB[2]}</section></div>'
body += f'<div class="pair"><h3>{DL[0]}</h3><section class="ipad night">{DL[1]}</section><section class="ipad day">{DL[2]}</section></div>'
open('v9.html', 'w', encoding='utf-8').write(HEAD.format(title='平板 v9 管理员', css=gen5.CSS + gen5.GLASS + '.amb{display:none}' + gen7.CSS + CSS) + body + '</body></html>')
print(3, 'screens')
