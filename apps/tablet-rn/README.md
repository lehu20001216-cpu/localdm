# 绘合 Paletale · iPad 平板端（Expo / React Native）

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

日常只跑与改动相关的测试，整套只在正式发布时由 `scripts/check.ps1 -Full` 跑。

```powershell
cd apps\tablet-rn
npx tsc --noEmit
npx jest --runTestsByPath __tests__/<相关测试>
```

## iPad 正式包验收

云端上传的是未签名候选包。保留候选 IPA、`build-record.json` 和同次构建的 `localdm-tablet-symbols.zip`。提高 `ios.buildNumber` 后再出新的发布版本。用分发所用的签名方式产出并保存最终签名 IPA，再安装这份文件做验收。覆盖故障装包时需要沿用原签名下的应用标识，以保留出问题时的数据。

验收覆盖主屏名称与 Logo、扫码进入没有导入剧本的大厅、手输地址进入已有剧本的大厅、强退再开、主持电脑离线时启动、从故障版本覆盖升级。先做保留数据的升级测试，再用干净设备做首次安装验收。在签名后的文件上计算 SHA-256。每项填写实际结果及可追查的截图、录像或日志路径。

将 [device-acceptance.json](./device-acceptance.json) 模板复制到本地验收目录。不要在仓库提交填写过的表、设备报告或真实数据。填入未签名构建和签名安装文件的哈希、安装标识、含时区的时间及每项检查的结论和本地证据编号。未测保留 pending。机型、系统与构建号随本局报告自动带出，不用手填，不能以设备名称、Expo Go、模拟或调试包替代。

实局前台自动采集，切到后台或离局自动留本机快照，不主动发送。有效采样至少 60 秒后，阅读设置内展开「平板设备与离线管理」，选择「导出数据」保存 localdm-experience.json；「导出榜单」为人工查看的 Markdown。下局真机顺手验证：记录导出用时 export_seconds（应不超过 60 秒），运行前后用 `pwsh -File scripts/ipad-device.ps1 crashes` 比较同一安装的新增记录，new_crashes 必须实测为 0。估算超过 25 ms/s 时写明 hitch_review 与复核证据。此采样来自 UI 回调间隔，以 60 帧预算估算，不是系统诊断。

[十分钟 RITE](../../docs/ipad-playtest-20261213/RITE-10min.md) 包括新增六项：旋转和跨页、第二指撤笔、陌生人独立操作、断线接管、导出、新增崩溃。[审计口径](../../docs/ipad-playtest-20261213/experience-audit.md) 和 [细节清单](../../docs/ipad-playtest-20261213/paper-cuts.md) 供下局复核。

`open_every_modal`：在一局里依次点开线索卡大图、聊天图片、悄悄话图片、发言时附线索的面板，每个都能打开再关上。在横屏、竖屏分别进入，各旋转一次再关闭。再查头像/壁纸相册、扫码相机、原生看图与 PDF 系统分享。仅以安装包真机结果为准；更改方向配置需重新构建，不靠热更新验收。

在仓库根目录执行以下命令。只有全部检查为 `pass` 且通过产物比对的签名包，才会进入 `artifacts/ipa/verified/<SHA-256>/`。

```powershell
python scripts/validate-tablet-ipa.py signed.ipa --build-record build-record.json --acceptance device-acceptance.json --experience localdm-experience.json
```

## Expo Go 与正式打包的差异

- **Expo Go 中可直接体验**：全部界面与玻璃质感（回落系统模糊 + 半透明渐变）、Reanimated 动效、触感反馈、二维码扫码、选角、角色本长按逐页拆封、手册与真相切换、线索墙与 3D 翻面、公开对话、按住说话录音上传、线下投票与管理员控场、笔记、离线缓存。
- **需要正式 iOS 构建（Dev Client / 正式版）才可用**：
  - `modules/localdm-pencil-kit`：Apple Pencil 专用 `PKCanvasView` 与系统 `PKToolPicker` 笔盒（Expo Go 下自动降级提示）。
  - `modules/localdm-image-viewer`：基于 T3 `T3NativeImageViewer` 的原生渐进解码看图器（Expo Go 下自动回落为 RN 手势缩放看图器）。
  - `modules/localdm-role-pdf-export`：原生 `UIGraphicsPDFRenderer` 导出全部角色本页面（Expo Go 下回落 `expo-print` + 系统分享）。
  - iOS 26 原生 `GlassView` 需运行于支持新液态玻璃 API 的 iPadOS 26 设备上，较低版本自动回落为 `BlurView` 玻璃层。
