# HANDOFF · 2026-11-21 · iPad 原生画布第二轮：笔迹同步、卡面预加载、放大缩放、翻面卡顿

## 现在
- 已验证：81020ed（单击全屏/双击放大/长按翻面/页边只认手指/笔迹随页面缩放/工具栏随控件收起/角色本长按翻开）已在真机装上，用户说笔记「优化非常多」。PC 版 13:01 已覆盖安装到 `C:\Users\ASUS\AppData\Local\Programs\LocalDm`。
- 真机新报 4 个问题，原因已查明、修法用户已定（全部按推荐），**还没开始改代码**。
- 未验证：清单里其余项（翻开门槛、PDF 全部页、断网显示）用户还没报结果。

## 下一步
1. 读 `docs/plans/2026-11-21-ipad-native-round2.md`，按 A→D 做；先补测试、在 81020ed 上确认失败。
2. Swift 改动攒齐只打一次云端包：`pwsh -File scripts/build-ipa-remote.ps1`（下载目录已带提交哈希）。
3. 本机 apk：`pwsh apps/tablet/tool/flutter.ps1 build apk --release`，复制到 `artifacts/绘合·Paletale.apk`。只改平板端就不用重发 PC 版。
4. 交用户真机验：全屏写完关掉→双栏页立刻有笔迹、再写不丢；竖屏点线索卡无空白；放大后双指缩放、未放大单指下拖关闭；翻面末尾不跳。

## 先读
- `docs/plans/2026-11-21-ipad-native-round2.md`（本轮决定与原因）
- `docs/plans/2026-11-21-ipad-native-parity.md`（行为对照表）
- `docs/decisions/0015-tablet-all-materials-open.md`（角色本不在全开范围）

## 教训（本轮）
- 81020ed 的「垫缓存图」测试只断言有 Image，没断言命中缓存，修了等于没修。修性能/缓存类问题，测试要断言缓存命中或请求次数。

## 等用户回答
- main 推不推（说「推」再推）。
- 孽岛疑云的旧版本删不删；无文字插图放不放进平板。
