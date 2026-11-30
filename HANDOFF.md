# HANDOFF · 2026-11-29 深夜 · iPad 第二轮实测问题：设计已选定，待派 terra 修

## 现在
- 本地 main 含 `1ea02dd`（iPad 修复）和 `65742e3`（安卓），**未推送**；PC 已 `dev-deploy`。
- Metro：`pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1`（自动补 `EXPO_TOKEN`，**改动未提交**）。
- 设计已选（`docs/preview/tablet-ui-20261128/direction-approved.md` 末尾记了原话）：
  - 大厅 = 方向一·台前 `design-demos/v7/01.png`，共用状态（设备弹层/转让、无剧本）`v7/04.png`。包里没有封面字段，稿里用前 4 个角色图拼封面。
  - 开本 = A 沉浸 `v7/05.png`：进入开本收起顶栏和导航，只剩圆点条和「合上」；无页码数字。
  - 下载页沿用旧定稿 `.local/design/download.png`，按 `v7/07.png` 补：开始前查 iPad 剩余空间不够就提示；「先进去看，后台接着下」做主按钮；剩余时间只说粗档。
  - 稿子源 `design-demos/gen7.py`（`node shoot.mjs v7.html v7` 出图）。
- 用户实测问题（原话见上一会话 `0799c43f…jsonl`，截图已导出到本会话 scratchpad，已失效可重导）：
  1. 大厅丑 → 按台前重做。
  2. 选角页：剧本名和「换电脑」整体下移；瑾园角色没图（`RolePickScreen.tsx` 用 `publicImageUrl`，assets 有 `public-role-intros`，查数据）。
  3. 下载报「配额不足」卡死：**已核实**是 `offlineReaderCache.ts:279` 写死 256 MB（截图停在 255.9 MB，报错在 :497），不是 iPad 空间。数字乱跳；后台按钮只是一行字没人注意。
  4. 线索网格要好几秒；手册点开要等。
  5. 开本：出图慢；右侧黑条（推测 `BookView.tsx` 的 `layers` 4px 深色叠层，未在 iPad 证实）；书被顶部 chip 挡；圆点拖动延迟（每次 `runOnJS`）；页码数字和圆点重叠。
- 已核实根因（读代码）：`BookView.tsx:46`/`BookTransition.tsx:36` 取图走网络不读本地；`appState.ts:1046–1061` 连网时线索只认 `cardStore`；`prepareCards`（`appState.ts:840`）和 `prepareReaderCache` 各下一遍线索卡（推测是「又变慢」主因，未用日志证实）。
- 已量：K16 原图每页约 4 MB；瑾园线索卡 125 个 850 MB。缩到长边 1600、JPEG q80 估计单玩家 K16 约 17 MB、瑾园约 55 MB。

## 下一步
1. 写派活单派 terra（T3 `delegate_task`，Codex provider，不走 Magpie），末尾拼 `docs/agent-brief-template.md` 三段：
   - 电脑端发平板尺寸图（长边 1600–2048 JPEG，缓存进 assets），原图只给全屏看原稿；先出缩图前后表（K16、瑾园：整本、单页、iPad 单页耗时）给用户确认。
   - 统一「先本地再网络」取图入口；线索卡只留一路下载（cardStore 与 readerCache 合一）。
   - 上限按实际大小定，下载前查 iPad 剩余空间；进度平滑；圆点用 `useAnimatedReaction` 只在页码变时回 JS。
   - 界面按上面选定稿改大厅、开本 A、下载页、选角页下移和角色图。
   - **开本整体重做，以 `.local/design/reader-book-anim.html` 为准**（11-30 用户定「按照那个动画就行」）：现 `BookView.tsx` 与动画不符——书口画成外侧 4px 深色竖条（即右侧黑条）、翻页叶片单面且只从右翻、未拆页纯深色而非模糊压暗、当前页用内边框、书脊是平涂黑带。派活单里直接抄动画的数值（纸色 `#cfc2ab`、书口整页错开 4px+阴影、正反两面叶片 `backface-visibility`、未拆页 `blur(6px) brightness(.32)`、外描边 3px offset 3px、渐变书脊），再叠 A 沉浸收起顶栏。验收：真机截图和动画同一时刻的帧并排给用户看。
2. 验收：iPad 录屏「下载完关电脑端，角色本/开本/手册/线索网格秒开，日志全来自本地」；`rg "imageSource\("` 除统一入口外无直接调用；瑾园完整下完不报配额。

## 先读
- 记忆：`tablet-no-skeuomorphic-props`、`unseal-fx-own-design`、`dispatch-via-t3-not-magpie`、`expo-token-saved`。

## 等用户回答
- 提交 `apps/tablet-rn/scripts/dev-ipad.ps1` 的令牌修复？
- 第 9 条管理员界面图尚未画；旧 Flutter `apps/tablet` 暂不删。
