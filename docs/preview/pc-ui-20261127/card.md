# 任务卡 · PC 主持端「放映厅」视觉重构（执行者：gemini-4-hydrogen）

## 0. 起点与边界
- 仓库 `D:\2\dev\dm` 的一个独立 worktree（你所在目录）。先执行：
  `git fetch origin feat/pc-ui-rebuild-20261125 && git switch -c feat/pc-ui-fangying-20261127 origin/feat/pc-ui-rebuild-20261125`（基线 d674295）。
- 前端在 `apps/pc-ui/`（WebView2 + React 19 + Tailwind v4 + Radix）。真实界面是 `src/ProductionShell.tsx` + `src/styles.css` + `src/components/ui.tsx` + `src/VoiceWindow.tsx` / `VoiceControls.tsx` / `LibraryPreview.tsx`。
- **不许改**：`src/pc-shell-contract.ts`、`src/webview2-adapter.ts`、`src/mock-adapter.ts` 的数据形状、`src/LocalDm.*` 下任何 C#。命令名、按钮的 aria-label / 可访问名称尽量保留（测试靠它们找元素）。
- **不许删测试、不许 skip**。e2e 里写死的旧色值、旧文案断言改成新值，每改一处在汇报里列出「文件:行 旧→新 理由」。
- **不 commit、不 push**。改完留在工作区，交汇报。
- 所有可见文字用中文。不写任何真实剧本内容。

## 1. 设计稿（必须先逐张打开看）
- `D:\2\dev\dm\docs\preview\pc-ui-20261127\dir-3.html` / `dir-3.png`：主持台（默认态）、剧本库。
- `D:\2\dev\dm\docs\preview\pc-ui-20261127\dir-3-more.html` / `dir-3-more.png`：主持台（打开记录 + 打字 + 流程改动确认）、设置、导入向导、日场（浅色）主持台。
- 数值以 HTML 里的 CSS 为准，截图只是参照。

## 2. 令牌（写成 CSS 变量，`[data-theme=dark|light]` 两套；替换现有 Zinc 令牌）
| 变量 | 夜场 dark（默认） | 日场 light |
|---|---|---|
| --bg | #1B0A0E | #F3ECE2 |
| --deep | #12060A | #E9DFD2 |
| --glow（舞台中心光） | #3A121B | #FBF6EE |
| --panel | #2A1016 | #FFFBF5 |
| --high | #3A1820 | #EADCCB |
| --ink | #F6EBDD | #2A1517 |
| --ink2 | #CDB9A8 | #5E4740 |
| --ink3 | #9A8274 | #8A7366 |
| --line | #4A2229 | #DCCBBB |
| --brass（唯一强调色） | #D9B26F | #8E2B33 |
| --on-brass | #2A1405 | #FFF6EC |
| --warn | #F0A08C | #B3402A |
| --ok | #A9CFA0 | #3E7A3A |
- 页面底：`radial-gradient(ellipse 70% 60% at 50% 42%, var(--glow) 0%, var(--bg) 60%, var(--deep) 100%)`；夜场额外一层极淡的竖向幕布纹（见 dir-3.html `.frame::before`），日场不要。
- 浮层玻璃：`background: color-mix(in srgb, var(--panel) 86%, transparent); backdrop-filter: blur(12px); border:1px solid var(--line); border-radius:18px`。
- 按钮：主按钮胶囊形 `--brass` 底 `--on-brass` 字；次按钮胶囊描边 `--ink3`。高度 44（大按钮 50）。
- 对比度：正文对 --bg/--panel ≥ 4.5:1；在现有 design-system 测试里加一条逐对计算（ink/bg、ink2/bg、ink2/panel、on-brass/brass、brass/bg，两套主题）。

## 3. 字体与字号
- 字幕与标题：**ZCOOL XiaoWei**（OFL）；界面正文：**Noto Sans SC**。必须**打包进应用**（WebView2 离线，CSP 不许远程字体）：优先 `@fontsource/zcool-xiaowei` 与 `@fontsource/noto-sans-sc`（先 `npm view` 确认存在与版本，写死版本号）；不存在就把 woff2 放 `src/assets/fonts/` 并附 OFL 许可。只引入中文简体子集需要的字重（400/500/700）。
- 字号阶梯只用：12 / 13 / 14 / 15 / 16 / 18 / 22 / 30 / 36 / 46 / 72。正文 15，最小 12。

## 4. 各页（数据都来自 `PcShellSnapshot`，字段名见 pc-shell-contract.ts）
### 主持台（page='host'）
- **顶栏** 64 高、透明：左 logo + 胶囊导航（剧本库/主持/设置）；右：`记录` 开关胶囊、模型+思考档位胶囊（沿用现有下拉逻辑）、`暂停`（来自 session.actions）。主题切换按钮保留（可放设置页，测试若找它就留顶栏用图标）。
- **章节标题**：居中，小字 `第N环`（--brass，letter-spacing .4em）+ 46px ZCOOL 的 `session.phaseTitle`。
- **主字幕**：最新一条主持人消息（host.messages 里非玩家作者的最后一条），居中，宽 780，ZCOOL。字号按长度自适应：≤60 字 36px；≤140 字 30px；更长 22px 且舞台区域内可滚动。生成中（isGenerating）文字逐步出现时末尾显示一根 --brass 发光光标。**不要伪造逐字朗读进度**（契约里没有），朗读中只用光标脉动表示。
- 主字幕上方：上一条消息（淡出，16px，--ink3）+ 最近一条玩家消息（「玩家」用 --brass 小字）。
- **呼叫键**：底部居中 84px 圆，--brass；两侧各一组两行小字，左「正在朗读 / 点一下停止」（仅 isSpeaking 时出现），右「按住空格 / 叫主持人」；听写中（isListening）按钮外圈随 dictationLevel 放大，dictationPartial 以 --ink2 18px 显示在主字幕下方。沿用现有听写/停止朗读的处理函数。
- **打字**：默认隐藏；按 `/` 或点呼叫键旁的小「打字」胶囊、或打开记录时出现在呼叫键上方（见 dir-3-more 第 1 屏的玻璃输入条），含 contextUsage（13px）和发送键。Enter/Shift+Enter 说明放进发送键 tooltip。
- **记录抽屉**：点 `记录` 从左滑出 440 宽玻璃面板，列全部 messages（主持=--brass 小标签，玩家=--ink3），阶段事件居中小字；每条主持消息下 13px「重播」等现有按钮。打开时舞台内容整体右移 240（见设计稿）。
- **流程改动确认**：host.pendingCorrection 非空时，章节标题下方出现 --brass 描边玻璃条，「主持人想调整流程」小字 + 内容 + 不用/同意（沿用现有命令）。
- **右上浮层**（288 宽玻璃）：平板（joinedRoles 做胶囊，未连的虚线胶囊，标题行右侧 `在线数/总数`）、本环材料（pendingMaterials=「待发」--brass，releasedMaterials=「已发」）、主按钮「发材料」类 action、session.guidance / conditions（15px --ink2）、TabletGrants 专属卡授权（折叠段）。退回上一环、重新开始等次要 action 放浮层底部一行文字按钮。restartWarning 用底部确认面板（保留现有交互）。status 有错误时用 --warn 显示在浮层顶部。
- **章节条**：底部 72 高，session.phases 等分（当前格 1.5 倍宽），过去格 --ink2，当前格 --brass 描边 + 底部进度条，下一格右侧「进入」胶囊 = 进入下一环的 action。
- revealedText（揭秘）出现时，以主字幕样式展示（可滚动）。
### 剧本库（page='library'）
- 海报墙：选中的剧本是大海报（约 1.55 份宽、560 高、--brass 1px 外框），其余 430 高等分；海报底是按剧本标题哈希出的径向渐变（色相取自 4–6 个预设暗色：琥珀/墨绿/赭红/靛青/暗紫/灰褐），不要用图片。标题 ZCOOL（大海报 72，小 40），状态胶囊左上（准备未完成用 --brass/--warn）。
- 大海报内：人数·时长·环节·线索卡数、简介、`开局`（主）、`看原件`（次，打开现有 LibraryPreview，放进 Sheet 或 Dialog）。
- 多于 4 本：横向滚动，← → 切换选中。空库：一张空海报形卡片，里面只有「导入剧本」。
- **不要出现任何「上一局/继续/存档」提示**（产品规则）。
### 设置（page='settings'）
- 单列居中 760 宽，标题 46 ZCOOL；每组一张玻璃卡，组内一行一项（左名称 15、右控件）；主题用分段控件「夜场/日场」；说明文字进 tooltip；高级项（解析工具与诊断、固定提示词、导出日志）折叠。保留现有全部字段与保存行为。
### 导入向导（page='wizard'）
- 顶部步骤条复用章节条样式；主区玻璃面板（左）+ 摘要侧栏 360（右，进度条、缩略图、待办提醒 --warn）；底部左「上一步」右「下一步 · 〈下一步名〉」。保留全部现有编辑控件与命令，只换皮和排布。
### 语音窗 VoiceWindow
- 只换令牌：卡片用玻璃样式，点阵粒子用 --brass。

## 5. 要删掉的字（生产界面里一个都不许出现）
「只读」「合成数据原型」「原型预览」「模拟开局阻塞」「模拟 CLI 失败」「零接入」「此面板仅展示状态…」「实时监看」「操作提示」「主持工作台」「主持会话」及其副标题、「Enter 发送 · Shift + Enter 换行」（进 tooltip）、「工作区」「会话流程」「项目工作区」「选择已有项目…」「无剧透预览 · 只读合成数据」。若这些只在 mock/原型 `App.tsx` 里，原型可保留，但 ProductionShell 不得出现。

## 6. 动效
- 主字幕换句：旧句上移淡出 + 新句淡入，240ms ease-out；记录抽屉滑入 220ms；章节进度条宽度过渡 400ms。
- `prefers-reduced-motion` 下全部取消位移。截图测试在动画结束后拍。

## 7. 验收（全部做完再汇报）
1. `cd apps/pc-ui && npm ci && npm run check` 全绿（typecheck、eslint 0 警告、vitest、build、playwright）。
2. 更新 `e2e/visual-evidence.spec.ts`，产出 1440×900 截图：剧本库、主持台默认、主持台记录+打字+确认条、设置、导入向导 × 夜场/日场，共 10 张，路径列在汇报里。
3. `dotnet build LocalDm.slnx`（仓库根）结果照实报。
4. 汇报：改了哪些文件（`git diff --stat`）、每个改动的测试断言、和设计稿不一致的地方及原因、没做到的项。
