# Android 平板端功能对照表（vs iPad）

- **基线提交**：`b23e6d5b`
- **范围**：仅限平板 RN 端 `apps/tablet-rn`（不改 PC 和后端行为）
- **原则**：iPad 优先，安卓追平 iPad 现有功能，不新加功能；笔迹一期复用已有 Skia / SVG 路径，不做原生笔迹模块。

## 产品规矩核对（保持不变）

- 手册、真相、线索卡对所有平板随时开放。
- 拆封随时可拆，一键拆封拆到下一个停读点。
- 界面里不出现对号、箭头（`✓` `→` `←` `›`）。
- 手指书写仅在角色本全屏放大后生效（需手动开启，默认不误触）；个人黑板与共享黑板保持仅手写笔落笔，手指用于拖动与缩放。
- 读本（手册/真相）不分屏开个人黑板（仅角色本支持）。

## 一、原生模块（`apps/tablet-rn/modules/*/expo-module.config.json`）

| 模块 / 功能 | iPad 实现 | 安卓现状 | 安卓做法 | 理由 |
|---|---|---|---|---|
| `localdm-metrics`（设备型号 / 构建号 / 运行态） | `platforms: ["apple","android"]`，Swift `LocalDmMetricsModule` | 已实现 Kotlin `LocalDmMetricsModule.kt` 并通过 `nativeBridge.getNativeMetricsModule()` 读取 | 同等实现 | 已有双端原生实现，直接复用 |
| `localdm-pencil-kit`（`LocalDmPencilKit` 角色本/读本手写批注与 PDF 合成、`LocalDmBoardCanvas` 个人/共享白板画布） | `platforms: ["apple"]`，Apple PencilKit 原生画布、工具栏、撤销/重做、裁剪合成 | `nativeBridge.ts` 仅 iOS 加载；角色本回落为 `NativePencilCanvas` 的 SVG 叠加层，个人/共享白板走 `SkiaBoardCanvas` | 用已有退路 | 一期约定使用现有 Skia 画布与 SVG 笔迹路径，不做安卓原生笔迹模块；笔迹延迟与贴合手感需真机复核 |
| `localdm-apple-speech`（端侧语音转文字） | `platforms: ["apple"]`，Apple Speech 优先转写，不可用时回落电脑端 | `nativeBridge.ts` 仅 iOS 加载；`appleSpeechStrategy.ts` 直接走 `fallbackToServer`，录音端使用 `useAndroidPcmRecorder.android.ts`（`expo-audio` 16kHz 单声道 int16 PCM） | 用已有退路 | 端侧 Apple Speech 仅限 Apple 平台；安卓采集 16kHz PCM 直传主持电脑转写，保持统一体验 |
| `localdm-image-viewer`（全屏看大图图库） | `platforms: ["apple"]`，原生全屏看图器（非角色本走 `openImageViewerTask`） | `nativeBridge.ts` 仅 iOS 加载；`ReaderScreen.tsx` 中角色本和退路统一走 RN 全屏批注查看器，线索卡走 `ClueZoom` | 用已有退路 | RN 查看器与 `ClueZoom` 已支持缩放、翻页、翻面、相关记录和返回键关闭 |
| `localdm-role-pdf-export`（角色本 PDF 导出） | `platforms: ["apple"]`，原生 `prepareRolePdf` 生成 PDF，配合 PencilKit 合成批注 | `nativeBridge.ts` 仅 iOS 加载；`rolePdfExport.ts` 走 `prepareAndroidRolePdf`（`expo-print` HTML 转 Letter PDF + 归一化 SVG 批注叠加），再用 `expo-sharing` 以 `application/pdf` 分享 | 用已有退路 | 已有完整退路并校验页数一致、拒绝非法笔迹数据、清理临时文件；无 iOS UTI 参数 |

## 二、`src` 与 `App.tsx` 中所有 `Platform.OS` iOS / Android 分支

| 文件与分支 | 功能 | iPad 实现 | 安卓现状 | 安卓做法 | 理由 |
|---|---|---|---|---|---|
| `apps/tablet-rn/App.tsx:261` | 系统 UI、常亮与物理返回键挂载 | 仅 `Shell.tsx` 调用 `useKeepAwake()` | 安卓额外挂载 `<AndroidSystemUi />`（沉浸栏 + 可选常亮 + `BackHandler`） | 同等实现 | 安卓全生命周期都需要隐藏状态/导航栏与处理系统返回键 |
| `apps/tablet-rn/src/components/androidSystemUi.tsx:24` | 返回键注册表与可选常亮 | iOS 不注册 `BackHandler` | 安卓通过 `useAndroidBack` 注册到 `AndroidBackRegistry`，按优先级消费返回键 | 同等实现 | 适配安卓硬件/手势返回键，保证优先级与弹窗层级一致 |
| `apps/tablet-rn/src/components/AppIcon.tsx` (120, 144, 146) | 图标渲染 | 可选 `expo-symbols` SF Symbols | `ANDROID_SF_SYMBOLS` 映射后走统一 SVG 图标渲染 | 用已有退路 | SF Symbols 仅 iOS 支持，SVG 保证图形一致性 |
| `apps/tablet-rn/src/components/GlassModal.tsx` (70, 144, 202) | 弹窗遮罩、减弱透明度与键盘避让 | iOS `KeyboardAvoidingView` 用 `padding`，遮罩用系统/BlurView 模糊 | 安卓监听 `reduceTransparencyChanged` 切实色；启用 `AndroidLiquidGlass` 模糊底纱；`KeyboardAvoidingView` 交由 `adjustResize` | 用已有退路 | Android SDK 58 无原生 `BlurTargetView` 实时背景模糊，用 Skia 液态玻璃兜底；输入法用 `resize` 模式 |
| `apps/tablet-rn/src/components/GlassSurface.tsx` (76, 112, 115, 209, 246) | 液态玻璃面板 | iOS 优先 `expo-glass-effect` 原生玻璃，其次 `BlurView` | 安卓走 `AndroidLiquidGlass`（Skia 渐变折射 + 边缘高光），`solid` 模式降为实色 | 用已有退路 | 避免不同安卓 GPU 模糊失效和滚动掉帧；真实帧率需真机复核 |
| `apps/tablet-rn/src/components/NativePencilCanvas.tsx:28` | 阅读器手写画布 | iOS 有 `LocalDmPencilKit` 时挂原生画布 | 安卓不调用 `requireNativeViewManager`，渲染图片/纸纹 + 按 `contentFit` 对齐的 SVG 笔迹叠加层 | 用已有退路 | 一期约定使用 Skia/SVG 路径，已跳过 NaN 无效点 |
| `apps/tablet-rn/src/components/PersonalBoardCanvas.tsx:73` | 个人白板画布 | iOS 有 `LocalDmBoardCanvas` 时挂原生白板 | 安卓走 `SkiaBoardCanvas` | 用已有退路 | 符合一期决策，不做原生白板模块 |
| `apps/tablet-rn/src/components/SharedBoardCanvas.tsx:114` | 共享白板画布 | iOS 有 `LocalDmBoardCanvas` 时挂原生白板 | 安卓走 `SkiaBoardCanvas` | 用已有退路 | 符合一期决策，不做原生白板模块 |
| `apps/tablet-rn/src/components/useKeyboardInset.ts:14` | 贴底键盘高度共享值 | iOS 监听 `keyboardWillChangeFrame` 计算停靠键盘高度 | 安卓直接返回 0，由各页面监听 `keyboardDidShow` / `keyboardDidHide` 配合 `adjustResize` | 用已有退路 | 安卓无 `keyboardWillChangeFrame` 事件，配合 `softwareKeyboardLayoutMode: "resize"` 已足够 |
| `apps/tablet-rn/src/data/appleSpeechStrategy.ts:184` | 端侧语音识别策略 | iOS 且 `LocalDmAppleSpeech` 可用时启用 | 安卓固定返回 `false`，直接走服务端转写 | 用已有退路 | Apple Speech 为 iOS 独有 API |
| `apps/tablet-rn/src/data/appState.ts:1578` | 断连提示文案 | 提示开启 iPad「本地网络」权限 | 提示同一 Wi-Fi 或电脑热点，不提 iPad 专属设置路径 | 同等实现 | 平台文案正确 |
| `apps/tablet-rn/src/data/nativeBridge.ts` (91, 98, 105, 112, 119, 353) | 原生模块桥接与空实现兜底 | 加载全部 5 个原生模块 | 仅加载 `LocalDmMetrics`，其余 4 个 Apple 模块返回 `null` / 空操作Promise | 同等实现 | 防止安卓调用不存在的原生模块报错崩溃 |
| `apps/tablet-rn/src/data/readerCapture.ts` (98, 329) | 角色本区域截图贴纸 | iOS 有 PencilKit 时走原生 `renderRolePdfPageCropped` 合成底图+笔迹 | 安卓跳过原生合成，使用裁切元数据与归一化笔迹走非原生降级 | 用已有退路 | 不依赖 iOS 原生 PDF/PencilKit 渲染管线 |
| `apps/tablet-rn/src/data/rolePdfExport.ts` (46, 68, 91) | 角色本 PDF 生成与分享 | iOS 优先 `LocalDmRolePdfExport.prepareRolePdf`，分享带 `UTI: 'com.adobe.pdf'` | 安卓走 `prepareAndroidRolePdf`（HTML+SVG），分享仅传 `{ mimeType: 'application/pdf' }` | 用已有退路 | 完整支持带/不带批注导出与页数校验 |
| `apps/tablet-rn/src/data/useVoiceRecorderController.ts` (28, 266, 429, 551) | 语音录制参数、预热与格式校验 | iOS 预热 Apple Speech、录 `.wav` LINEARPCM 并校验 RIFF/WAVE 头 | 安卓检查 `useAndroidPcmRecorder` 可用性，录 16kHz 单声道 int16 原始 PCM 并跳过 WAV 头检查直接上传 | 用已有退路 | 匹配安卓 `expo-audio` `useAudioStream` PCM 输出；录音音质需真机复核 |
| `apps/tablet-rn/src/screens/ConnectScreen.tsx:45` | 连接页键盘高度 | 仅靠 `useKeyboardInset` | 安卓记录 `keyboardDidShow` 的 `endCoordinates.height` | 同等实现 | 避免手动输入地址时输入框被遮挡 |
| `apps/tablet-rn/src/screens/ReaderScreen.tsx` (765, 1501, 1563, 2667) | 阅读器看大图、左侧笔工具条、书写开关 | iOS 全模式可用 PencilKit 批注 | 安卓角色本走 RN 放大批注器 + 左侧 `PensBar` 与长按清空条；手册/真相 `fallback()` 走 RN 只读看大图 | 用已有退路 | 保持角色本手写可用；手册/真相无原生笔迹模块，不开启手写 |
| `apps/tablet-rn/src/screens/Shell.tsx:1161` | 顶栏/工具栏手写批注入口 | iOS 控管原生 `pencilToolPickerVisible`（仅模块可用时显示） | 安卓始终显示并切换 `readerPenOpen` | 同等实现 | 安卓使用 RN 笔工具条 |
| `apps/tablet-rn/src/screens/TalkScreen.tsx:1015` | 公聊输入栏键盘避让 | 用 `keyboardInset` | 安卓监听 `keyboardDidShow`/`Hide`，配合 `talkInputBottom` 避让 | 同等实现 | 适配 `adjustResize` |
| `apps/tablet-rn/src/screens/V2Screen.tsx:30` | V2 减弱透明度初值 | iOS 同步初值偏好不透明防闪 | 安卓异步读取 `isReduceTransparencyEnabled` | 同等实现 | 避免安卓首帧误锁实色 |
| `apps/tablet-rn/src/screens/WhisperScreen.tsx:141` | 私聊输入栏键盘避让 | 用 `keyboardInset` | 安卓监听 `keyboardDidShow`/`Hide` 调整底部偏移 | 同等实现 | 适配 `adjustResize` |
| `apps/tablet-rn/src/v2/ClueZoom.tsx:69` | 线索放大镜遮罩 | iOS 用 `AnimatedBlur` 渐变模糊 | 安卓用 `AndroidLiquidGlass` `role="veil"` | 用已有退路 | 避免安卓无 `BlurTargetView` 模糊失效 |
| `apps/tablet-rn/src/v2/kit.tsx` (367, 374) | V2 `Capsule` 胶囊玻璃容器 | iOS 优先 `expo-glass-effect` `GlassView` | 安卓渲染 `AndroidLiquidGlass` `role="capsule"` | 用已有退路 | 统一日夜透明度与边缘高光 |
| `apps/tablet-rn/src/v2/primitives.tsx:106` | V2 基础图标 | iOS 可选 SF Symbol `SymbolView` | 安卓直接返回统一 SVG 图标 | 用已有退路 | 跨平台一致 |
| `apps/tablet-rn/src/v2-pages/ChatCore.tsx:266` | V2 聊天输入栏键盘避让 | 用 `keyboardInset` | 安卓监听 `keyboardDidShow`/`Hide` 配合 `v2ChatInputBottom` / `v2ChatListBottom` | 同等实现 | 适配 `adjustResize` |
| `apps/tablet-rn/src/v2-pages/icons.tsx:191` | V2 扩展图标 | iOS 可选 SF Symbol `SymbolView` | 安卓直接返回统一 SVG 图标 | 用已有退路 | 跨平台一致 |
| `apps/tablet-rn/src/v2-pages/kitExtra.tsx` (678, 778) | V2 浮条底色与全屏遮罩 | iOS/Web 使用半透明底色与 `BlurView` | 安卓使用 `AndroidLiquidGlass` 兜底 | 用已有退路 | 统一视觉层级 |
| `apps/tablet-rn/src/v2-pages/PenToolbar.tsx` (96, 155, 158) | V2 笔工具浮条材质 | 非安卓半透明背景 | 安卓使用 `AndroidLiquidGlass` `role="toolbar"` 与 `overflow: 'hidden'` | 用已有退路 | 避免圆角外溢与背景透字 |
| `apps/tablet-rn/src/v2-pages/ReaderView.tsx` (933, 978) | V2 阅读器笔记区键盘避让 | iOS 监听 `keyboardWillChangeFrame` 并过滤浮动键盘 | 安卓监听 `keyboardDidShow`/`Hide`，按窗口高度差计算遮挡 | 同等实现 | 适配安卓键盘事件 |
| `apps/tablet-rn/src/utils/deviceLabels.ts` (3, 9) | 本机设备称呼 | 显示「我的 iPad」 | 显示「我的平板」 | 同等实现 | 平台文案正确 |

## 三、安卓特有能力与风险项

| 项目 | 现状与实现 | 分类 | 说明 |
|---|---|---|---|
| 返回键（`useAndroidBack` / `AndroidBackRegistry`） | 已在 `App.tsx`、弹窗（`GlassModal`、`AdminTakeoverModal`、`PhaseDrawer` 等）、看大图（`ClueZoom`、`FullscreenCardViewer`）、阅读器（`ReaderScreen`、`ReaderView`）、聊天页、小游戏等 30+ 处按显式优先级注册 | 同等实现 | 优先级：弹窗 > 看图 > 抽屉 > 沉浸 > 局部工具 > 根路由；需在真机复核手势返回体验 |
| 状态栏和导航栏（`AndroidBars` / `AndroidBars.android.tsx`） | `app.json` 配置 `androidStatusBar.hidden: true, translucent: true` 与 `expo-navigation-bar` 插件 `hidden: true`；运行时 `<AndroidBars />` 隐藏状态栏和导航栏 | 同等实现 | 仅安卓加载 `expo-navigation-bar`，不影响 iOS/Web |
| 息屏后断线与常亮保活 | `AndroidSystemUi` 调用 `useOptionalKeepAwake()`，`Shell` 亦调用 `useKeepAwake()`；断线重连走 `appState.ts` 退避重试 + `liveEvents.ts` 流重连 + `AppState` 回前台触发刷新 | 同等实现（弱网/息屏需真机复核） | 安卓厂商省电策略可能杀死后台连接，已列入真机 HIL 盲区 |
| 局域网明文 HTTP 权限 | `app.json` 中 `expo-build-properties` 已配置 `android.usesCleartextTraffic: true`，并声明 `INTERNET`、`CAMERA`、`RECORD_AUDIO` 权限 | 同等实现 | 允许连接同局域网 `http://<PC-IP>:<port>` 主持端 |
| 不同分辨率与分屏 | `apps/tablet-rn/src/components/androidLayout.ts` 的 `v2NavMetrics` 覆盖 16:10 横/竖屏、768px 竖屏与 540px 窄分屏，动态缩减字号/间距防换行裁剪；`ReaderView` / `ConnectScreen` 动态监听窗口尺寸 | 同等实现 | 覆盖常见安卓平板宽高比 |

## 四、本次修复与已知边界

### 本次修复
- **`SkiaBoardCanvas.tsx` 误打包 Web 版 CanvasKit**：原先文件内联 `await import('@shopify/react-native-skia/lib/module/web')`，导致安卓 Release bundling 静态追踪 `canvaskit-wasm` → `fs` 报错失败。已按仓库惯例拆分为 `apps/tablet-rn/src/components/loadSkiaWeb.ts`（原生空实现）与 `apps/tablet-rn/src/components/loadSkiaWeb.web.ts`（Web 异步加载），并新增 `apps/tablet-rn/__tests__/loadSkiaWeb.test.ts` 回归测试。

### 一期不做 / 保留退路的已知边界

- 安卓原生手写笔引擎（替代 `localdm-pencil-kit`）：一期不做，统一复用 Skia/SVG 路径。
- 安卓端侧离线语音识别（替代 `localdm-apple-speech`）：一期不做，统一采集 16kHz PCM 送电脑端转写。
- 安卓原生图库查看器（替代 `localdm-image-viewer`）：一期不做，统一使用 RN 查看器与 `ClueZoom`。
- 安卓原生角色本 PDF 合成器（替代 `localdm-role-pdf-export`）：一期不做，统一使用 `expo-print` HTML + SVG。
