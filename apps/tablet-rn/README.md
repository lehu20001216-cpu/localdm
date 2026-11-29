# 本局主持 · iPad 平板端（Expo / React Native）

## Windows 本机启动并用 iPad Expo Go 连接

1. 确认 Windows 电脑和 iPad 连在**同一个 Wi-Fi**（或 iPad 连上电脑开启的移动热点）。
2. 在本目录下启动开发服务（首次会提示登录或匿名使用，建议加 `--lan`）：

```powershell
cd apps\tablet-rn
npx expo start --lan
```

3. 打开 iPad 上的 **Expo Go** App（需先在 App Store 安装最新版 Expo Go，支持 Expo SDK 58），用系统相机或 Expo Go 扫描终端里出现的二维码，即可载入界面。
4. 若同一网段扫码打不开，可尝试通道模式：

```powershell
npx expo start --tunnel
```

要让 Metro 在关掉终端或 AI 会话后继续跑，用 `pwsh -File scripts/dev-ipad.ps1`（`-Stop` 停止），它会打印 iPad 用的 `exp://` 地址。iPad 版 Expo Go 没有扫码键，用系统相机扫；首次要在 iPad「设置 → 隐私与安全性 → 本地网络」打开 Expo Go。Expo Go 登录了账号时，电脑也要 `npx expo login --browser` 登同一账号（谷歌注册的账号没有密码，只能走浏览器）。

## 连上主持电脑

1. 在电脑上启动 LocalDm 桌面端软件并点击左下角的「平板入口」，界面会显示大二维码以及类似 `192.168.1.20:5188` 的局域网地址。
2. 在 iPad 平板 App 的连接页：
   - **扫码连接**：允许相机权限后，将左侧取景框对准电脑上的二维码即可自动连上。
   - **手动输入**：若相机不可用或扫不到，在右侧地址框输入电脑上显示的地址（没写端口时会自动补 `:5188`），点「连接」。
3. 连上过一次后，本机安全存储会自动记住电脑地址，下次打开自动重连；也可以在左上角座位弹窗或等待页点「换电脑」重新配对。

## 本地验证命令

```powershell
cd apps\tablet-rn
npx tsc --noEmit
npx jest --no-cache
npx expo export --platform ios
```

## Expo Go 与正式打包的差异

- **Expo Go 中可直接体验**：全部界面与玻璃质感（回落系统模糊 + 半透明渐变）、Reanimated 动效、触感反馈、二维码扫码、选角、角色本长按逐页拆封、手册与真相切换、线索墙与 3D 翻面、公开对话与举手队列、按住说话录音上传、环节投票与管理员控场、笔记、离线缓存。
- **需要正式 iOS 构建（Dev Client / 正式版）才可用**：
  - `modules/localdm-pencil-kit`：Apple Pencil 专用 `PKCanvasView` 与系统 `PKToolPicker` 笔盒（Expo Go 下自动降级提示）。
  - `modules/localdm-image-viewer`：基于 T3 `T3NativeImageViewer` 的原生渐进解码看图器（Expo Go 下自动回落为 RN 手势缩放看图器）。
  - `modules/localdm-role-pdf-export`：原生 `UIGraphicsPDFRenderer` 导出全部角色本页面（Expo Go 下回落 `expo-print` + 系统分享）。
  - iOS 26 原生 `GlassView` 需运行于支持新液态玻璃 API 的 iPadOS 26 设备上，较低版本自动回落为 `BlurView` 玻璃层。
