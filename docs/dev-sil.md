# LocalDm 本机 SIL 全栈内环开发指南

本模式用于在单台 Windows 开发机上闭环联调 **.NET 后端 + PC WebView2 / 浏览器端 + 平板 React Native Web / Android 模拟器**，改动后直接 HMR / Fast Refresh / `dotnet watch` 热重载，无需每次执行 `scripts/dev-deploy.ps1` 安装桌面版，也无需频繁切到真机 iPad Expo Go。

## 1. 一键启动

```powershell
pwsh -File scripts/dev-sil.ps1
```

常用参数：
- `-Seats 4`：打印 4 个互不串号的玩家席位链接（默认 2 个，支持 1–6）。
- `-NoWatch`：改用普通 `dotnet run`（不做 C# 文件监听热重启）。
- `-NoOpen`：仅启动并打印地址，不自动弹开浏览器。
- `-LanBind`：后端监听 `0.0.0.0` 而非仅 `127.0.0.1`（供局域网内物理设备调试）。
- `-DataRoot <路径>`：自定义开发数据目录（默认 `<repo>\.dev-data`，已加入 `.gitignore`）。

按 `Ctrl+C` 退出时，脚本会按进程树干净回收 Vite、Expo Metro、反向代理与 `.NET` 后端及桌面壳，不留僵尸进程。

## 2. 全部本机预览入口

默认端口配置下，启动后会打印如下入口：

| 端 | 入口 | 传输与能力说明 |
|---|---|---|
| PC 桌面壳（WebView2 HMR） | 启动时自动弹出 | `#if DEBUG` 下通过 `LOCALDM_PC_DEV_URL` 直连 Vite (`http://127.0.0.1:4173/`)，支持 React HMR 与同源 `/audio/` Range 试听；**Release 包完全剔除此代码，仍锁死 `https://paletale.local`** |
| PC 浏览器（ProductionApp） | `http://127.0.0.1:4173/?pcBridge=ws://127.0.0.1:5189/pc-ws` | 通过仅限 `127.0.0.1` 的 Dual-Transport WebSocket Bridge 联调真实 `.NET` 主持台、剧本库与 `/audio/` Range 语音胶囊 |
| 平板席位 1 / 2（Web） | `http://127.0.0.1:8082/?seat=1`、`?seat=2` | 经 `scripts/sil-dev-proxy.mjs` 同源反向代理（SSE 实时推送 + Range 206 语音 + 卡图/页图认证头注入），并按 `seat` 隔离本地存储与设备凭据 |
| Android 横屏平板模拟器 | `pwsh -File scripts/dev-android-avd.ps1` | 启动横屏平板 AVD 并打通 `adb reverse tcp:5188 / 8081 / 8082`，模拟器内填 `127.0.0.1:5188` 直连本机后端 |

## 3. 正式数据安全隔离

- SIL 模式强制设置 `LOCALDM_DATA_ROOT=<repo>\.dev-data`，绝不读取或污染 `%LOCALAPPDATA%\LocalDm` 下的正式剧本、会话存档与设置。
- 脚本内置正式目录路径拦截：传入 `%LOCALAPPDATA%\LocalDm` 会直接拒绝启动。
- 仅在 `Development` 环境或 `LOCALDM_DEV_CORS=1` 时对本机回环 origin（`http://127.0.0.1:*` / `http://localhost:*`）放行 CORS；Release 安装包零回退。

## 4. SIL（本机仿真）与 HIL（最终真机）验收边界

### 适合在 SIL 闭环内快速验收的改动
1. **PC 端业务逻辑与界面**：剧本库、导入向导、主持台流式字幕、阶段推进/退回、私密提交、语音胶囊播放与 Range 拖动、宽屏布局与无障碍焦点。
2. **平板端界面与跨端状态同步**：扫码/输入地址入座、角色认领与 409 冲突、多席位并发发言/投票/私密提交、SSE 实时推送与断线重连、线索卡双面翻看与 `inspect` 回执、Range 音频胶囊收听进度、角色本/手册阅读与页进度同步。
3. **Android 模拟器专项（`dev-android-avd.ps1`）**：横屏软键盘弹出避让（`softwareKeyboardLayoutMode: resize`）、物理/手势返回键优先级、Skia 草稿画布与拆封动画逻辑。

### 必须留到最终真机 HIL 验收的物理链路
1. **真机硬件麦克风与端侧录音**：PC 桌面端 WebView2 硬件麦克风采音、平板端 iOS/Android 真实按住说话 PCM 采音、回声抑制与声学反馈（浏览器 SIL 模式禁用了平板端原声录音）。
2. **iPad 专属原生能力**：iOS 26+ 液态玻璃（`expo-glass-effect`）、Apple PencilKit 手写压感/防误触/工具盒、原生 `LocalDmImageViewer` 缩放手势、角色本 PDF 导出分享与真实触感反馈（`expo-haptics`）。
3. **WebView2 高 DPI 与多屏窗口边框**：Windows 物理高分屏缩放下的 `WindowChrome` 边框、最大化工区裁剪与真实字体清晰度。
4. **真实局域网 Wi-Fi 与多设备并发**：iOS 本地网络权限弹窗、局域网丢包抖动下 6 台物理平板并发心跳与百炼 CosyVoice 联网音质实测。
