"""手册 § 与 flow.json 环节对照（只输出编号和计数，不输出原文）。
用法：python scripts/handbook-traceability.py <输出.json> <输出表格.md> [包 id，默认请将我深埋]
计数列是关键词启发式，缺口列要人工复核。"""
import json, os, re, sys
from collections import defaultdict

PKG_ID = sys.argv[3] if len(sys.argv) > 3 else 'pkg-37327a10beae-1'
PK = os.path.join(os.environ['LOCALAPPDATA'], 'LocalDm', 'packages', PKG_ID)
d = json.load(open(PK + '.json', encoding='utf-8'))
flow = json.load(open(PK + '.flow.json', encoding='utf-8'))
segs = [s for s in d['Segments'] if s['SegmentId'].startswith('seg-' + flow['Layering']['OrganizerGroup'] + '-p')]

# 按 § 切分：带页码与可见性
SEC = re.compile(r'(?m)^(?:#+\s*)?(\d(?:\.\d+){1,2})(?=\s|[\u4e00-\u9fff])')
sections = defaultdict(lambda: {'pages': set(), 'vis': set(), 'text': ''})
cur = '0'
for s in segs:
    page = int(s['SegmentId'].rsplit('-p', 1)[1])
    text = s['OriginalText']
    pos = 0
    for m in SEC.finditer(text):
        sections[cur]['text'] += text[pos:m.start()]
        if pos < m.start() or not sections[cur]['pages']:
            sections[cur]['pages'].add(page); sections[cur]['vis'].add(s['Visibility'])
        cur = m.group(1); pos = m.start()
    sections[cur]['text'] += text[pos:]
    sections[cur]['pages'].add(page); sections[cur]['vis'].add(s['Visibility'])

def count(p, t): return len(re.findall(p, t))
VIS = {0: '公开', 1: '私有', 2: '真相'}
steps = {st['StepId']: st for st in flow['Steps']}
sec_to_steps = defaultdict(list)
for st in flow['Steps']:
    for ref in re.findall(r'§(\d(?:\.\d+){1,2})', st['SourceRef']):
        sec_to_steps[ref].append(st['StepId'])
    # 「§2.1 末–§2.2」这类范围
    for a, b in re.findall(r'§(\d\.\d+)[^§]*–§(\d\.\d+)', st['SourceRef']):
        for k in sections:
            if a <= k <= b and st['StepId'] not in sec_to_steps[k]:
                sec_to_steps[k].append(st['StepId'])

rows = []
for k in sorted(sections, key=lambda x: [int(p) for p in x.split('.')]):
    if k == '0' or k.startswith('0.'):
        continue
    sec = sections[k]; t = sec['text']
    feats = {
        '话术': count(r'DM话术|D话术', t),
        '规则句': count(r'注意|切记|请勿|一定|不要|不能|无论', t),
        '计时': count(r'\d+\s*[-~—–]?\s*\d*\s*分钟|小时', t),
        '分支': count(r'如果|若|平票|视.{0,8}决定|仅需要触发一个', t),
        '关键词触发': count(r'关键词|提到', t),
        '音频': count(r'BGM|音频|录音|曲目', t),
        '发卡': count(r'发放|发给', t),
    }
    sids = sec_to_steps.get(k, []) or sec_to_steps.get(k.rsplit('.', 1)[0], []) or (['step-4.2'] if k == '4.3' else [])
    have = defaultdict(int)
    for sid in sids:
        st = steps[sid]
        have['rules'] += len(st.get('PhaseRules') or [])
        have['cp'] += len(st.get('Checkpoints') or [])
        have['audio'] += len(st.get('AudioCues') or [])
        have['errata'] += len(st.get('PhaseErrata') or [])
        have['public'] += len(st.get('PublicSegmentIds') or []) + len(st.get('PublicGroups') or [])
    vis = '/'.join(VIS[int(v)] for v in sorted(sec['vis']))
    pages = sorted(sec['pages'])
    hidden = '真相' in vis
    gaps = []
    if not sids: gaps.append('无对应环节')
    if feats['话术'] and have['public'] == 0:
        gaps.append('话术未绑定' + ('且揭晓前对主持隐藏' if hidden else '（仅检索可达）'))
    if feats['分支'] and sids: gaps.append('分支只在 Hint 文字')
    if feats['计时'] and sids: gaps.append('计时无结构字段')
    rows.append((k, f"p{pages[0]}–p{pages[-1]}" if len(pages) > 1 else f"p{pages[0]}", vis, feats, sids, dict(have), gaps))

md = ['| § | 手册页 | 可见性 | 手册里有（计数） | 对应环节 | 环节已声明（规则/卡点/音频/勘误/绑定话术） | 缺口 |', '|---|---|---|---|---|---|---|']
for r in rows:
    h = r[5]
    md.append(f"| {r[0]} | {r[1]} | {r[2]} | {' '.join(f'{a}{b}' for a, b in r[3].items() if b) or '-'} | {'、'.join(r[4]) or '-'} | {h.get('rules',0)}/{h.get('cp',0)}/{h.get('audio',0)}/{h.get('errata',0)}/{h.get('public',0)} | {'；'.join(r[6]) or '-'} |")
open(sys.argv[2], 'w', encoding='utf-8').write('\n'.join(md) + '\n')
out = sys.argv[1]
with open(out, 'w', encoding='utf-8') as f:
    json.dump([{'sec': r[0], 'pages': r[1], 'vis': r[2], 'feats': r[3], 'steps': r[4], 'have': r[5], 'gaps': r[6]} for r in rows], f, ensure_ascii=False, indent=1)
print(len(rows), 'sections')
for r in rows:
    print(r[0], r[1], r[2], ' '.join(f'{a}{b}' for a, b in r[3].items() if b), '|', ','.join(r[4]) or '-', '|', r[5], '|', '；'.join(r[6]))
unmapped = [sid for sid in steps if not any(sid in v for v in sec_to_steps.values())]
print('steps without § match:', unmapped)
