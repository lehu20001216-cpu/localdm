# 从 T3 Code iOS 端可学的东西（2026-11-28 读 pingdotgg/t3code `apps/mobile`）

T3 是 Expo/React Native，外观交给 iOS 原生控件，自己写了 12 个原生模块（`apps/mobile/modules/`）。下面只列对本平板有用的，按价值排。

## 现在就该学
1. **原生液态玻璃**：`components/ui/GlassSurface.tsx` 用 iOS 26 系统 GlassView（regular / clear / none 三档），低版本回落 `BlurView intensity 80` + 半透明底。阴影 深 .22 / 浅 .08，半径 28，偏移 14；玻璃圆角 32（`lib/designTokens.ts`）。
2. **原生看图器**：`t3-native-controls/ios/T3NativeImageViewer.swift`（952 行，仿「信息」App）：点缩略图立刻用缩略图像素打开、原图到了再变清晰；只给当前页和左右邻页解码原图；一次只解一张。→ 线索卡放大、角色本全屏的同一种做法，正好解决「线索卡加载慢」。
3. **原生分段控件 / 侧栏标签栏**：`T3SegmentedControlView.swift`（UISegmentedControl，带玻璃放大镜）、`T3SidebarTabBarView.swift`（iPad 侧栏 UITabBar）。→ 「流程手册 / 真相复盘」、夜读三档、玻璃三档直接用系统分段控件；底部胶囊可考虑系统 TabBar（iOS 26 自带玻璃和按下放大）。
4. **系统语音识别**：`t3-voice-transcription/ios/AppleSpeechEngine.swift` 用 SpeechAnalyzer + SpeechTranscriber（改自 @react-native-ai/apple，MIT）。→ 我们 `t3/ios-device-speech-transcription` 分支同一套 API、Swift 还没编译过，可拿它对照查错。
5. **触感反馈**：`expo-haptics` 在 32 个文件里用（复制、菜单等）。→ 拆封按满一圈、翻页到底、投票提交、新线索到达给一下震动。

## 以后再学
- **WebSocket 压缩**：`t3-web-socket/ios/T3WebSocketModule.swift` 换用 URLSessionWebSocketTask，只为拿到 permessage-deflate，大快照不再裸传；帧切 48 KiB。→ 平板断线/大包慢可对照。
- **退后台宽限**：`T3BackgroundGraceSubscriber.swift` 用 `beginBackgroundTask`，切出去一会儿连接不立刻断。
- **语音时保持常亮**：`expo-keep-awake` 只在语音输入时开。→ 我们阅读时也该防锁屏。
- **键盘快捷键**：`T3KeyboardCommandsModule.swift`（UIKeyCommand），外接键盘用。
- **SF Symbols 图标**（`expo-symbols`）、**桌面长按快捷菜单**（`expo-quick-actions`）、**滚动边缘模糊**（`T3ScrollEdgeBleedView.swift`）、**一整块带圆角洞的模糊**（`T3FrostedCutoutView.swift`，避免多块模糊拼缝）。

## 对我们的含义（推测，待验证）
Flutter 自绘控件拿不到上面这些原生效果。可选：关键表面（胶囊、抽屉、分段控件、看图器）用平台视图嵌原生 UIKit；或换 SwiftUI 写 iPad 端。动手前要先做个小样测性能和手感。
