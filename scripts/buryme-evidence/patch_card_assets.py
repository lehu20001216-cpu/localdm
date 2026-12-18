"""只修 3 张坏卡面：用已覆盖的干净原件替换软件资产文件，并改这 3 个资产登记的哈希和像素尺寸。
包的 SourceFiles 哈希不动（审核指纹依赖它），其他资产、流程、存档一概不动。改完需重启 PC 端。"""
import hashlib, os, re, shutil
from pathlib import Path
from PIL import Image

REPO = Path(__file__).resolve().parents[2]
STORY = REPO / 'stories' / '请将我深埋'
DATA = Path(os.environ['LOCALAPPDATA']) / 'LocalDm'
ASSET_ROOT = DATA / 'assets' / 'b2e11e139138101fabedb7cc9ca6af5fe3de3ad14d4df8084afb6e9bfe5a27e7'
MANIFESTS = [DATA / 'packages' / 'pkg-37327a10beae-1.json', DATA / 'assets' / 'pkg-37327a10beae.tablet.private.json']
FIX = {  # 资产 id -> 干净原件
    '梦境片段-2-front': '2.线索/梦境片段/森田木果.jpg',
    '梦境片段-6-front': '2.线索/梦境片段/高海敏.jpg',
    '环境线索（6份）-6-front': '2.线索/环境线索（6份）/环境线索（6份）.jpg',
}
Image.MAX_IMAGE_PIXELS = None

texts = {p: p.read_text(encoding='utf-8-sig') for p in MANIFESTS}
for asset_id, rel in FIX.items():
    src = STORY / rel
    data = src.read_bytes()
    new = hashlib.sha256(data).hexdigest()
    w, h = Image.open(src).size
    for p, s in texts.items():
        start = re.search(rf'"AssetId":\s*"{re.escape(asset_id)}"', s).start()
        end = s.index('}', s.index('"PixelHeight"', start))  # 资产对象里 PixelHeight 在 CropRegion 等嵌套对象之后
        block = s[start:end]
        rel_path = re.search(r'"RelativePath":\s*"([^"]+)"', block).group(1)
        patched = re.sub(r'("(?:Source)?ContentHash":\s*")[0-9a-f]{64}"', rf'\g<1>{new}"', block)
        patched = re.sub(r'("PixelWidth":\s*)\d+', rf'\g<1>{w}', patched)
        patched = re.sub(r'("PixelHeight":\s*)\d+', rf'\g<1>{h}', patched)
        assert patched.count(new) == 2, (p.name, asset_id)
        texts[p] = s[:start] + patched + s[end:]
    shutil.copyfile(src, ASSET_ROOT / rel_path)
    print(asset_id, '->', new[:12], f'{w}x{h}', rel_path)

for p, s in texts.items():
    p.write_text(s, encoding='utf-8')
print('patched', [p.name for p in MANIFESTS])
