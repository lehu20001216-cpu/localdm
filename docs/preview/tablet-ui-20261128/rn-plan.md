# iPad 平板端改用 Expo / React Native：实施方案（2026-11-28）

用户已定：iPad 先做，目标是 T3 Code iOS 端同级的原生质感；安卓以后再说。框架用 Expo / React Native（和 T3 同栈）。现有 Flutter 平板 `apps/tablet/` 保留不删，新 App 放 `apps/tablet-rn/`，接同一套电脑端 `/tablet/*` 接口，**不改 C# 服务端**。

## 必读（全是绝对路径，设计稿未提交，只在主仓库里）
- `D:/2/dev/dm/CLAUDE.md`：项目规矩（剧本内容不进汇报；手册、真相、全部线索卡任何平板任何时候都能看，不加锁；角色本按长按逐页拆封；不为某本剧本写专属规则）。
- `D:/2/dev/dm/docs/preview/tablet-ui-20261128/direction-approved.md`：已定方向与用户原话。
- `D:/2/dev/dm/docs/preview/tablet-ui-20261128/spec-features.md`：必须覆盖的功能清单（逐条做到）。
- 设计参考图：`design-demos/a-glass/01–21.png`（每张左夜场右日场；**21 是角色本定稿**，01 作废；08 是手册定稿）；开场选角 `design-demos/v2/dir-1.png` 第三屏「海报墙选角」。
- 动效参考：`design-demos/motion.html`（浏览器打开，`?auto=1` 自动演示）与 `motion.mp4`；令牌、曲线、尺寸在 `design-demos/gen5.py`、`gen6.py` 的 CSS 里（夜场 #1B0A0E 底 + 黄铜 #D9B26F；日场 #F3ECE2 底 + 酒红 #8E2B33；曲线 cubic-bezier(.32,.72,0,1) 与回弹 (.34,1.4,.64,1)）。
- `design-demos/../t3-ios-learnings.md`：T3 可借的做法与文件路径（仓库 pingdotgg/t3code，MIT，用 `gh api` 读）。
- 行为参照（照着移植，不要改它）：`apps/tablet/lib/data/api.dart`、`app_state.dart`、`live_events.dart`、`models.dart`、`card_store*.dart`、`offline_reader_cache.dart`、`reader_notes.dart`，界面 `apps/tablet/lib/screens/*.dart`，测试 `apps/tablet/test/*`。原生：`apps/tablet/ios/Runner/PencilCanvasPlugin.swift`、`RolePdfExportPlugin.swift`。

## 步骤 → 怎么验证
1. **脚手架**：`apps/tablet-rn`，TypeScript，Expo SDK 用 App Store 上 Expo Go 当前支持的版本（T3 用 58）。依赖：`expo-glass-effect`、`react-native-reanimated`、`react-native-gesture-handler`、`expo-image`、`expo-haptics`、`expo-camera`（扫码）、`expo-secure-store`、`expo-file-system`、`expo-keep-awake`、`expo-symbols`。→ `npx tsc --noEmit` 通过。
2. **数据层**：把 api.dart / app_state / live_events / models / 卡片与离线缓存 / 笔记 移植成 TS；设备 id 与 secret、保存地址、轮询与事件流、断线重连行为与 Flutter 版一致。→ 用 jest 把 Flutter 测试里覆盖数据层的用例（轮询容错、认领、加载不卡死、投票、手册、笔记等）移植过来并通过。
3. **界面**：按参考图逐屏做（连接/相机不可用、海报墙选角、角色本三页并排+长按拆封+跳页提示+点中间页全屏+笔尖唤出工具条、草稿右侧可拖宽面板（只用笔）、笔记本按页、阅读设置（夜读三档、深浅/跟随、玻璃 清透/常规/实色 + 底色深浅滑杆、离线 x/y 与清理）、手册三页并排+两本切换、线索墙+分组+暂停分发+新到+已看过+翻背面/无背面提示+放大、空状态+准备卡片进度、对话（玩家/管理员：举手队列、跳过/清空、本人/全体、按住说话只在输入框旁且与发送同大）、环节面板（进度、已发材料、匿名投票；管理员 8 个按钮都二次确认）、我的座位（换电脑、导出 PDF、退出重选）、遮屏（轻点两下回来）、断线横幅（只读已下载、重试/重新扫码）、主持人正在说小标签+停止）。玻璃一律用 `GlassView`（iOS 26），不支持时回落 `BlurView` + 半透明底（照 T3 `GlassSurface.tsx`）。全局导航是底部玻璃胶囊：角色本 · 线索 · 手册 · 对话；草稿/笔记/遮屏/设置在右上。麦克风不进全局导航。
4. **动效**：照 motion.html 用 reanimated + 手势：翻页三页联动、拆封圆环、全屏放大与控件退场、胶囊选中块回弹滑动、页面切换淡入加轻缩放、抽屉弹出、新线索落入与发光、红点弹出；关键节点加触感（拆封完成、提交投票、新线索）。
5. **原生模块**（Expo modules，Swift）：PencilKit 画布（移植 PencilCanvasPlugin.swift，只响应 Apple Pencil）、角色本 PDF 导出（移植 RolePdfExportPlugin.swift）、全屏看图器（改自 T3 `T3NativeImageViewer.swift`，文件头注明 MIT 出处）。用 `requireOptionalNativeModule` 包一层：在 Expo Go 里没有原生模块时 App 照样能跑（看图退回 RN 缩放、手写提示「正式版可用」）。
6. **验证**：`npx tsc --noEmit`、`npx jest`、`npx expo export --platform ios` 全过；`npx expo start --web` 下用 Playwright 在 1180×820 截每一屏夜/日两套，放 `apps/tablet-rn/docs/shots/`，和参考图并排自查（web 没有原生玻璃，只看版式）；写 `apps/tablet-rn/README.md`：Windows 上怎么 `npx expo start`、iPad 用 Expo Go 扫码连上、怎么填电脑地址。

## 不做
- 安卓适配、云端打包、push、删 Flutter 版、改 C# / PC 端。接口缺什么就列清单，不要改服务端。
- 不 commit（用户要先看）。不在汇报、文档、测试数据里写任何剧本正文；测试用演示数据。界面不显示版本号。界面文字全中文。

## 交回时汇报
每步做到哪、跑过的命令和结果（数字）、截图目录、已知缺口（尤其 Expo Go 跑不了的部分、接口缺口）。
