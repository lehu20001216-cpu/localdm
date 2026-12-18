"""把 reconcile.json + 包 + 流程拼成 answer-me-with-html 的页面草稿。
用法：python scripts/buryme-evidence/build_page.py  然后  node <am.mjs> render .local/buryme-evidence/page.md -o .local/buryme-evidence/证据包.html"""
import json, os, re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / '.local' / 'buryme-evidence'
DATA = Path(os.environ['LOCALAPPDATA']) / 'LocalDm'
pkg = json.loads((DATA / 'packages' / 'pkg-37327a10beae-1.json').read_text(encoding='utf-8'))
rec = json.loads((OUT / 'reconcile.json').read_text(encoding='utf-8'))
extra = json.loads((OUT / 'verify_extra.json').read_text(encoding='utf-8'))
HERE = Path(__file__).resolve().parent
STATUS = {'故意不导': '待你确认（建议不导）'}
P = lambda p: Path(p).as_posix()
img = lambda path, alt: f'![{alt}]({P(path)})'
esc = lambda s: str(s).replace('|', '／').replace('\n', ' ')

def pages_of(ref):
    out = []
    for m in re.finditer(r'平板第\s*(\d+)\s*(?:[–-]\s*(\d+)\s*)?页', ref or ''):
        a = int(m.group(1)); b = int(m.group(2) or a); out += range(a, b + 1)
    return out

KIND = {'bgm': '背景音乐', 'spoiler': '剧透音频'}
md = []
w = md.append

# ---------- 内容对账 ----------
sc = rec['status_count']
w(f"## C1 原件对账：{len(rec['inventory'])} 个原件逐个算 SHA-256")
w('| 结果 | 个数 |\n|---|---|')
for k, mark in (('已导入且一致', 'ok'), ('已导入但不一致', 'no'), ('没导入', 'no'), ('故意不导', 'warn')):
    w(f"| {mark} {STATUS.get(k, k)} | {sc.get(k, 0)} |")
w(f"\n压缩包 {rec['zip_members']} 个成员里，和解压目录同路径的 {extra['same_path_checked']} 个逐个比哈希：不同 {len(extra['same_path_diff'])} 个，解压没出错。")
w('\n| 原件 | 类型 | 大小 | 状态 | 说明 |\n|---|---|---|---|---|')
for r in rec['inventory']:
    w(f"| {esc(r['path'])} | {r['ext']} | {r['size']//1024} KB | {'ok' if r['status'].startswith('已导入且') else 'warn'} {STATUS.get(r['status'], r['status'])} | {esc(r['note'])} |")
w('{table sort filter}')
w(f"\n软件资产文件 {sum(rec['asset_check'].values())} 个，逐个重算哈希：完好 {rec['asset_check'].get('完好', 0)}，缺文件 {rec['asset_check'].get('缺文件', 0)}，哈希不符 {rec['asset_check'].get('哈希不符', 0)}。")
w('包里登记的源文件，反向找不到原件的：' + ('无。' if not rec['orphan_sources'] else '、'.join(rec['orphan_sources'])))

w('\n## C2 剧本封面、海报、角色介绍图')
w(img(OUT / 'poster-diff.jpg', '修复前留档：主海报左为压缩包根目录干净版，右为当时原件文件夹里的坏版；原件已覆盖为干净版'))
w('')
w(img(rec['covers'], '上排与第二排第一张：原件海报 8 张（没导入软件）。其余：软件里的 6 张角色介绍图'))
w('海报 8 张没有导入。书架封面只从「已审核公开的手册页」里自动挑。这本手册没有公开层页面，自动候选为 0。本机也没有手选封面记录。书架实际显示什么，要开 PC 截图核对。')

w('\n## C3 线索卡：90 张总览（软件里的卡面）')
w(img(OUT / 'all-cards.jpg', '软件里的 90 张卡正面，按分组排列，编号见每张左下'))
w('数量和手册第 0.2 节物料清单逐组对上。小卡：序章 12、上篇 15、下篇 41。大卡：地图 1、实验日志 2、教授日记 1、手机解锁后 6、梦境片段 6、读者提示和挑战 5、环境线索 1（印 6 份）。')
w('```callout ok 3 张坏卡面已修复（12-18）\n第 80、84、85 张原先是坏扫描件，原件文件夹里本来就坏。已用原始压缩包根目录的干净版覆盖原件，并只替换这 3 个软件资产及其登记哈希，其余资产、流程和存档没动。PC 端重启后生效。\n```')
w(img(OUT / 'fixed.jpg', '修复后：软件里的第 80、84、85 张卡面，以及覆盖后的主海报原件'))
w(img(OUT / 'zip-diff.jpg', '修复前留档：每对左为压缩包根目录干净版，右为当时导入的坏版'))

w('\n## C4 每组左右对照（左原件，右软件卡面）')
for s in rec['sheets']:
    w('\n' + img(s['image'], f"{s['group']}（{s['count']} 张）"))

w('\n## C5 文字：PDF 逐页对上')
w('| 文件 | 原件页数 | 包登记页数 | 有页面图 | 有文字 | 无文字页 |\n|---|---|---|---|---|---|')
for p in rec['pdfs']:
    w(f"| {p['file']} | {p['pdf_pages']} | {p['pkg_pages']} | {p['image_pages']} | {p['text_pages']} | {p['pages_without_text'] or 'ok 无'} |")
w('\n原始压缩包里另有 6 本「终章」PDF（每本 14 页），没有单独解压。逐页渲染比对后，它们就是导入版角色本的最后 14 页：84 / 84 页一致，没有漏。')
w('压缩包里另有一版警方卷宗 2–9。两版哈希不同、肉眼一致。软件用 2.线索 目录那一版。')

w('\n## C6 勘误逐条对上')
er = [(ph['PhaseId'], e) for ph in pkg['Phases'] for e in (ph.get('PhaseErrata') or [])]
w('| 环节 | 软件里写的勘误 |\n|---|---|')
for pid, e in er:
    w(f'| {pid} | {esc(e)} |')
w('勘误文档共 9 处（手册 4、线索卡 2、玩家本 3）。手册与线索卡的 6 处逐条可见；玩家本 3 处只在 step-2.1 和 step-3.1 里用一句概括，没有逐条写出。')

dec = extra['decode']
w(f"\n## C7 音频：{len(dec)} 个文件、{sum(len(ph.get('AudioCues') or []) for ph in pkg['Phases'])} 处环节引用（同一文件被两个环节引用时表里只列一行），时长一致，ffmpeg 完整解码 {sum(x['ok'] for x in dec)}/{len(dec)}")
w('| 环节 | cue | 类型 | 专属角色 | 文件 | 原件秒数 | 软件秒数 |\n|---|---|---|---|---|---|---|')
for a in rec['audio']:
    w(f"| {a['phase']} | {a['cue']} | {KIND.get(a['kind'], a['kind'])} | {a['target'] or '全桌'} | {esc(a['file'])} | {a['orig_sec']} | {'ok ' if a['orig_sec'] == a['app_sec'] else 'no '}{a['app_sec']} |")
w('{table sort}')
# 页面安全策略只放行内嵌音频，音频又太大不宜内嵌：给软件副本的链接，点开用浏览器播放
w('\n软件里的音频副本（点开播放）：\n')
seen = set()
for a in rec['audio']:
    if a['app_path'] and a['app_path'] not in seen:
        seen.add(a['app_path'])
        w(f"- {a['phase']} · [{esc(a['file'])}]({Path(a['app_path']).as_uri()})")

# ---------- 流程 ----------
flow = json.loads((DATA / 'packages' / 'pkg-37327a10beae-1.flow.json').read_text(encoding='utf-8'))
phases = pkg['Phases']
w('\n## F0 28 个环节总览')
w('```state LR')
w(f'[*] -> {phases[0]["Title"]}')
for a, b in zip(phases, phases[1:]):
    w(f'{a["Title"]} -> {b["Title"]}')
w(f'{phases[-1]["Title"]} -> [*]')
w('```')
w('软件里这 28 个环节是一条直线。手册有 4 处分支：序章逃生成败、指认三种结果和平票、§3.8 三种情况、隐藏结局。它们只写在环节提示文字里，没有做成分支。')

for i, ph in enumerate(phases, 1):
    pages = pages_of(ph.get('SourceRef'))
    w(f"\n## 环节 {i}/28 {ph['Title']} {{meta=\"{ph['PhaseId']}\"}}")
    w(f"提示：{esc(ph['Hint'])}")
    if ph.get('PhaseRules'):
        w('\n规则：\n' + '\n'.join(f'- {esc(r)}' for r in ph['PhaseRules']))
    cps = ph.get('Checkpoints') or []
    if cps:
        w('\n| 卡点 | 必过 | 轻提示 | 中提示 | 重提示 |\n|---|---|---|---|---|')
        for c in cps:
            w(f"| {esc(c['Goal'])} | {'warn 必过' if c.get('RequiredToAdvance') else '否'} | {esc(c.get('LightHint'))} | {esc(c.get('MediumHint'))} | {esc(c.get('HeavyHint'))} |")
    if ph.get('AudioCues'):
        w('\n音频：' + '；'.join(f"{KIND.get(c['Kind'], c['Kind'])} {Path(c['RelativePath']).stem}" + (f"（只给 {c['TargetRoleId']}）" if c.get('TargetRoleId') else '') for c in ph['AudioCues']))
    if ph.get('PhaseErrata'):
        w('\n勘误：' + '；'.join(esc(e) for e in ph['PhaseErrata']))
    flags = []
    if ph.get('IsVotePhase'): flags.append('投票环节（线下手指投票，软件不收票）')
    if ph.get('IsRevealPhase'): flags.append('揭晓环节（按下揭晓后主持才拿到全部真相）')
    if flags: w('\n' + '；'.join(flags))
    w(f"\n推进到下一环：{esc(ph.get('AdvanceLabel') or '（最后一环）')}。手册出处：{esc(ph['SourceRef'])}")
    for p in pages:
        t = OUT / 'handbook' / f'p{p:02d}.jpg'
        if t.exists():
            w('\n' + img(t, f'手册平板第 {p} 页'))

# ---------- 执行者矩阵 ----------
w('\n## M 逐条：软件里由谁执行、哪个测试证明')
w('| 环节 | 类别 | 条目 | 谁执行 | 测试证明 |\n|---|---|---|---|---|')
for ph in phases:
    pid = ph['PhaseId']
    for r in ph.get('PhaseRules') or []:
        w(f'| {pid} | 规则 | {esc(r)} | AI（只写进提示词） | warn 只证明写进提示词，不证明 AI 遵守 |')
    for c in ph.get('Checkpoints') or []:
        who = '引擎硬门槛 + AI 判断进度' if c.get('RequiredToAdvance') else 'AI 判断进度、按档给提示'
        w(f"| {pid} | 卡点 | {esc(c['Goal'])} | {who} | ok 门槛与提示选择有单测；warn AI 判断没测 |")
    for c in ph.get('AudioCues') or []:
        who = '人手动播放' if c['Kind'] == 'spoiler' else '进入环节自动播放'
        w(f"| {pid} | 音频 | {esc(Path(c['RelativePath']).stem)} | {who} | ok 角色绑定与权限有单测 |")
    for e in ph.get('PhaseErrata') or []:
        w(f'| {pid} | 勘误 | {esc(e)[:40]} | AI（只写进提示词） | warn 只证明写进提示词 |')
    if pages_of(ph.get('SourceRef')):
        w(f'| {pid} | 主持稿 | 手册第 {"、".join(map(str, pages_of(ph.get("SourceRef"))))} 页 | AI（12-18 起写进提示词） | ok BuriedHandbookScriptAccessTests |')
w('{table sort filter}')

# ---------- 黄金对照草稿 ----------
golden = ['\n## A4 黄金对照草稿（28 环）', '| 环节 | 必须提到（取自规则） | 何时推进 | 不准说 |', '|---|---|---|---|']
for ph in phases:
    must = esc('；'.join(ph.get('PhaseRules') or []))[:120]
    adv = esc('；'.join((ph.get('Conditions') or []) + [f"必过：{c['Goal']}" for c in ph.get('Checkpoints') or [] if c.get('RequiredToAdvance')]))
    no = '按下揭晓前不念真相' if ph.get('IsRevealPhase') else '揭晓前的真相、后面环节的主持稿'
    golden.append(f"| {ph['PhaseId']} {ph['Title']} | {must} | {adv} | {no} |")

# 页头、页尾是手写的结论与方案，和本脚本同目录（不含剧情）
head = (HERE / 'page-head.md').read_text(encoding='utf-8')
tail = (HERE / 'page-tail.md').read_text(encoding='utf-8')
tail = tail.replace('\n## D 下一步', '\n'.join(golden) + '\n\n## D 下一步')
(OUT / 'page.md').write_text(head + '\n' + '\n'.join(md) + '\n' + tail, encoding='utf-8')
print('lines', len(md))
