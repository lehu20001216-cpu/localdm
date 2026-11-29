# 任务卡 2 · 放映厅「氛围层」令牌化、流式构图、真窗口视觉回归（执行者：gemini-4-hydrogen）

## 0. 起点与边界
- **工作目录**：`C:\Users\ASUS\.t3\worktrees\dm\t3-c0de0972-31a9c8cf49d07623`（分支 `feat/pc-ui-fangying-20261127`，第一轮改动未提交，在它上面继续改）。所有命令在这个目录里跑，不要动 `D:\2\dev\dm`。
- 背景：第一轮（任务卡 `D:\2\dev\dm\docs\preview\pc-ui-20261127\card.md`）把界面换成了「放映厅」。浏览器截图（`D:\2\dev\dm\docs\preview\pc-ui-20261127\impl\`）很好，但真软件里质感差很多：日场完全没有肌理；界面缩放大于 1 时画面变挤；窗口最大化到 1920×1032 时光晕被稀释、纹理不跟着变；真实文案又长。真窗口实拍在 `...\pc-ui-20261127\real\`（02、05、12、13、14）。
- 不改：`pc-shell-contract.ts`、`webview2-adapter.ts`、mock 数据形状。C# 只允许按第 4 节加一个测试用的启动参数或环境变量（如果确实需要），其余不动。
- 不删、不 skip 测试；改断言逐条列理由。不 commit、不 push。
- 提交进仓库的基准图里**不许出现真实剧本**，只用合成的演示剧本（见第 4 节）。

## 1. 氛围层令牌（全部写成 CSS 变量，`[data-theme=dark]` 和 `[data-theme=light]` 各一组）
把现在写死的页面底渐变、`::before` 幕布纹、浮层阴影都改成读这些变量。所有渐变一律写 `in oklch`。

| 令牌 | 夜场 | 日场（纸感） |
|---|---|---|
| `--atmo-glow-color` | #3A121B | #FFF6E6 |
| `--atmo-glow-pos` | 50% 42% | 32% 18%（左上「窗光」） |
| `--atmo-glow-size` | 70% 60% | 85% 70% |
| `--atmo-edge` | var(--deep) | #E4D7C6 |
| `--atmo-texture` | 竖向幕布纹：`repeating-linear-gradient(90deg, rgb(0 0 0 / .16) 0 2px, transparent 2px var(--atmo-texture-gap))`，两侧 12% 处渐隐（沿用现有 mask） | 纸张帘纹：竖向极淡链线 `repeating-linear-gradient(90deg, rgb(94 71 64 / .045) 0 1px, transparent 1px var(--atmo-texture-gap))`，叠横向细帘纹 `repeating-linear-gradient(0deg, rgb(94 71 64 / .025) 0 1px, transparent 1px 3px)`，不做两侧渐隐 |
| `--atmo-texture-gap` | `clamp(36px, 3.2vw, 60px)` | `clamp(28px, 2.4vw, 44px)` |
| `--atmo-grain-opacity` | .05 | .07 |
| `--atmo-grain-blend` | overlay | multiply |
| `--atmo-vignette` | `radial-gradient(in oklch, ellipse 120% 90% at 50% 45%, transparent 55%, rgb(0 0 0 / .45))` | `radial-gradient(in oklch, ellipse 120% 90% at 50% 45%, transparent 60%, rgb(120 90 60 / .10))` |

- **噪点**：内联 SVG `feTurbulence`（`type=fractalNoise baseFrequency=.85 numOctaves=2 stitchTiles=stitch`），做成 data URI 放进 `--atmo-grain`。用一层 `position:fixed; inset:0; pointer-events:none` 的伪元素铺满，`opacity: var(--atmo-grain-opacity); mix-blend-mode: var(--atmo-grain-blend)`。浮层玻璃上也叠同一层噪点，透明度减半。
- **层顺序**（从下到上）：底色加光晕 → 纹理 → 暗角 → 噪点 → 内容。
- **3 级阴影**：每级 3–4 层叠加，光源统一在正上方（y 偏移为正、x 为 0）。
  - `--elev-1`（章节格、胶囊）：`0 1px 1px rgb(0 0 0/.12), 0 2px 4px rgb(0 0 0/.10)`
  - `--elev-2`（浮层、记录抽屉、确认条）：`0 1px 2px rgb(0 0 0/.14), 0 4px 8px rgb(0 0 0/.12), 0 12px 24px rgb(0 0 0/.14), 0 24px 48px rgb(0 0 0/.12)`
  - `--elev-3`（选中的大海报、对话框）：`0 2px 4px rgb(0 0 0/.16), 0 8px 16px rgb(0 0 0/.16), 0 24px 48px rgb(0 0 0/.20), 0 48px 96px rgb(0 0 0/.22)`
  - 日场同样三级，只把阴影色换成暖棕 `rgb(90 50 30 / 同上透明度 × 0.6)`。
  - 玻璃浮层再加一条 1px 内高光：`inset 0 1px 0 rgb(255 255 255 / .06)`，日场用 `/.7`。

## 2. 流式构图（视口宽 1200 到 1920 之间插值）
- 主持台舞台设 `container-type: inline-size`。
  - 主字幕：`font-size: clamp(28px, 2.1cqi + 10px, 44px)`。保留按字数分档（长文案降一档），但每档也用 clamp 写。
  - 章节标题：`clamp(36px, 3cqi, 60px)`。
  - 字幕最大宽度：`min(64cqi, 980px)`。
- 光晕、纹理间距、暗角用第 1 节的 vw 和百分比令牌，已经是流式的，不要再写死像素。
- 呼叫键：`clamp(72px, 5.6cqi, 96px)`。章节条高度：`clamp(64px, 7vh, 84px)`。
- 剧本库海报沿用第一轮的 clamp 和 cqi 写法，大海报标题上限改成 `min(80px, 12cqi)`。
- **界面缩放大于 1 时**：等于视口变窄，靠上面的 clamp 自然收缩，不额外处理。验收时必须在 1.25 下看起来不挤。

## 3. 最坏情况文案（mock 和合成剧本都要覆盖）
- 剧本标题 18 个字；主持词 260 字；流程 9 环，每环标题 8 字；6 个平板角色名各 6 字；待发材料 5 条。
- 在 `e2e/visual-evidence.spec.ts` 的 mock 里加一屏「最坏情况」主持台，夜场、日场各一张。

## 4. 真 WebView2 窗口视觉回归（新增）
新增 `scripts/pc-ui-visual.ps1`（PowerShell 7）：
1. 构建 `apps/pc-ui`（`npm run build`），再 `dotnet build src/LocalDm.App -c Debug`。
2. 准备合成数据根：在 `$env:TEMP\localdm-visual\<场景>\` 下，用 `LocalDm.App.Demo.DemoPackage.EnsureAsync(dataRoot)` 写演示剧本。可以照下面这个已经跑通的 .NET 10 文件式程序写进 `scripts/visual/mkdemo.cs`：
   ```
   #:project ../../src/LocalDm.App/LocalDm.App.csproj
   #:property TargetFramework=net10.0-windows10.0.26100.0
   #:property UseWPF=true
   #:property PublishTrimmed=false
   #:property PublishAot=false
   var p = await LocalDm.App.Demo.DemoPackage.EnsureAsync(args[0], default);
   System.Console.WriteLine(p.PackageId);
   ```
   再写 `settings.json`，设好主题和缩放（键名去 `src/LocalDm.Infrastructure/Storage/SettingsStore.cs` 里查，例如 `LightTheme`）。
3. 设环境变量 `LOCALDM_DATA_ROOT` 后启动 `LocalDm.exe`。用 Win32 `MoveWindow` 把窗口设到目标尺寸（1920×1032 用 `ShowWindow(SW_MAXIMIZE)`）。用 UIA 点名字为「开局」的按钮进主持台。截图用现有的 `scripts/ui-shot.ps1`（PrintWindow）。
4. 场景矩阵：尺寸 {1200×800, 1440×900, 最大化} × 主题 {夜场, 日场} × 缩放 {1.0, 1.25} × 页面 {剧本库, 主持台}，共 24 张。
5. 比对：新增 devDependencies `pixelmatch` 和 `pngjs`（版本写死），在 `scripts/visual/compare.mjs` 里对每张截图和 `apps/pc-ui/visual-baselines/real/<场景>.png` 比，阈值 0.1，差异像素超过 0.5% 算失败，差异图输出到 `artifacts/visual-diff/`。
6. 参数 `-Update`：用当前截图覆盖基准图。**这一轮只生成基准图，不要自己判定它们好不好**；生成后在汇报里列出全部 24 张的路径，由 Claude 验收。
7. 每个场景跑完都关掉进程。不要碰 `%LOCALAPPDATA%\LocalDm`。

## 4.5 质感标准（用户原话：「不管是什么主题 什么缩放 启动的小屏还是最大化 我都希望软件能达到参考图的质感和设计 要注意细节 光表面上看着一样没用」）
24 个场景**每一个**都要达到 `impl\` 参考图的质感，不是挑最好的几张。Claude 验收时会把同一元素在真窗口截图和参考图里各裁一块 1:1 局部并排对比，逐条检查：
1. 光晕：中心和角落的亮度差和参考图相当，没有色带断层。
2. 纹理：1:1 放大能看见幕布纹或纸纹，间距落在令牌范围内，缩放 1.25 下不糊、不出摩尔纹。
3. 噪点：放大能看见细颗粒，平滑渐变区域没有阶梯。
4. 发丝线：玻璃浮层的 1px 边框和内高光，在 1.25 缩放下仍是清楚的一条，不能变成灰色的糊边（必要时用 `0.8px` 或 `box-shadow` 代替 border，按设备像素对齐）。
5. 阴影：3 层都能看出来，方向一致，日场是暖棕色而不是灰黑色。
6. 字：主字幕和章节标题占视口的比例与参考图一致；没有一个字单独占一行；中文标点不挤在一起。
7. 节奏：章节标题、字幕、呼叫键、章节条之间的间距比例和参考图一致；最大化时不出现大片空洞，小窗口时不挤。
8. 控件：胶囊、按钮、章节格的圆角、内边距、描边粗细在缩放下按比例变化，不变形。
9. 最坏情况文案下不溢出，不截断关键文字。
你自己出截图前先按这 9 条自查，在汇报里逐条写「过 / 不过 + 哪个场景」。

## 5. 验收
1. `cd apps/pc-ui && npm run typecheck && npm run lint && npm test && npm run build`，再跑 `npx playwright test --grep-invert "放映厅实测截图"`，全部通过。截图测试要求工作区干净，提交前跑不了，这是预期的。
2. `pwsh -File scripts/pc-ui-visual.ps1 -Update` 能跑完，产出 24 张。
3. `dotnet build LocalDm.slnx --no-restore` 通过（如果还原改动了 `packages.lock.json`，用 `git checkout --` 还原）。
4. 中文汇报：`git diff --stat`、测试原样结果、24 张截图路径、改过的断言、和本卡不一致的地方、没做到的项。
