# Offline Noto Serif SC

[Google Fonts source](https://github.com/google/fonts/tree/main/ofl/notoserifsc),
SIL Open Font License 1.1. The source license is redistributed in
`apps/pc-ui/public/OFL-NotoSerifSC.txt` and `apps/tablet-rn/assets/fonts/OFL-NotoSerifSC.txt`.
Upstream [Noto CJK](https://github.com/notofonts/noto-cjk) revision `985fa52c81c1d6692ccdd82bc3656e8fb932fd89`,
font version Version 2.003-H1;hotconv 1.1.1;makeotfexe 2.6.0. Input NotoSerifSC[wght].ttf SHA-256:
`050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9`.

Subset with FontTools 4.66.1 to the 7,949 Unicode scalars in the
existing tablet NotoSerifSC-400.ttf, retaining layout features and names.
PC uses the variable version encoded with WOFF2. For tabular-nums only, an added GSUB tnum feature reuses the original 500-unit hwid glyphs for ASCII 0 to 9. Normal digits and all other glyphs are unchanged. Tablet uses static named
instances at 500 and 700 alongside the existing weights.

SHA-256:

* `be53f8fe8113782362d7d331745f17c0add41f0153d01181d9692ff0dad977e1`  NotoSerifSC-500.ttf
* `8a2708a1ec70a47bcad6fecc6924fc36ff7a81beb4619643a9415e8858543ef3`  NotoSerifSC-700.ttf
* `b9d08a617a0a6f0df848203e0beda0ba2524359b24f21e7162d94fca59603b18`  NotoSerifSC-variable.woff2
