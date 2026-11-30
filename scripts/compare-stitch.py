from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

WORKTREE = Path(r"C:\Users\ASUS\.t3\worktrees\dm\t3-798a2caa-3f614259bd637f8b")
OUT = WORKTREE / ".local" / "compare-1130"
REF_MAIN = Path(r"D:\2\dev\dm")


def crop_half(im: Image.Image, side: str) -> Image.Image:
    w, h = im.size
    if w >= 2000:
        if side == "left":
            return im.crop((0, 0, w // 2, h))
        if side == "right":
            return im.crop((w // 2, 0, w, h))
    return im


def stitch(ref_path: Path, impl_path: Path, out_name: str, crop: str = "full", title_ref: str = "参考", title_impl: str = "实现") -> None:
    if not ref_path.exists() or not impl_path.exists():
        print(f"SKIP {out_name}: missing {ref_path.exists()} / {impl_path.exists()}")
        return
    r = crop_half(Image.open(ref_path).convert("RGB"), crop)
    i = Image.open(impl_path).convert("RGB")
    target_h = 720
    r_w = int(r.width * target_h / r.height)
    i_w = int(i.width * target_h / i.height)
    r = r.resize((r_w, target_h), Image.Resampling.BILINEAR)
    i = i.resize((i_w, target_h), Image.Resampling.BILINEAR)

    header = 34
    gap = 12
    canvas = Image.new("RGB", (r_w + gap + i_w, target_h + header), (24, 16, 18))
    canvas.paste(r, (0, header))
    canvas.paste(i, (r_w + gap, header))
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default()
    draw.text((12, 10), f"REF: {title_ref} ({r.width}x{r.height})", fill=(232, 204, 153), font=font)
    draw.text((r_w + gap + 12, 10), f"IMPL: {title_impl} ({i.width}x{i.height})", fill=(232, 204, 153), font=font)
    canvas.save(OUT / out_name)
    print(f"wrote {out_name}")


pairs = [
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v7/01.png", OUT / "lobby-night.png", "compare-lobby-night.png", "left", "v7/01.png (left)", "lobby-night"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v7/04.png", OUT / "lobby-empty-night.png", "compare-lobby-empty-night.png", "right", "v7/04.png (right empty)", "lobby-empty-night"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v9/02.png", OUT / "lobby-devices-night.png", "compare-lobby-devices-night.png", "right", "v9/02.png (right lobby)", "lobby-devices-night"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v9/02.png", OUT / "ingame-admin-night.png", "compare-ingame-admin-night.png", "left", "v9/02.png (left ingame)", "ingame-admin-night"),
    (REF_MAIN / ".local/design/download.png", OUT / "download-running-night.png", "compare-download-running.png", "full", "download.png", "download-running-night"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v7/07.png", OUT / "download-running-day.png", "compare-download-v7.png", "left", "v7/07.png", "download-running-day"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v9/03.png", OUT / "download-done-night.png", "compare-download-done.png", "left", "v9/03.png", "download-done-night"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v7/05.png", OUT / "book-spread-night.png", "compare-book-v7.png", "left", "v7/05.png (left)", "book-spread-night"),
    (OUT / "ref-anim-2500.png", OUT / "impl-anim-open.png", "compare-book-open.png", "full", "ref-anim-2500ms", "impl-anim-open"),
    (OUT / "ref-anim-3500.png", OUT / "impl-anim-flip-mid.png", "compare-book-flip.png", "full", "ref-anim-3500ms", "impl-anim-flip-mid"),
    (OUT / "ref-anim-6100.png", OUT / "impl-anim-scrub.png", "compare-book-scrub.png", "full", "ref-anim-6100ms", "impl-anim-scrub"),
    (OUT / "ref-anim-8000.png", OUT / "impl-anim-exit-mid.png", "compare-book-exit.png", "full", "ref-anim-8000ms", "impl-anim-exit-mid"),
    (REF_MAIN / "docs/preview/tablet-ui-20261128/design-demos/v9/01.png", OUT / "pc-settings-tablet.png", "compare-pc-settings.png", "right", "v9/01.png (right)", "pc-settings-tablet"),
]

for args in pairs:
    stitch(*args)
