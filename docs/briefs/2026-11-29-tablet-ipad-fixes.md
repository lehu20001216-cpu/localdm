# 2026-11-29 平板 iPad 实测修复与新功能（派给 terra）

背景与根因见根目录 `HANDOFF.md`「10 条问题」表（第 4–13 条）。用户已逐条拍板，下面是结论，不要重新设计。
设计演示（带真实剧本页，**只在本机，不进仓库**）：`D:\2\dev\dm\.local\design\`
- `reader-book-anim.html`：开本视图 + 圆点滑条动画（第 4 部分）
- `unseal-k.html`：数字灌光拆封动画（第 3 部分）
- `download-progress.html`：选角后下载页三种状态（第 2 部分）
用浏览器打开看动效；参数以本文为准。

## 总规则
- 只改 `apps/tablet-rn/`（第 2 部分如需服务端另说明）。分五部分**按顺序**做，每部分做完跑它的检查再做下一部分；每部分一个提交，提交信息用中文。
- 不删除、不跳过测试；不为某一本剧本写专属逻辑。
- 平板界面不用火漆、封条、牛皮纸这类实物道具（用户嫌廉价）；颜色、圆角、玻璃用 `src/theme/tokens.ts` 和现有 `GlassSurface`。
- 改到的地方先 `rg` 所有调用处再改。
- 每部分检查：`cd apps/tablet-rn && npx tsc --noEmit && npx jest <本部分相关测试文件>`；最后一次性跑 `npx jest` 全量。
- 用户要求：剧本原件、页面内容不打印进提交、日志、测试快照。

## 第 1 部分 · 已确认的 bug（HANDOFF 第 5、6①、10、12 条）
1. **第 5 条 线索切网格后回来先闪横滑**：`src/screens/CardsScreen.tsx:104` `useState(false)`，第 118–124 行异步读 `getPref('localdm.cardLayout')`。改法：模块级缓存 `let cachedCardLayout: 'grid' | 'wall' | null = null;`，`useState(() => cachedCardLayout === 'grid')`；读到设置后写缓存；所有调用 `setPref('localdm.cardLayout', …)` 的地方同时写缓存。首次读完之前（缓存为 null 且未读完）舞台区先不渲染卡片，避免闪。
2. **第 6① 条 角色本卡顿**：`src/screens/ReaderScreen.tsx:121–124` 的 `useAnimatedStyle` 在 worklet 里读 `app.immersive`，把整个 AppState 拷进 UI 线程（Metro 日志刷 `[Worklets] Cannot copy value of type AppState`）。改法：组件里先算 `const penBarShown = penBarOpen && !app.immersive;` 再在 worklet 里只用这个布尔值。然后 `rg -n "useAnimatedStyle|useDerivedValue|useAnimatedReaction|Gesture\." src` 把所有 worklet 里引用 `app.`（或任何类实例）的地方同样改掉。
3. **第 10 条 离线缓存写入后被删**：`src/data/offlineReaderCache.ts:183–205`。expo-file-system 的 `move()` 会把源对象的 uri 改成目标，所以 `finally` 里 `partBin.exists` 为真，把刚写好的正式文件删了（`.sha256` 同理）。改法：`let binMoved = false, shaMoved = false;` move 成功后置真，`finally` 只在未移动时删临时文件。补测试（放进现有覆盖 ReaderCache 的测试文件，`rg -ln "setReaderCacheTestAdapters" __tests__`）：假文件系统的 `move(dest)` 要像真的一样把源对象指向 dest，走「写入 → 读回」，断言读回的字节和写入一致；这个测试在旧代码上必须失败。
4. **第 12 条 线索连续快滑右半截空白**：
   - `CardsScreen.tsx:287–295` 的 `onEnd`：松手立刻 `runOnJS(commitIndex)(target)`，不再等 `withSpring` 的 `finished` 回调（连续快滑时上一次回弹被打断，`finished` 为 false，索引一直不更新）。
   - 第 562 行挂载窗口 `Math.abs(idx - selectedIndex) > 3`：改成按实际位置。用 `useAnimatedReaction(() => Math.round(position.value), (v, prev) => { if (v !== prev) runOnJS(setRenderCenter)(v); })`，挂载 `|idx - renderCenter| <= 4 || |idx - selectedIndex| <= 4` 的卡。
   - 预取：`selectedIndex` 变化时对前后各 4 张卡的正面图调用 expo-image `Image.prefetch(uris, { headers, cachePolicy: 'memory-disk' })`（类型见 `node_modules/expo-image/build/Image.d.ts:44`；地址和 headers 从 `app.cardImageSource(cardId, 'front')` 取，和现在渲染用的一致）。
   - 第 216–220 行 `gap > 3` 时直接跳位的逻辑保留。

## 第 2 部分 · 选角后全量下载 + 进度页 + 清除按钮（第 13 条）
用户定：选完角色后的第一件事就是把这局剧本的**全部内容**下载到平板——包括**还没拆的角色本页**、流程手册、真相复盘、已经发下来的线索卡（正反面）；下载时可以「先进去看，后台接着下」；**不自动删除**，改为玩家手动清除。
1. `src/data/appState.ts:1982–2000` `authorizedReaderPaths`：角色本从 `1..opened` 改成 `1..source`（全部页；界面上照旧逐页长按拆，只是图先存好）。真相：服务端已经总是下发 `truthUnlocked = true` 和 `truthPageCount`（`src/LocalDm.Tablet/TabletWebHost.cs:439–440`），保持现在的读取即可，不加门槛。电脑端角色本页接口本来就不限制拆封（`TabletWebHost.cs:527` 只判页数上限），服务端不用改。
2. 后来新发的线索卡：连着网时照现有机制进缓存（`refreshReaderCache` 路径），确认新卡到达后会被下载。
3. 进度：在 `OfflineReaderCache` / AppState 上暴露按类别的进度（角色本 / 流程手册 / 真相复盘 / 线索卡，各自 ready/total，按路径前缀 `/tablet/role/`、`/tablet/handbook/`、`/tablet/truth/`、`/tablet/cards/` 分组），以及已下载字节数（用写入的字节长度累加）。剩余时间 = 已用时间 / 已下字节 × 剩余字节估算（剩余字节用已下平均每项大小 × 剩余项数）。纯函数写在 data 层并加单测。
4. 新屏 `src/screens/DownloadScreen.tsx`，在 `App.tsx:72–76` 的路由里：已选角色且本局缓存未完成、玩家没点「先进去看」→ 显示它；进入时自动开始 `prepareReaderCache()`。三种状态照 `download-progress.html`：
   - 下载中：左边是角色本第 1 页（封面）大图，未完成部分从上往下压暗（压暗比例 = 1 − 进度）；右边标题「把剧本存到这台平板」、大号百分比、进度条、`已下 MB / 总 MB` 和「还要约 N 秒」、四行分类进度（完成变绿色对勾）、按钮「先进去看，后台接着下」、底部小字「不需要时可以在「阅读设置」里一键清除。」
   - 完成：绿色对勾「都存好了」、说明「断网也能看角色本、手册、真相和线索。主持人之后发的新线索，连着网会自动存下来。」+ 同一句清除提示；1 秒后自动进入。
   - 断网：标题「和电脑断开了」、进度变灰、「连上后自动接着下」；按钮「重试」和「先看已存的」。重新连上后自动继续。
   - 「先进去看」后后台继续下载；阅读设置里能看到进度。
5. 清除：`src/components/ReadingSheet.tsx:174–178` 的「清理本局缓存」改名「清除已下载的剧本」，点了先弹确认，确认后调用 `app.clearReaderCache()`（`appState.ts:2184`）清空**全部**已下载内容；清除后本局不再自动重新下载，玩家可在同一处点「重新下载」。不要新增任何「玩完自动删除」的逻辑。
6. 测试：`authorizedReaderPaths` 在 `openedPages` 小于总页数时仍包含全部角色本页；按类别进度计算；剩余时间估算。

## 第 3 部分 · 拆封改「数字灌光」，特效只留流星彩蛋（第 7、8 条）
1. 未拆封页（`ReaderScreen.tsx` 约 470–680 行的 sealed 封面、`ChargeFx`、样式第 959–985 行）整体换成新组件 `src/components/unseal/NumeralFill.tsx`，参数照 `unseal-k.html`：
   - 底：该页原图（未拆页现在也已下载）用 expo-image `blurRadius` 约 30 + 半透明深色遮罩（亮度约 0.5）+ 细颗粒；
   - 页码：大号细体衬线数字（iOS 用 `Didot`，字重 300，字号约页面高度的 0.37），Skia 画：描边层（1px，奶油色，未按时透明度在 0.18–0.34 间约 4.4 秒一周期地呼吸，按住时 0.4）+ 填充层（从下往上按进度裁切，液面处一道更亮的细边，渐变 `#E9CF9C → #F4E2BC → #FFF6E2`；光晕半径 10+30×进度，透明度 0.15+0.35×进度）；页码下方小字「按住」，字距大，按下后隐藏；
   - 按住：进度线性上升，**1.1 秒**灌满；松手 **0.45 秒**退回；按住过程中底图模糊 30→22、亮度 0.5→0.6、页面放大到 1.012；
   - 灌满：0.7 秒揭开——数字在前 45% 时间内淡出并放大到 1.08，中间一道暖白径向闪光（35% 时最亮），底图模糊→0、遮罩→0；然后切换成正常页并提交拆页（沿用现有拆页接口与「只能拆下一页」规则）；
   - 揭开开始时播一个很轻的提示音（见第 4 步），遵循 iOS 静音开关；
   - 继续使用 Reanimated 共享值驱动，worklet 里不要读 `app`。
2. 删除火 / 冰 / 雷 / 蜡 / 墨：`src/components/unseal/` 下 `fire.ts`、`ice.ts`、`bolt.ts`、`wax.ts`、`ink.ts`，`kinds.ts` 的 `KINDS` 只留 `'meteor'`，`sfx.ts` 去掉对应条目，`apps/tablet-rn/assets/sfx/` 删掉对应 wav，`scripts/gen-unseal-sfx.mjs` 去掉对应合成。`core.ts`/`art.ts`/`stroke.ts` 若流星仍用到就保留，没人用就删。第 8 条（闪电铺满全屏）随之作废。
3. 流星彩蛋：**每局最多出现一次，随机挑一页**。纯函数 `pickMeteorPage(pageCount, rand)` 返回 `2..pageCount` 的整数（只有 1 页时不出现）；按「会话 id + 角色 id」持久化在 `KeyValueStore`，重启 App 不重抽。拆到那一页时，灌满后用流星特效代替普通揭开。加单测（范围、持久化后不变、不同会话会重抽）。
4. 提示音：在 `scripts/gen-unseal-sfx.mjs` 里新增 `unseal-open.wav`：两个正弦分音 1320 Hz + 1980 Hz（后者音量 0.4），起音 5 ms，指数衰减 0.6 秒，峰值约 −18 dBFS；生成后放进 `assets/sfx/`，`sfx.ts` 加 `open` 条目。

## 第 4 部分 · 角色本 / 手册跟手缩放，和线索横滑一样（第 4 条）
`ReaderScreen.tsx` 的三页舞台（`swipeGesture` 第 162–183 行、`drag` 共享值）：加上和线索横滑相同的效果——两侧页缩到 0.78、调暗，滑动时按 `|页序号 − 当前位置|` 连续插值（参考 `CardsScreen.tsx:850–870` 的 `interpolate` 写法和 `SIDE_SCALE = 0.78`），手指移多少页面跟多少，滑到中间的页逐渐放大变亮。角色本和手册共用这个屏，一起生效。

## 第 5 部分 · 角色本开本视图 + 圆点滑条（第 11 条）
照 `reader-book-anim.html`：
1. 在阅读舞台上**两指捏合（往里收，scale < 0.85 时松手）**进入开本；开本里**两指张开（scale > 1.15）**回到横滑，停在开本里选中的那页。角色本和手册都可用。
2. 开本布局：一本摊开的书，左右两页并排、中缝阴影；配对规则：第 1 页单独在右，之后单数在右、双数在左（当前页所在的那一对）；当前页加一圈铜色描边（`brassHi`）。左侧书口厚度 = 左页之前的页数，右侧 = 右页之后的页数（每页错开约 4px，最多画 10 层）；角色本里未拆的页在右侧书口用深色。左右滑整对翻页。
3. 书下面一条玻璃胶囊里的一排圆点（每页一个）：读过的铜色小点、当前页大点带光圈、下一页要拆的用深红点、未拆的空心点。手指按住在圆点上拖动，书页跟着一对对快速翻（翻页叶片绕书脊 rotateY 0→−180°，约 0.32 秒，透视），手指上方浮出页码。角色本拖到未拆的页时停在已拆的最后一页，深红点左右抖一下（不能跳过封印）。手册不限制。
4. 动画：进入 / 退出用 0.7 秒 `cubic-bezier(.32,.72,0,1)` 一样的曲线（Reanimated `Easing.bezier`），三页位置平滑变成书的两页，书口和圆点条淡入。
5. 纯函数（配对、书口层数、拖动位置→页码、封印截断）放 data 或 utils 并加单测。

## 不在这次范围
- 第 9 条管理员（电脑端设备列表 / 平板顶栏标识）：要先给用户看界面图，另派。
- 第 1、2、3 条（启动页、大厅、自动连接）：等用户真机测试结果。

## 交回
最后一条回复写：分支名、每部分的提交号、每部分检查的结果（贴失败输出）、没做完或偏离本文的地方。不要推送，不要合并到 main。
