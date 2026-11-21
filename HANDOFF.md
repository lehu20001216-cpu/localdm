# HANDOFF · 2026-11-21 · 瑾园流程/线索卡显示/已看过（新）+ iPad 原生画布第二轮（旧，未开工）

## 现在
- 已验证：81020ed 已在真机装上（笔记「优化非常多」）；PC 版 13:01 已装。
- 本会话只做了调查和定方案，**没改任何代码**。Q1–Q7 用户全按推荐。
- 未验证：秘密线索/人物卡正反是否被猜反（要重导后看图）；人物卡用途是推测；预加载在 iPad 上的内存。

## 下一步
1. 读 `docs/plans/2026-11-21-jinyuan-flow-cards-seen.md`（E–J，已定）。顺序：I（已看过，含服务端）→ H/F/G（平板布局、排序、道具组）→ E（流程，改导入器后重导瑾园）。
2. 再读 `docs/plans/2026-11-21-ipad-native-round2.md`（A–D，Swift）。其中 B 与新方案 J 是同一件事，合并做一次。两份都动 `apps/tablet/lib/screens/cards.dart`，别并行改。
3. 先补测试并确认失败，再改；定向测试优先，全部改完再跑全量。
4. 云端 iPad 包只打一次：`pwsh -File scripts/build-ipa-remote.ps1`；apk：`pwsh apps/tablet/tool/flutter.ps1 build apk --release` 复制到 `artifacts/绘合·Paletale.apk`。服务端改了，PC 版也要重发。
5. 交用户真机验：线索页无自动已看过、按钮可切换、两台平板互相可见；竖卡/海报不裁切；点小框右侧立刻出图；全屏写完双栏页有笔迹；翻面末尾不跳。

## 先读
- 两份方案（见上）；`docs/plans/2026-11-21-ipad-native-parity.md`（行为对照表）
- `docs/decisions/0015-tablet-all-materials-open.md`（专属卡也全开；角色本不在内）
- `CLAUDE.md`：不读 `stories/` 原文；软件对任何剧本通用，不写瑾园专属规则

## 教训
- 修性能/缓存的测试要断言缓存命中或请求次数，只断言有 Image 等于没修（81020ed 踩过）。
- 导入器的正反面是整组按字多少猜的，猜错整组会反；改动后要看图确认。

## 等用户回答
- main 推不推（说「推」再推）。
- 孽岛疑云旧版本删不删；无文字插图放不放进平板。
