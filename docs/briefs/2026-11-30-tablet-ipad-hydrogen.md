# 2026-11-30 平板 iPad 第二轮实测修复（派给 hydrogen）

- 执行者：T3 `delegate_task`，provider `antigravity_3`（kyrieovedrew），模型 `gemini-4-hydrogen`，独立 worktree。
- 基线：main `ea15cfb`。分支：`feat/tablet-ipad-1130-hydrogen`。不推送、不合并。
- 背景：根目录 `HANDOFF.md`「现在」「下一步」两节；上一单 `docs/briefs/2026-11-29-tablet-ipad-fixes.md`。

---

## 〇、铁律：做出来必须和参考图、参考动画一样

上一单的教训：用户认可了一份开本动画，派活单把它改写成几句话，做出来的东西（`BookView.tsx`）和动画完全不一样——书口画成 4px 深色竖条（iPad 上就是右侧那条黑条）、翻页只有一面、没拆的页是纯黑块。**这一单以参考图和参考动画为准，文字只是帮你读图。文字和图冲突时，以图为准，并在交回说明里写出冲突。**

0. **主仓库 `D:\2\dev\dm` 只读**：下面的参考文件只打开看，任何输出（代码、截图、视频、临时文件）只写你自己的 worktree。**第一步**：逐个打开下面每个参考文件，在交回说明开头列出每个文件的字节数和（图片的）像素尺寸；任何一个打不开，立刻停下报告，不要凭文字描述开工。
1. **动手前先看参考**：每一部分开工前，先用浏览器打开对应的参考 HTML、看完对应的 PNG，再读本节点名的源码。参考文件在主仓库（被 git 忽略，你的 worktree 里没有），用绝对路径打开：
   - 开本动画：`D:\2\dev\dm\.local\design\reader-book-anim.html`（会自动演示一遍，循环播放；双击切换横滑/开本；按住书下圆点条拖动）
   - 下载页三种状态：`D:\2\dev\dm\.local\design\download-progress.html`、`D:\2\dev\dm\.local\design\download.png`
   - 定稿图（每张左夜场右日场）：`D:\2\dev\dm\docs\preview\tablet-ui-20261128\design-demos\v7\01.png`（大厅）、`v7\04.png`（设备弹层、无剧本）、`v7\05.png`（开本 A 沉浸）、`v7\07.png`（下载：空间不够 / 下载中）、`v9\01.png`（PC 设置 › 平板）、`v9\02.png`（平板顶栏管理员标识与设备弹层）、`v9\03.png`（下载完成）
   - 定稿图的 HTML/CSS 源：`D:\2\dev\dm\docs\preview\tablet-ui-20261128\design-demos\v7.html`、`v9.html`（由 `gen5.py`、`gen7.py`、`gen9.py` 生成）。颜色、字号、间距、圆角、阴影的数值**从这里抄**，不要凭感觉估。
   - 剧本内容的图（K16 真页）只在参考 HTML 里内嵌，**不要导出、不要提交、不要在交回说明里描述画面内容**。
2. **不许悄悄简化**：参考里有的视觉元素（阴影、渐变、模糊、正反两面、错层、描边位置），在 React Native 里做不到时，停下来在交回说明的「做不到的地方」写清楚是哪一个元素、为什么做不到、你打算怎么替代，**不要自己换成别的样子了事**。
3. **截图对照是完成标准**（见第七节）：每一块界面交回时附「参考 | 实现」并排对照图和逐项对照表。对照表里任何一项写「不一致」，这块就不算完成。
4. 用户可能是这局的玩家：交回说明、提交信息、代码注释里不写任何剧情、卡面或角色本文字。

## 一、总规则

- 改动范围：`apps/tablet-rn/`、`src/LocalDm.Tablet/`、`src/LocalDm.Infrastructure/`（只为缩图）、`src/LocalDm.App/PcUi/` 与 `apps/pc-ui/`（只为第六部分 PC 设备列表）以及对应测试。旧 Flutter `apps/tablet` 不动。
- 按下面第一到第六部分**顺序**做；每部分做完跑它的定向检查，再做下一部分；每部分一个提交，提交信息用中文。
- 不删除、不跳过测试；不为某一本剧本写专属逻辑（K16、瑾园只用来量数字）。
- 平板界面不用火漆、封条、牛皮纸这类实物道具；颜色、圆角、玻璃用 `apps/tablet-rn/src/theme/tokens.ts` 里已有的令牌，令牌里没有的值按定稿 HTML 的数值新增令牌，不在组件里写死色值。
- 中途只跑定向测试（单文件 / `--filter`）；全部做完再跑一次 `pwsh -File scripts/check.ps1`。

---

## 第一部分 · 先量，不改代码（交回说明里要有这张表）

剧本包在 `%LOCALAPPDATA%\LocalDm\packages\`（`pkg-*.json` 是包描述，资源在同名目录的 `assets/` 下）。用包描述里的 `"Title"`（`\u` 转义）认出 K16 和瑾园两本。**只输出数字，不打印、不描述任何内容。**

| 本 | 类别 | 张数 | 原图合计 MB | 单张平均 MB | 原图常见像素 | 长边 2048 · JPEG q80 合计 MB | 长边 1600 · JPEG q80 合计 MB |
|---|---|---|---|---|---|---|---|

类别分：角色本（单个角色全部页）、组织者手册、真相、线索卡正反面（全部）、角色公开图。最后一行给「单个玩家全量下载合计」。

**选尺寸的规则**（用户原话：「最好能压缩到 100M 以内」）：先试长边 2048；瑾园单个玩家全量下载合计 ≤ 100 MB 就用 2048，否则用 1600；1600 仍超 100 MB，在交回说明写明实际数字，继续用 1600。尺寸和质量做成服务端一个常量，用户验收后可能要改。

---

## 第二部分 · 电脑端发平板尺寸的图

现状：`/tablet/role/source/{page}`（`src/LocalDm.Tablet/TabletWebHost.cs:519`）、`/tablet/handbook/source/{page}` 和 `/tablet/truth/source/{page}`（`TabletWebHost.HandbookTruthEndpoints.cs:35–37`）、`/tablet/cards/{cardId}/front|back`（`TabletWebHost.cs:323–326`）、`/tablet/roles/{roleId}/introduction/image`（`TabletWebHost.cs:384`）都直接回原图（K16 每页约 4 MB PNG）。

1. 这些接口默认改回平板尺寸 JPEG（第一部分选定的长边、q80）；带 `?full=1` 时回原图，只给平板「全屏看原稿」用（找出平板端全屏看原稿的调用处，给它加 `?full=1`）。
2. 缩图实现放 `src/LocalDm.Infrastructure/`，照抄 `src/LocalDm.Infrastructure/Import/PublicIntroService.cs:421–432` 的 WIC 写法（`BitmapDecoder` + `TransformedBitmap` 缩放 + `JpegBitmapEncoder`）。`LocalDm.Tablet` 目标是 `net10.0`、不能直接用 WIC，所以在 `LocalDm.Tablet`（或 Core）里定义一个接口，由 Infrastructure 实现、在 App 启动处注册——照 `ITabletContent` 现有的注入方式做。
3. 缩好的图缓存到剧本包目录下（例如 `assets/tablet-sized/<源文件 SHA-256>-<长边>.jpg`），第二次请求直接回缓存文件；源文件变了（哈希变）自动重做。并发两个请求同一张图时不能写坏文件（先写临时文件再原子改名）。
4. 响应头带 `Content-Length`，平板端下载要靠它算总量。
5. 测试：`tests/` 里给缩图服务加单测（长边、格式、缓存命中、源文件变化后重做）；接口测试断言默认回 JPEG、`?full=1` 回原图字节。

---

## 第三部分 · 平板端：取图只有一个入口、线索卡只下一次、下载上限按实际大小

### 3.1 统一取图入口
现状（`rg -n "imageSource\(" apps/tablet-rn/src`）：`BookTransition.tsx:36`、`BookView.tsx:46`、`DownloadScreen.tsx:17`、`ReaderScreen.tsx:234/254/290/897`、`RolePickScreen.tsx:50/276`、`Shell.tsx:109` 各自拼路径；其中 `BookView`、`BookTransition` 直接走网络不读本地；`appState.ts:1046–1061` 连网时线索只认 `cardStore`。

1. 在 `apps/tablet-rn/src/data/` 新建一个模块（名字自定，例如 `pageImages.ts`），对外只给按「种类 + 页码 / 卡 id + 面」取图的函数，内部顺序固定：**本地已下载的文件 → 网络**。所有界面改用它。
2. 验收命令：`rg -n "imageSource\(" apps/tablet-rn/src` 除了这个模块和 `api.ts` 的定义，**零结果**。
3. 每次取图在开发日志里打一行 `[img] <种类> <编号> local|network <毫秒>`（只在 `__DEV__` 下），验收录屏要靠它证明「全部来自本地」。

### 3.2 线索卡只下一次
现状：`prepareCards`（`appState.ts:1093`，写 `cardStore`）和 `prepareReaderCache`（`appState.ts:2183`，写 `readerCache`）各下一遍线索卡；瑾园线索卡 125 张、原图约 850 MB。

- 合成一路：全量下载只走 `readerCache`（或只走 `cardStore`，二选一，选改动小的），另一路删掉；删掉的那一路的读取方也改到统一入口。清除按钮（`appState.ts:2233`）照旧能清干净。相关测试一起改，不删测试。

### 3.3 下载上限与空间检查
现状：`offlineReaderCache.ts:279` 和 `:282` 把上限写死 256 MB，满了在 `:497` 报「当前离线缓存配额不足」，然后界面卡死。

1. 去掉写死的 256 MB：开始下载前先向电脑要（或用 HEAD 请求累加 `Content-Length`）这次要下的总字节数；上限 = 总字节数 × 1.2。
2. 开始前查 iPad 剩余空间：`expo-file-system` 的 `Paths.availableDiskSpace`（`node_modules/expo-file-system/build/Paths.d.ts:25`）。不够就直接进「平板空间不够」状态（`v7/07.png` 左），不开始下载。
3. 下到一半出任何错误都不能卡死：进入「和电脑断开了」状态（`download-progress.html` 第三屏），有「重试」和「先看已存的」。

### 3.4 进度显示
1. 百分比按字节算，不按张数；数字用动画平滑过渡（Reanimated `withTiming`，约 300 ms），不能来回跳。
2. 剩余时间只说粗档：「还要不到 1 分钟」「还要几分钟」「还要十几分钟」；算不出来就不显示。
3. 「先进去看，后台接着下」是**主按钮**（`v7/07.png` 右：整行宽、强调色），下载开始就显示。

---

## 第四部分 · 界面按定稿图改

每一块做完都按第七节截图对照。

### 4.1 大厅 · 台前（`v7/01.png`；设备弹层与无剧本 `v7/04.png`）
- 当前剧本居中放大，前后剧本缩小、调暗放两侧，左右滑换本；下面一排角色（有图用图，没图用名字末字的占位，见 `gen7.py` 的 `noart`）；管理员看到「选定这本，开始选角」大按钮，非管理员看到「管理员选定后，所有平板一起进入选角」。
- 剧本包没有封面字段：封面用前 4 个角色图拼成 2×2（`gen7.py` 的 `cover()`）。
- 右上「N 台平板」点开设备弹层：**管理员可以有多个**，弹层里每台在线平板显示「设为管理员」或「撤销」（按 `v9/02.png` 的弹层，不再是 `v7/04.png` 里的「转让管理员」）。
- 代码：`apps/tablet-rn/src/screens/LobbyScreen.tsx`。

### 4.2 选角页（`RolePickScreen.tsx`）
1. 剧本名和右上「换电脑」整体下移，和大厅顶栏的上边距一致（数值取 `gen7.py` 的 `.lt/.rt`：`top:16px`，再加安全区）。
2. 瑾园角色没有图：先查原因——`RolePickScreen.tsx:50/276` 用 `publicImageUrl`，电脑端在 `PackageTabletContent.cs:58` 只在 `image` 为真时才给地址；对照瑾园包 `assets/` 下的 `public-role-intros` 目录，查清是包里缺标记、还是服务端判断错。**通用修法**，不为瑾园写特例；交回说明写根因（不写内容）。

### 4.3 下载页（`DownloadScreen.tsx`）
四个状态，样子分别照：下载中 `v7/07.png` 右 + `download.png` ①；空间不够 `v7/07.png` 左；完成 `v9/03.png`；断网 `download.png` ③。
- **对号一律是「圆圈里的绿色对号」**（用户 11-30 定）：每行完成时是 20px 圆圈、1.5px `ok` 色描边、里面 `ok` 色对号；完成页大对号是 56px 圆圈、2px 描边、26px 对号，**不是实心绿圆**。数值见 `gen7.py` 的 `.okc` 与 `.okc.big`。
- 左侧角色图从下往上逐渐亮起表示进度（`download.png` ①的遮罩）。
- 完成后 1 秒自动进入角色本。

### 4.4 开本：整体重做，以 `reader-book-anim.html` 为准，叠加 A 沉浸（`v7/05.png`）
现在的 `BookView.tsx`、`BookTransition.tsx` 推倒重写（`bookLayout.ts` 的纯函数和测试可以留用，不对的改）。下面的数值都来自参考动画源码（iPad 横屏 1180×820 坐标），按屏幕尺寸等比换算：

| 元素 | 参考动画里的样子（照做） | 现在错在哪 |
|---|---|---|
| 进入 | 双指捏合（scale < 0.85 松手）：横滑的前、中、后三页在 0.7 s 内（`cubic-bezier(.32,.72,0,1)`）平滑移动、缩放成摊开的两页；书口、书脊、圆点条同时 0.5 s 淡入 | — |
| 退出 | 双指张开（scale > 1.15）：反向动画回横滑，停在开本里选中的页 | — |
| 书页 | 每页 340×480，左页 `left:250 top:120`、右页 `left:590`；左页圆角 `4px 0 0 4px`，右页 `0 4px 4px 0`；阴影 `0 18px 44px rgba(0,0,0,.55)`；图片 `cover` 铺满 | — |
| 配对 | 单数页在右、双数页在左；第 1 页单独在右，左边空 | — |
| 当前页 | **页外** 3px `#E8CC99`（brassHi）描边，外扩 3px（`outline-offset:3px`） | 现在是页内 2px 边框，把图挤小 |
| 书口 | 左页**背后**叠整张纸页（同 340×480），第 k 层（k=1…min(剩余页,10)）向左错开 4k px、向下 2k px，颜色 `#cfc2ab`，亮度 `1-0.05k`，阴影 `0 1px 2px rgba(0,0,0,.4)`，层级越深越靠下；右页同理向右错开；右侧书口里**没拆的页**那一层用 `#3b2629` | 现在是页外 4px 宽深色竖条，最多 10 条＝iPad 右侧黑条 |
| 书脊 | 两页中缝一条 80px 宽横向渐变：`transparent → rgba(0,0,0,.32) 45% → rgba(0,0,0,.5) 50% → rgba(0,0,0,.32) 55% → transparent`，压在两页上面 | 现在是平涂 35% 黑带 |
| 没拆的页 | 照样显示真实页图，加 `blur(6px) brightness(.32)` | 现在是纯深色块 |
| 翻页 | 一张**有正反两面**的叶片（正反各一张图，`backface-visibility:hidden`，反面先转 180°），绕书脊 `rotateY`，0.32 s，`cubic-bezier(.45,.05,.35,1)`，透视 2200px，叶片阴影 `0 10px 30px rgba(0,0,0,.45)`。**向后翻**：右页从 0° 转到 −180°，正面是旧右页、反面是新左页，底下右页先换成新右页；**向前翻**：从 −180° 转回 0°，反面是旧左页、正面是新右页，底下左页先换成新左页 | 现在单面、只从右边翻、往回翻方向错 |
| 圆点条 | 书下方居中 600×52 玻璃胶囊（圆角 26，`backdrop blur 20`），每页一颗圆点均匀分布。普通（读过）12px `brass` 不透明度 .7；当前 22px `brassHi` 外圈 5px `rgba(232,204,153,.22)`；下一页要拆的 14px 深红径向渐变（`#c4453f → #9E2A2B → #5c1414`）；没拆的 12px 空心 1.5px `ink3` 描边、不透明度 .5 | — |
| 拖动 | 按住圆点条任意位置立即跳到最近那页，拖动时书页一对一对跟着翻；手指正上方 58px 浮出当前页码（26px、600 字重、brassHi），松手 0.2 s 淡出 | 现在每次移动都 `runOnJS`，延迟大 |
| 封印 | 角色本拖到没拆的页时停在已拆的最后一页，深红点左右抖一下（0.35 s，±4px）；手册不限制 | — |
| 左右滑 | 书上左右滑一次翻一对页 | — |
| A 沉浸 | 进入开本后顶栏（座位、环节、右上工具）和底部导航全部收起；书和圆点条在整屏居中；只留右上一个「合上」小按钮（`v7/05.png`）。**不显示任何页码数字**（拖动时浮出的页码除外） | 现在书被顶部 chip 挡住；页码数字和圆点重叠 |

性能要求：
- 拖圆点的手势在 UI 线程算页码（worklet），用 `useAnimatedReaction` 只在页码变化时 `runOnJS` 一次。
- 书页、叶片、书口全部用 3.1 的统一入口取本地图；开本进入前预取当前对页和前后各一对。

### 4.5 第一轮遗留：启动白底
App 打开时白底一行「本局主持 · 平板端」：给 `apps/tablet-rn/app.json` 配 `splash`（背景 `#1B0A0E`，无文字，可放 `assets/` 里已有图标）和 `backgroundColor`。交回说明写清这是推测原因、iPad 上未验证。

---

## 第五部分 · 管理员：可以有多个（用户 11-30 定）

现状：电脑端只有按角色设管理员（`TabletSpikeState.cs:642 SetRoleAdmin`）和全部撤销（`:670 ClearAdmins`），平板之间只能「转让」（`:620 TryTransferAdmin`，`TabletWebHost.AdministrationEndpoints.cs:55–78` 的 `transfer`）。`ConnectedDevices`（`:607`）已经能列出在线设备。

1. 服务端：新增按设备设为 / 撤销管理员（`SetDeviceAdmin(deviceId, bool)`），持久化方式照 `SetRoleAdmin`（`SaveAdmins`）。平板端管理员可以把别的在线平板设为管理员或撤销（新动作 `grant-admin` / `revoke-admin` 取代 `transfer`）。管理员也可以撤销自己；**撤销后管理员数可以为 0**，此时沿用 ADR 0017 的规则：下一台连上的平板自动成为管理员，这条不改。
2. `ConnectedDevices` 增加：角色名（没选角显示「还没选角」）、在线 / 离线（离线的保留在列表里灰显，按 `PresenceTimeout` 判断）。
3. 平板：游戏中顶栏座位 chip 后面加一个「管理员」chip（`v9/02.png` 左：`brass` 色字、`brass` 55% 描边），只有管理员能看到；点它弹出设备弹层（和大厅同一个组件），每行「设为管理员」或「撤销」，本机一行写「本机 · 管理员」。非管理员没有这个 chip（`v9/02.png` 右）。
4. 测试：多个管理员同时有效、撤销其中一个不影响另一个、离线设备不能被设为管理员、非管理员调 `grant-admin` 返回 403。旧的 `transfer` 测试改成新动作，不删。

## 第六部分 · PC 设置 › 平板：设备列表（`v9/01.png`）

- 位置：PC 设置页的平板区（`apps/pc-ui/src/ProductionShell.tsx:250` 起的 `tablet-grants`），快照来自 `src/LocalDm.App/PcUi/`。
- 每台平板一行：图标 · 设备名（「平板 87ab」）· 角色 · 在线圆点 + 文字 · 管理员徽标（`brass` 描边小胶囊）· 右侧按钮（管理员行「撤销」，其他在线行「设为管理员」，离线行没有按钮且整行 50% 不透明）。按钮都在最右一列对齐。
- 下面一行说明：「管理员能在平板上选剧本、开局、推进环节，可以有多个。」
- 旧的按角色「管理员」开关去掉，改用这张表；「撤销全部管理员」保留在表下方。专属卡授权开关保持原样。
- 测试：PC 快照投影测试覆盖设备列表字段；`apps/pc-ui` 的组件测试覆盖三种行。

---

## 七、截图对照验收（每块界面必做，交回时附上）

1. 网页演示入口：`apps/tablet-rn/App.tsx:18` 的 `applyWebQueryShowcase` 用网址参数直接打开某个界面（`?stage=…&section=…&theme=dark|light`）。现在没有大厅、下载页、开本、管理员弹层的参数——**给它们加参数**（例如 `stage=waitingStory&lobby=1`、`download=running|space|done|offline`、`book=1&page=5`、`devices=1`），用 `fixtures.ts` 的假数据，不连电脑。
2. 截图脚本照 `apps/tablet-rn/scripts/shots.mjs` 的写法（视口 1180×820，用 `.tools/playwright-browsers` 里的 Chromium），新写 `scripts/compare-1130.mjs`：对每个界面截「实现」的夜场、日场，再和对应参考 PNG 的那一半拼成左右并排图，存到你 worktree 的 `.local/compare-1130/`（`.local/` 被 git 忽略）。**不要存 `apps/tablet-rn/docs/shots/`，那个目录是被跟踪的；参考动画的截帧里有真实剧本页，绝不能进提交。** 每次提交前 `git status` 里不能出现任何 PNG、WEBM、MP4。脚本本身可以提交。
3. **开本动画**：用 Playwright 打开 `reader-book-anim.html`，在自动演示的 300、1300、2500、3500、5000、6100、7350、8000、9000 ms 各截一张；再用 Playwright 的 `recordVideo` 录参考动画和你的实现各一段（实现这边用网页演示入口模拟：进入开本 → 拖到第 1 页 → 拖到第 11 页撞封印 → 退出）。并排图和两段视频都放进上面的目录。
4. 每块界面在交回说明里给一张对照表，逐项写「一致 / 不一致（原因）」。开本至少逐项核对 4.4 表格的每一行；下载页核对四个状态和对号样式；大厅核对布局、两侧剧本、角色排、按钮、设备弹层。
5. 网页没有原生玻璃模糊和 iPad 字体，这两项差异可以写「网页限制」；**别的差异都不能用网页限制当理由**。
6. **网页一致不等于 iPad 一致**：模糊、`brightness`、`backfaceVisibility`、透视 + `rotateY`、外描边、阴影在 Chromium 里都能显示，在 iOS 上有的不生效或要换写法（例如 expo-image 的 `blurRadius`、用外包一层 View 代替 outline）。4.4 表格每一行，在对照表里额外写两栏：**用的是哪个 RN / Reanimated / expo-image 接口**，以及**在 `node_modules` 里哪个类型定义或文档确认它支持 iOS**（写文件路径和行号）。只靠网页截图确认的，归进交回说明的「没能验证的」。
7. 你的对照表是自查，不是验收；验收由 Claude 在你的 worktree 里重跑 `compare-1130.mjs`、逐张看并给用户看，再加 iPad 真机录屏对照参考动画。

## 八、交回前检查

- 每部分的定向测试；最后 `pwsh -File scripts/check.ps1` 全量（它会自动杀残留进程；新 worktree 先跑 `pwsh -File scripts/sync-local-fixtures.ps1`）。
- `rg -n "imageSource\(" apps/tablet-rn/src` 的结果贴进交回说明。
- `cd apps/tablet-rn && npx tsc --noEmit && npx jest` 通过。

## 九、交回说明必须包含

1. 分支 HEAD、每个提交的 SHA 和改了哪些文件。
2. 第一部分的尺寸表和最终选的长边。
3. 每块界面的截图对照表（第七节第 4 条），以及并排图、视频的路径。
4. 「做不到的地方」：哪些参考元素没能照做、为什么、怎么替代的（第〇节第 2 条）。
5. 「没能验证的」：逐条写，没在 iPad 上跑过的不许写成通过（iPad 真机验收由用户和 Claude 做）。
6. 最没把握的 3 处。
7. 静态自查：改了 `package.json` 就同步 `package-lock.json`；新增或引用的字面量类型（`IconName` 等）`rg` 出定义和所有对照表核对；.NET 开了 TreatWarningsAsErrors，xUnit 分析器警告即编译错误；改了签名就 `rg` 出全部调用方（含 `tests/`）一起改。
