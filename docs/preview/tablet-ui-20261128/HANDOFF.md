# HANDOFF · 2026-11-28 · 平板 UI 重构（等用户选方向）+ 两个待合分支

## 11-28 晚更新
- 用户选 **A 放映**，原话与约束见 `direction-approved.md`（麦克风降级：只在对话页输入框旁）。
- 全页面稿 20 屏：`python design-demos/gen5.py` → `design-demos/a.html`；截图 `design-demos/a/01–20.png`（左夜场右日场，Playwright 逐 `.pair` 元素截，临时脚本放 apps/pc-ui 用完删）。
- 用户定：阅读用三页并排（`a/21.png`），点中间页全屏；手册同布局（`a/08.png`）。见 `direction-approved.md`。
- 用户要玻璃质感（参照 T3 iOS 端）：`gen5.py` 同时出 `a-glass.html` → `a-glass/01–21.png`（GLASS 样式层 + 页面取色氛围底）。用户认可玻璃版（「要的就是这种玻璃的质感」）。
- 阅读设置加了「玻璃 清透/常规/实色 + 透明度滑杆」（`a-glass/07.png`）。阴影取 T3 令牌（深 .22 / 浅 .08，半径 28，偏移 14）。
- T3 iOS 源码（pingdotgg/t3code `apps/mobile/src/components/ui/GlassSurface.tsx`）：iOS 26 用系统原生液态玻璃（expo-glass-effect 的 GlassView，regular/clear/none），低版本回落 BlurView intensity 80 + 半透明底色。Flutter 端要原生效果得走平台视图或着色器包——未调研。
- 动效原型：`python gen6.py` → `motion.html`（可点：点中间页全屏、长按右页拆封、点两侧翻页、胶囊切换、右上第 2 个笔图标、第 4 个设置拖滑杆；`?auto=1` 自动演示）；录屏 `motion.mp4`（Playwright recordVideo → ffmpeg）。等用户看动效意见；仍不进 Flutter。

- 11-28 定：iPad 先做，追 T3 质感；框架改 Expo/React Native（用户「直接用 B」）。方案 `rn-plan.md`，已派 Hydrogen（gemini-4-hydrogen，worktree 隔离）做 `apps/tablet-rn/`。用户已装 Expo Go；全部做完后用户才批准云端打包。交回后：按 rn-plan 验收（tsc/jest/expo export/截图），给用户看，等批准再 commit。

- Hydrogen 已交回：worktree `C:/Users/ASUS/.t3/worktrees/dm/t3-fdc53d4c-3afa15cd40e76e80`（`apps/tablet-rn/` 未跟踪、未提交）。我重跑 tsc 通过、jest 25/25；截图 `apps/tablet-rn/docs/shots/`。Expo 开发服务 `npx expo start --lan`，iPad 扫 `expo-qr.png`（exp://192.168.1.101:8081）。待用户 iPad 实测意见；之后批准云端打包与提交。
- 我看到的小问题：对话页主持人说话时发送键被换成停止键（和顶部「停止」重复，说话时发不了消息）；阅读页演示数据页码 2/15 与页面 2/12 不一致。

- 截图：`node design-demos/shoot.mjs <html> <输出目录> [第几屏]`（playwright 借 apps/pc-ui）。gen5/gen6 的 CSS 类名全局共用，新加组件用独有前缀（`.host` 撞过两次）。
- iPad 跑 Expo 版：`apps/tablet-rn/scripts/dev-ipad.ps1`（独立进程，不随会话退出）；步骤见 `apps/tablet-rn/README.md`。

## 现在（旧）
- **平板 UI 参考图 v4**（`docs/preview/tablet-ui-20261128/design-demos/`，未提交）：
  - 开场已定：`v2/dir-1.png` 第三屏「海报墙选角」（用户原话：「第三张这个作为开头可以保留，其余都不满意」）。
  - 三个新方向等用户选：`dir-a.png` 放映（整页居中 + 悬浮胶囊 + 字幕式对话，和 PC 放映厅同语言）、`dir-b.png` 画册（双页铺满 + 右缘书签 + 左下麦克风）、`dir-c.png` 胶片（大图 + 底部胶片条当页码/导航）。
  - 生成：`python gen4.py`（在 design-demos 下，依赖 `common.py`、`ph.css`）；截图用 Playwright（apps/pc-ui 里临时写个 `chromium.launch` 脚本，用完删）。
  - 真实剧本图在 `design-demos/real/`（`.gitignore` 全忽略，用户授权用于设计）；v1 合成稿、v2 真图初稿、v3 按钮全铺稿（dir-1/2/3.*）都在同目录，用户不满意 v3。
- **必须覆盖的功能清单**：`docs/preview/tablet-ui-20261128/spec-features.md`（文字模式已按用户要求去掉）。真实素材统计也在 `directions.md` 的 v2 节。
- **分支 `t3/pc-library-3d-bookshelf`**（worktree `C:\Users\ASUS\.t3\worktrees\dm\t3-b5ee9b8d-07ac5a76930ae3bf`）：3D 书架 `8a96632` + 书封令牌化 `096f6c3`，全量检查过。浅色改暖色已完成 `7842f7f`（全量过，浅色对比度最低 4.77:1），截图 `docs/preview/library-3d-20261128/shots/light-10.png`；两种粉调（tone-2、tone-4）略甜，等用户看了再定要不要压。
- **分支 `t3/ios-device-speech-transcription`** `9a6315e`：iOS 26+ 用系统 SpeechAnalyzer 本机识别，失败/低版本/首次下载回落电脑识别。Flutter 149/149，.NET 680/686（6 授权跳过），UiTests 206/206。**Swift 未编译**。

## 未验证
- 书架：真 WebView2 宿主里重开软件是否记住选中、真封面。
- iOS 语音：Swift 编译、iPad 真机中文识别。需 `scripts/build-ipa-remote.ps1`（推到私有镜像云端打包），**用户未批准推送**。

## 下一步
1. 把三张 `dir-a/b/c.png` 和开场图给用户看，等选方向；选定后写 `direction-approved.md`（原话），再按 `spec-features.md` 补全所有页（连接、手册双本、环节面板/管理员、阅读设置、笔记本、草稿、断线）深浅两套。
2. 问用户：书架分支、iOS 语音分支要不要合 main（合前给 diff 等批准）；iOS 要不要跑远端打包。

## 先读
- 项目 `CLAUDE.md`（剧本内容不进汇报、提交要批准）
- 根目录 `HANDOFF.md` 是 11-25 PC 重构旧主题，未动
