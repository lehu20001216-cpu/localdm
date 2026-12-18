"""《请将我深埋》导入对账：原件清单 + 与已装包逐件对账 + 卡面左右样张。
用法：python scripts/buryme-evidence/reconcile.py
输出到 .local/buryme-evidence/（已被 .gitignore 忽略，含原件缩略图，不提交）。"""
import hashlib, json, os
from collections import Counter, defaultdict
from pathlib import Path

import fitz  # PyMuPDF
from mutagen.mp3 import MP3
from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parents[2]
STORY = REPO / 'stories' / '请将我深埋'
DATA = Path(os.environ['LOCALAPPDATA']) / 'LocalDm'
PKG_ID = 'pkg-37327a10beae-1'
OUT = REPO / '.local' / 'buryme-evidence'
OUT.mkdir(parents=True, exist_ok=True)
Image.MAX_IMAGE_PIXELS = None

pkg = json.loads((DATA / 'packages' / f'{PKG_ID}.json').read_text(encoding='utf-8'))
tab = pkg['Tablet']
ASSET_ROOT = DATA / 'assets' / tab['AssetRootFingerprint']
FONT = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 18)


def sha(p: Path) -> str:
    h = hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


# 1. 原件清单
inventory = []
for p in sorted(STORY.rglob('*')):
    if p.is_file():
        inventory.append({'path': p.relative_to(STORY).as_posix(), 'ext': p.suffix.lower().lstrip('.'),
                          'size': p.stat().st_size, 'sha256': sha(p)})
by_sha = defaultdict(list)
for it in inventory:
    by_sha[it['sha256']].append(it)

# 2. 包里引用的源
src_by_hash = defaultdict(list)
for f in pkg['SourceFiles']:
    src_by_hash[f['ContentHash']].append(f)
asset_src_hash = Counter(a['SourceContentHash'] for a in tab['Assets'].values())
cue_paths = {c['RelativePath']: (ph['PhaseId'], c) for ph in pkg['Phases'] for c in ph.get('AudioCues') or []}

INTENTIONAL = {  # 故意不导：路径前缀 -> 理由
    '原始素材.zip': '原始压缩包：按成员逐个对账，见 zip_missing',
    '3.开本资料/海报/': '宣传海报：开局前印刷张贴用，软件封面只取已审核公开的手册页',
    '3.开本资料/目前发现的勘误（9.17）.docx': '勘误文档：逐条写进各环节 PhaseErrata（见勘误对照）',
    '3.开本资料/BGM/官方建议歌单Bgm链接网址.txt': '歌单链接说明，非游戏内容',
    '3.开本资料/BGM/歌单顺序.jpg': '歌单顺序图，已体现在各环节 AudioCues',
    '3.开本资料/BGM/微信图片_20210924064725.jpg': '歌单截图，非游戏内容',
}

rows = []
for it in inventory:
    path, h = it['path'], it['sha256']
    status, note = None, ''
    if path in cue_paths or path.startswith('3.开本资料/BGM/') or path.startswith('3.开本资料/音频/'):
        copy = DATA / 'audio' / path
        if path in cue_paths:
            if not copy.exists():
                status, note = '没导入', '环节引用了，但软件音频目录里没有这个文件'
            elif sha(copy) == h:
                status, note = '已导入且一致', f'{cue_paths[path][0]} / {cue_paths[path][1]["CueId"]}'
            else:
                status, note = '已导入但不一致', '软件里的副本哈希不同'
    if status is None and h in src_by_hash:
        status, note = '已导入且一致', '、'.join(sorted({f['FileId'] for f in src_by_hash[h]}))[:80]
    if status is None and asset_src_hash.get(h):
        status, note = '已导入且一致', f'{asset_src_hash[h]} 个资产以它为源'
    if status is None:
        for prefix, why in INTENTIONAL.items():
            if path == prefix or path.startswith(prefix):
                status, note = '故意不导', why
    if status is None:
        status, note = '没导入', ''
    rows.append({**it, 'status': status, 'note': note})

# 压缩包逐成员对账：解压目录里有同哈希文件，或包里以它为源，才算覆盖
import zipfile
zip_rows = []
with zipfile.ZipFile(STORY / '原始素材.zip') as z:
    for info in z.infolist():
        if info.is_dir():
            continue
        try:
            name = info.filename.encode('cp437').decode('gbk')
        except (UnicodeEncodeError, UnicodeDecodeError):
            name = info.filename
        h = hashlib.sha256(z.read(info)).hexdigest()
        in_pkg = h in src_by_hash or asset_src_hash.get(h) or any(r['sha256'] == h and r['status'] == '已导入且一致' for r in rows)
        zip_rows.append({'member': name, 'size': info.file_size, 'sha256': h,
                         'extracted': h in by_sha, 'imported': bool(in_pkg)})
zip_missing = {}
for r in zip_rows:
    if not r['imported']:
        zip_missing.setdefault(r['sha256'], r)

# 包里登记的源文件在磁盘上找不到对应原件（反向对账）
orig_hashes = {it['sha256'] for it in inventory}
orphan_sources = [f['FileId'] for f in pkg['SourceFiles'] if f['ContentHash'] not in orig_hashes]

# 3. 软件资产文件本身是否完好
asset_check = Counter()
asset_bad = []
for a in tab['Assets'].values():
    p = ASSET_ROOT / a['RelativePath']
    if not p.exists():
        asset_check['缺文件'] += 1; asset_bad.append((a['AssetId'], '缺文件'))
    elif sha(p) != a['ContentHash']:
        asset_check['哈希不符'] += 1; asset_bad.append((a['AssetId'], '哈希不符'))
    else:
        asset_check['完好'] += 1
kind_names = {0: '卡正面', 1: '卡背面', 2: '角色本页', 3: '手册页', 4: '真相页', 5: '角色介绍图'}
asset_kinds = Counter(kind_names[a['Kind']] for a in tab['Assets'].values())

# 4. PDF 页数与资产页数、文本页覆盖
pdfs = []
spans_by_file_page = Counter((s['FileId'], int(s['PageNumber'])) for s in pkg['Spans'])
for f in pkg['SourceFiles']:
    if not f['PrivatePath'].lower().endswith('.pdf'):
        continue
    orig = next((STORY / it['path'] for it in inventory if it['sha256'] == f['ContentHash']), None)
    real_pages = fitz.open(orig).page_count if orig else None
    page_assets = sorted({a['SourcePageNumber'] for a in tab['Assets'].values() if a['SourceFileId'] == f['FileId'] and a['Kind'] in (2, 3, 4)})
    text_pages = [p for p in range(1, f['PageCount'] + 1) if spans_by_file_page[(f['FileId'], p)]]
    pdfs.append({'file': f['FileId'].split('-')[0], 'pdf_pages': real_pages, 'pkg_pages': f['PageCount'],
                 'image_pages': len(page_assets), 'text_pages': len(text_pages),
                 'pages_without_text': [p for p in range(1, f['PageCount'] + 1) if p not in text_pages]})

# 5. 音频时长
audio = []
for path, (phase, cue) in sorted(cue_paths.items(), key=lambda x: x[1][0]):
    orig, copy = STORY / path, DATA / 'audio' / path
    audio.append({'phase': phase, 'cue': cue['CueId'], 'kind': cue['Kind'], 'target': cue.get('TargetRoleId'),
                  'file': Path(path).name,
                  'orig_sec': round(MP3(orig).info.length, 1) if orig.exists() else None,
                  'app_sec': round(MP3(copy).info.length, 1) if copy.exists() else None,
                  'app_path': str(copy) if copy.exists() else None})
mp3_unused = [it['path'] for it in inventory if it['ext'] == 'mp3' and it['path'] not in cue_paths]


# 6. 卡面左右样张：左原图（按 CropRegion 裁切），右软件卡面
def thumb(img, h=220):
    img = img.convert('RGB')
    return img.resize((max(1, int(img.width * h / img.height)), h))


def card_pair(card):
    front = tab['Assets'][card['FrontAssetId']]
    orig = next((STORY / it['path'] for it in inventory if it['sha256'] == front['SourceContentHash']), None)
    app = ASSET_ROOT / front['RelativePath']
    left = Image.open(orig) if orig else Image.new('RGB', (160, 220), 'red')
    if orig and front.get('CropRegion'):
        r = front['CropRegion']; left = left.crop((r['X'], r['Y'], r['Right'], r['Bottom']))
    right = Image.open(app) if app.exists() else Image.new('RGB', (160, 220), 'red')
    return thumb(left), thumb(right), (orig is not None, app.exists())


groups = defaultdict(list)
for c in sorted(tab['Cards'].values(), key=lambda c: c['SourceOrder']):
    groups[c['GroupName']].append(c)
sheets = []
for gi, (g, cards) in enumerate(groups.items()):
    pairs = [(c, *card_pair(c)) for c in cards]
    cols = 3
    cell_w = max(l.width + r.width for _, l, r, _ in pairs) + 30
    rows_n = (len(pairs) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * cell_w + 20, rows_n * 270 + 50), (245, 242, 235))
    d = ImageDraw.Draw(sheet)
    d.text((10, 10), f'{g}（{len(cards)} 张） 每格左：原件  右：软件卡面', fill='black', font=FONT)
    for i, (c, l, r, ok) in enumerate(pairs):
        x, y = 10 + (i % cols) * cell_w, 45 + (i // cols) * 270
        sheet.paste(l, (x, y)); sheet.paste(r, (x + l.width + 6, y))
        d.text((x, y + 225), f"{c['SourceOrder']}. {c['DisplayName']}" + ('' if all(ok) else '  缺图'), fill='black' if all(ok) else 'red', font=FONT)
    out = OUT / f'cards-{gi:02d}.jpg'
    sheet.save(out, quality=82)
    sheets.append({'group': g, 'count': len(cards), 'image': str(out)})

# 6b. 软件卡面总览（按分组顺序编号）
ordered = [c for cards in groups.values() for c in cards]
H, W, cols = 170, 125, 15
overview = Image.new('RGB', (cols * W + 10, ((len(ordered) + cols - 1) // cols) * (H + 18) + 10), 'white')
dr = ImageDraw.Draw(overview)
small = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 12)
for i, c in enumerate(ordered):
    im = Image.open(ASSET_ROOT / tab['Assets'][c['FrontAssetId']]['RelativePath']).convert('RGB')
    im.thumbnail((W - 5, H))
    x, y = 5 + (i % cols) * W, 5 + (i // cols) * (H + 18)
    overview.paste(im, (x, y)); dr.text((x, y + H), str(i + 1), fill='black', font=small)
overview.save(OUT / 'all-cards.jpg', quality=85)

# 7. 封面类：海报、角色介绍图、角色本首页
cover_imgs = []
for it in inventory:
    if it['path'].startswith('3.开本资料/海报/') and it['ext'] == 'jpg':
        cover_imgs.append(('海报 ' + Path(it['path']).stem, Image.open(STORY / it['path'])))
for role, intro in tab['PublicRoleIntroductions'].items():
    a = tab['Assets'].get(intro['ImageAssetId'])
    if a:
        cover_imgs.append((f'角色介绍图 {role}', Image.open(ASSET_ROOT / a['RelativePath'])))
tiles = [(n, thumb(i, 260)) for n, i in cover_imgs]
w = sum(t.width + 10 for _, t in tiles[:7]) + 10
sheet = Image.new('RGB', (max(w, 400), ((len(tiles) + 6) // 7) * 310 + 10), (245, 242, 235))
d = ImageDraw.Draw(sheet); x = y = 10
for i, (n, t) in enumerate(tiles):
    if i and i % 7 == 0:
        x, y = 10, y + 310
    sheet.paste(t, (x, y)); d.text((x, y + 265), n[:12], fill='black', font=FONT); x += t.width + 10
sheet.save(OUT / 'covers.jpg', quality=82)

# 8. 手册页缩略图（供流程图用）
hb = {a['SourcePageNumber']: ASSET_ROOT / a['RelativePath'] for a in tab['Assets'].values() if a['Kind'] == 3}
(OUT / 'handbook').mkdir(exist_ok=True)
for p, path in hb.items():
    thumb(Image.open(path), 360).save(OUT / 'handbook' / f'p{p:02d}.jpg', quality=80)

result = {'zip_members': len(zip_rows), 'zip_missing': list(zip_missing.values()), 'inventory': rows, 'status_count': Counter(r['status'] for r in rows), 'orphan_sources': orphan_sources,
          'asset_check': asset_check, 'asset_bad': asset_bad, 'asset_kinds': asset_kinds, 'pdfs': pdfs,
          'audio': audio, 'mp3_unused': mp3_unused, 'sheets': sheets, 'covers': str(OUT / 'covers.jpg'),
          'handbook_thumbs': len(hb)}
(OUT / 'reconcile.json').write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding='utf-8')
print(json.dumps({k: v for k, v in result.items() if k not in ('inventory', 'sheets')}, ensure_ascii=False, indent=1)[:4000])
print('NOT IMPORTED:', [r['path'] for r in rows if r['status'] in ('没导入', '已导入但不一致')])
