"""补充核验：压缩包成员与解压文件同路径比哈希；主海报两版并排；软件音频完整解码。
用法：python scripts/buryme-evidence/verify_extra.py（先跑 reconcile.py）"""
import hashlib, io, json, subprocess, zipfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parents[2]
STORY = REPO / 'stories' / '请将我深埋'
OUT = REPO / '.local' / 'buryme-evidence'
Image.MAX_IMAGE_PIXELS = None
rec = json.loads((OUT / 'reconcile.json').read_text(encoding='utf-8'))


def name(info):
    try:
        return info.filename.encode('cp437').decode('gbk')
    except (UnicodeEncodeError, UnicodeDecodeError):
        return info.filename


same_path = []
with zipfile.ZipFile(STORY / '原始素材.zip') as z:
    members = {name(i): i for i in z.infolist() if not i.is_dir()}
    for n, info in members.items():
        local = STORY / n
        if local.exists():
            zh = hashlib.sha256(z.read(info)).hexdigest()
            lh = hashlib.sha256(local.read_bytes()).hexdigest()
            same_path.append({'path': n, 'zip_size': info.file_size, 'local_size': local.stat().st_size, 'same': zh == lh})
    # 主海报：压缩包根目录版 vs 解压版
    font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 18)
    a = Image.open(io.BytesIO(z.read(members['doc03700120211010161154_001_01x02.jpg']))).convert('RGB')
    b = Image.open(STORY / '3.开本资料/海报/doc03700120211010161154_001_01x02.jpg').convert('RGB')
    tiles = [im.resize((int(im.width * 520 / im.height), 520)) for im in (a, b)]
    sheet = Image.new('RGB', (sum(t.width for t in tiles) + 30, 560), 'white')
    d = ImageDraw.Draw(sheet)
    sheet.paste(tiles[0], (10, 10)); sheet.paste(tiles[1], (20 + tiles[0].width, 10))
    d.text((10, 532), '压缩包根目录版', fill='black', font=font)
    d.text((20 + tiles[0].width, 532), '解压版（3.开本资料/海报）', fill='black', font=font)
    sheet.save(OUT / 'poster-diff.jpg', quality=82)

decode = []
for a in rec['audio']:
    if a['app_path']:
        r = subprocess.run(['ffmpeg', '-v', 'error', '-i', a['app_path'], '-f', 'null', '-'], capture_output=True, text=True, encoding='utf-8', errors='replace')
        decode.append({'file': a['file'], 'ok': r.returncode == 0 and not r.stderr.strip(), 'err': r.stderr.strip()[:200]})

diff = [s for s in same_path if not s['same']]
result = {'same_path_checked': len(same_path), 'same_path_diff': diff, 'decode': decode}
(OUT / 'verify_extra.json').write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding='utf-8')
print('同路径比对', len(same_path), '不同', len(diff))
for s in diff:
    print('  ', s)
print('解码', sum(x['ok'] for x in decode), '/', len(decode), [x for x in decode if not x['ok']])
