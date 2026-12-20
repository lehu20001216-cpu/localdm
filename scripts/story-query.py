"""只读查询已安装的剧本包，开局时救急用。输出不含剧情正文。

  python scripts/story-query.py groups  年轮                  # 线索分组和张数
  python scripts/story-query.py cards   年轮 第一轮尸体线索    # 导出该组卡面到 .local/show/
  python scripts/story-query.py reading 年轮                  # 每个角色的总页数和第一次停在第几页
  python scripts/story-query.py steps   年轮                  # 每个环节对应手册哪几页（SourceRef）
  python scripts/story-query.py page    年轮 手册 14           # 把原件某页渲染成图，导出到 .local/show/
  python scripts/story-query.py errata  年轮                  # 把勘误文档转成文字，导出到 .local/show/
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
        if title in package.get("Title", ""):  # *.tablet.private.json 等附属文件没有 Title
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
    parser.add_argument("action", choices=("groups", "cards", "reading", "steps", "page", "errata"))
    parser.add_argument("title")
    parser.add_argument("group", nargs="?", help="cards：分组名；page：原件文件名里的关键字")
    parser.add_argument("number", nargs="?", type=int, help="page：PDF 页码（即 SourceRef 里的「平板第 N 页」）")
    args = parser.parse_args()
    package = load(args.title)
    tablet = package["Tablet"]
    cards = sorted(tablet["Cards"].values(), key=lambda card: card["SourceOrder"])
    show = ROOT / ".local" / "show" / package["PackageId"]

    if args.action == "steps":
        for phase in package["Phases"]:
            print(phase["PhaseId"], "|", phase["Title"], "|", phase.get("SourceRef") or "无出处")
    elif args.action == "page":
        pdfs = [f for f in package["SourceFiles"]
                if args.group and args.group in f["FileId"] and f["PrivatePath"].lower().endswith(".pdf")]
        if len(pdfs) != 1:
            sys.exit(f"「{args.group}」匹配到 {len(pdfs)} 个 PDF 原件，需要正好 1 个")
        if not args.number or not 1 <= args.number <= pdfs[0]["PageCount"]:
            sys.exit(f"页码要在 1–{pdfs[0]['PageCount']} 之间")
        import pymupdf
        source = Path(pdfs[0]["PrivatePath"])
        target = show / "pages" / f"{source.stem}-p{args.number}.png"
        target.parent.mkdir(parents=True, exist_ok=True)
        pymupdf.open(source)[args.number - 1].get_pixmap(dpi=110).save(target)
        print(target.as_posix())
    elif args.action == "errata":
        story_dir = Path(os.path.commonpath([f["PrivatePath"] for f in package["SourceFiles"]]))
        found = sorted(story_dir.rglob("*勘误*.docx"))
        if not found:
            sys.exit(f"{story_dir} 下没有勘误文档")
        import docx
        show.mkdir(parents=True, exist_ok=True)
        for source in found:
            target = show / f"{source.stem}.txt"
            target.write_text("\n".join(p.text for p in docx.Document(str(source)).paragraphs if p.text.strip()), encoding="utf-8")
            print(target.as_posix())
    elif args.action == "groups":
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
        out = show / args.group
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
