"""用原始压缩包根目录的干净扫描件覆盖 4 个坏原件（用户 12-18 授权直接覆盖，不备份）。"""
import hashlib, zipfile
from pathlib import Path

STORY = Path(__file__).resolve().parents[2] / 'stories' / '请将我深埋'
MAP = {  # 压缩包根目录成员 -> 解压目录里的坏文件
    '森田木果.jpg': '2.线索/梦境片段/森田木果.jpg',
    '高海敏.jpg': '2.线索/梦境片段/高海敏.jpg',
    '环境线索（6份）.jpg': '2.线索/环境线索（6份）/环境线索（6份）.jpg',
    'doc03700120211010161154_001_01x02.jpg': '3.开本资料/海报/doc03700120211010161154_001_01x02.jpg',
}


def name(info):
    try:
        return info.filename.encode('cp437').decode('gbk')
    except (UnicodeEncodeError, UnicodeDecodeError):
        return info.filename


with zipfile.ZipFile(STORY / '原始素材.zip') as z:
    members = {name(i): i for i in z.infolist() if not i.is_dir()}
    for src, dst in MAP.items():
        data = z.read(members[src])
        target = STORY / dst
        assert target.exists(), dst
        old = hashlib.sha256(target.read_bytes()).hexdigest()[:12]
        target.write_bytes(data)
        print(dst, old, '->', hashlib.sha256(data).hexdigest()[:12])
