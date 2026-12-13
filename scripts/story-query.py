"""只读查询已安装的剧本包，开局时救急用。输出不含剧情正文。

  python scripts/story-query.py groups  年轮                  # 线索分组和张数
  python scripts/story-query.py cards   年轮 第一轮尸体线索    # 导出该组卡面到 .local/show/
  python scripts/story-query.py reading 年轮                  # 每个角色的总页数和第一次停在第几页
"""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("LOCALAPPDATA", "")) / "LocalDm"
STOP = re.compile(r"(?:不要|请勿|勿)(?:提前)?翻[开看]|才能翻开下一页|所有人翻开下一页|提示翻开下一页")


def load(title):
    found = []
    for path in sorted((DATA / "packages").glob("*.json")):
        if path.name.endswith(".flow.json"):
            continue
        package = json.loads(path.read_text(encoding="utf-8-sig"))
        if title in package["Title"]:
            found.append(package)
    if len(found) != 1:
        sys.exit(f"「{title}」匹配到 {len(found)} 个剧本包，需要正好 1 个")
    return found[0]


def role_pages(package, role):
    """按原稿顺序合并同一页的文字。"""
    spans = {span["SpanId"]: span for span in package["Spans"]}
    pages = {}
    for span_id in role["SourceSpanIds"]:
        span = spans[span_id]
        pages.setdefault((span["FileId"], span["PageNumber"]), []).append(span["OriginalText"])
    return ["\n".join(texts) for texts in pages.values()]


def first_stop(pages):
    return next((number for number, text in enumerate(pages, 1) if STOP.search(text)), None)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=("groups", "cards", "reading"))
    parser.add_argument("title")
    parser.add_argument("group", nargs="?")
    args = parser.parse_args()
    package = load(args.title)
    tablet = package["Tablet"]
    cards = sorted(tablet["Cards"].values(), key=lambda card: card["SourceOrder"])

    if args.action == "groups":
        for group in tablet["Groups"]:
            print(group, sum(card["GroupName"] == group for card in cards), "张")
    elif args.action == "reading":
        for role in package["Roles"]:
            pages = role_pages(package, role)
            stop = first_stop(pages)
            print(role["RoleId"], f"共 {len(pages)} 页，", f"第一次停在第 {stop} 页" if stop else "没识别到停止提示")
    else:
        chosen = [card for card in cards if card["GroupName"] == args.group]
        if not chosen:
            sys.exit("没有这个分组，先用 groups 查看")
        assets = DATA / "assets" / tablet["AssetRootFingerprint"]
        out = ROOT / ".local" / "show" / package["PackageId"] / args.group
        out.mkdir(parents=True, exist_ok=True)
        for card in chosen:
            for side in ("Front", "Back"):
                asset_id = card[f"{side}AssetId"]
                if not asset_id:
                    continue
                source = assets / tablet["Assets"][asset_id]["RelativePath"]
                target = out / f"{card['DisplayName']}-{side.lower()}{source.suffix}"
                shutil.copyfile(source, target)
                print(target.as_posix(), "需指定角色" if card["RequiresGrant"] else "")


if __name__ == "__main__":
    main()
