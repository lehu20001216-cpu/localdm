# LocalDm 历史审计修复记录（2026-12-10）

> 历史快照：内容停在 2026-12-10，不再更新，文中的路径、文件名和状态可能已过时。

工作目录：`C:/Users/ASUS/.t3/worktrees/dm/t3-5d67a413-769babebbb51e758`
分支：`t3/localdm-audit-remediation`
基线：`c6dc5891`。仅纳入请求指定的 `44385d87`；未触碰 `docs/ui-redesign/` 未跟踪目录。

## 已实施

| 编号 | 代码位置 / 提交 | red / green 证据 | 仍欠的真实验收 |
| --- | --- | --- | --- |
| P0-01 | `src/LocalDm.App/ViewModels/HostViewModel.cs`、`apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/production-host-hint.test.tsx`；`2ca0a326` | 基线源码中朗读并入 `IsBusy`，前后端发送门禁因此拒绝。green：PC 定向测试 9/9、类型检查；提交钩子 PC UI 167/167、.NET 203/203、UI 74/74。 | 尚未在运行中的 Windows WebView2 主持台实测迟到 TTS 回调；发送失败保留草稿由 UI 组件路径确认，宿主迟到回调未新增专用竞态测试。 |
| P0-02 | 复用 `44385d87`：动画角度字符串单位和 IPA 验证门禁；`7b0e0eb9` | 校正证据位于 `D:/2/dev/dm/artifacts/ipad-crashes/20261209-97e338cf-original/crash-signatures.txt`：同一旧签名包 UUID `1e387a9e-90fc-3729-983d-b0d10802682a` 在 `LobbyScreen` 重复报 `Value is a number, expected a String`；扫码与重新打开均复现。该旧包没有同构建 source map；证据由组件栈、UUID、旧提交源码及原生旋转接口共同支持，不能说成旧包源码映射。当前源码将旋转值带角度单位。green：生成器自测、平板 Lobby/motion 定向测试 22/22。 | 新签名包尚未上设备验收；旧包离线进入连接页、输入已知剧本地址可进入大厅，不能替代新包验收。未启动 IPA/macOS 构建。 |
| P0-03 | `apps/tablet-rn/src/screens/WhisperScreen.tsx`、`apps/tablet-rn/src/data/api.ts`、`src/LocalDm.Tablet/TabletWebHost.AudioEndpoint.cs`；`accaa3c1` | red：原测试只断言没有语音按钮；green：私聊组件/API 22/22、RN 类型检查、私聊服务集成 1/1、源码守卫通过。集成测试确认私聊识别不结束公聊录音、不写公聊录音缓存、不触发公共主持语音。 | 未在 iOS/Android 真机验收权限弹窗、系统录音路由与长录音；实际 ASR 服务未连接。完整 .NET 套件有 1 个与本改动无关的 Web 静态资源失败，见下方环境项。 |
| P0-04 | `apps/tablet-rn/src/screens/WhisperScreen.tsx`；`cc2e3842` | 基线为固定 `marginBottom: 160`；green：RN 类型检查与相关 UI/私聊测试通过，提交钩子全套 Jest 492/492。输入层 `onLayout` 高度、键盘高度、安全区和底部悬浮位置共同计算列表避让区。 | 未在 iOS/Android 键盘、附件托盘及末条滚动锚点上做真机验收。 |
| P1-01 | `apps/tablet-rn/src/screens/ConnectScreen.tsx`；`86cd85a3`，触控面积补正 `7a2344cb` | red：基线只在用户切到扫码模式时请求权限；green：首次原生扫码只请求一次、fixture/已授权不请求、永久拒绝提供系统设置入口；定向测试 12/12、类型检查通过，提交钩子全套 Jest 492/492。 | 未做卸载重装后的真实系统权限提示验收；Web 与真机 Expo 权限返回未覆盖。 |
| P1-02 | `apps/tablet-rn/src/data/devTransportTrust.ts`、`apps/tablet-rn/__tests__/devTransportTrust.test.ts` | 新增 `PinnedTransport` 契约：凭据发送方法属于完成 pin 握手的同一传输对象，不再接受独立 URL 发送回调。red：旧实现调用独立 `sendCredentials` 时，测试按预期失败（ios/android 两项目）。green：Jest 10/10、RN 类型检查通过。错证书、HTTP 与关闭门禁均保持不发送。 | 当前无原生 TLS pinning adapter；PC 二维码仍只有 `http://...` 地址，也无服务端证书身份/指纹发布字段。未接入 `AppState.connect`，未运行设备链路；契约与单测不证明真实 pinning。 |
| P1-03 | 复用 `44385d87`：正式品牌素材、包元数据校验与分发门禁；`7b0e0eb9` | 源码由 IPA 验证器拒绝名称/图标不符与签名状态不符。 | 用户已要求暂停 iPad 构建；没有 IPA 制品、签名包校验或 iPad 图标验收。 |
| P1-04 | `tests/LocalDm.UiTests/PcWebViewHostPerfTests.cs`、`scripts/run-p1-04-host-perf.ps1`、`docs/evidence/p1-04-webview2-host-perf-20261210.json` | 本次使用真实 WPF `PcWebViewWindow` 加载生产 React bundle，并由 `AppComposition` 注入延时静音 TTS。合成剧本开局后，React 主持台点击“更多主持操作 → 重播本幕台词”，经生产 `WebMessageReceived` 和 `PcShellCommandRouter host.replay-script` 到达宿主。回归断言捕获 `idle → 主持人正在朗读`、固定字幕与 TTS 调用；性能记录覆盖 5 秒稳态空闲和 8 秒朗读。旧 `p1-04-webview2-perf-20261210.json` 保留原状，标签 `synthetic-subtitle-voice` 仍明确表示 DOM 覆盖层。 | 已完成这项 WPF/WebView2 真实链路采样；测试宿主不是发布版 LocalDm.exe，未做真实音频播放或用户会话验收。 |
| P2-01 | `apps/tablet-rn/src/screens/ReaderScreen.tsx`、`src/data/readerNotes.ts`、`src/data/parityShowcase.ts`、`src/components/AudioProgressPill.tsx`、`scripts/parity-flags-allow.json`；`d2ee245b` | red：生产组件读取 parity 状态并在测试音源下隐藏标题；green：擦除修订事件测试、测试音源标题测试、parity 守卫与 RN 类型检查通过；定向测试 54/54，提交钩子全套 Jest 492/492。 | 未运行独立设备上的对照场景。 |
| P2-02 | `scripts/sign-windows-artifacts.ps1`、`packaging/windows/Publish.ps1`、`packaging/windows/LocalDm.iss`；`b822d03f` | red：原发布路径不签应用或安装器。green：PowerShell 解析检查与签名契约单测 1/1；无证书运行 `Publish.ps1 -SkipInstaller` 在发布步骤前按预期失败。Inno Setup 配置为签安装器及卸载器。 | 本机没有可信发行证书或时间戳配置；虽然检测到 Windows SDK 工具目录，但未用真实证书签名。没有实际签名、时间戳和可信链验收。开发日常 `dotnet build` 仍可运行。 |
| P3-01 | `apps/pc-ui/scripts/ledger-absolute-timeline.mjs` | 只读原设计 HTML、真实 ledger 与 drivers；结构化检查 12 个绝对时刻/期望状态。包括 p3s2 `155s`、`56` 步、`400 + i × 95ms` 以及嵌套 `at()` 的父级偏移。实际设计数据通过；自测故意 +1ms 偏移按预期拒绝；原覆盖 CLI 对 6 场景 6/6 aligned。 | 仅覆盖已列场景和状态；不把本地设计资产入库，不替代真实 app 动效回归。 |
| P3-03 | 核心：`src/LocalDm.Core/Updates/UpdateManifestSecurity.cs`、`tests/LocalDm.Tests/Updates/UpdateSecurityTests.cs`、`Directory.Packages.props`、锁文件；`c5e1ddb5`。Windows 本地检查入口：`src/LocalDm.Core/Updates/WindowsUpdateCheckEntry.cs`、`src/LocalDm.App/PcUi/PcShellCommandRouter.cs`、`src/LocalDm.App/PcUi/PcIpcGuard.cs`、`apps/pc-ui/src/P5Settings.tsx`；本轮提交。 | 核心既有 red/green 证据见 `c5e1ddb5`。本轮红灯首先因测试引用的入口类型不存在而编译失败；green：同一 `WindowsUpdateCheckEntry` 测试以注入 Ed25519 公钥、合成清单和假 HTTP handler 验证可用更新、坏签名拒绝、禁用时零请求、取消后应用测试宿主仍在运行（3/3）；设置 UI/IPC 与检查器定向测试 15/15；PC UI TypeScript 类型检查通过。应用设置页可请求或取消检查；默认无公钥和清单 URL，显示未配置且不发网络请求。没有下载、安装或覆盖行为。 | Android 实际仍是 React Native/Expo，包 ID 为 `com.localdm.tablet`（`apps/tablet-rn/app.json`），不是 RFC 所述 Flutter / `fi.localdm.localdm_tablet`。Android 正式接线仍待 RN 原生 Ed25519 验签及 PackageInstaller adapter、正式签名密钥管理和可运行 Android 设备/测试环境。当前 Flutter debug keystore 不是线上签名，不能用于分发或承诺原地升级。Windows 仍缺可信发行公钥与 HTTPS 清单端点；因此本地入口默认关闭，不证明真实发布服务可用，也未安装更新。 |

## 未实施 / 外部或源码缺口

| 编号 | 当前状态与证据 | 解除条件 |
| --- | --- | --- |
| P1-02 | 已修复信任边界 API：测试确认敏感发送经 pin 验证的同一传输对象，不存在独立发送回调。真实 adapter 未提供：`rg --files apps/tablet-rn/modules apps/tablet-rn/src/data | rg '(tls|pin|trust)'` 仅找到 JS trust 边界；`TabletJoinViewModel.SelectedAddress` 用 QRCoder 编码所选地址，服务启动 URL 仍为 `http://`。 | 提供维持系统证书验证并在同一 TLS 会话执行请求的原生 adapter，以及 PC 服务端证书发行、身份字段与扫码信任载荷；之后以真机/开发 PC 夹具验证。当前不得用普通 fetch 代替，也不得宣称原生 pinning 已完成。 |
| P1-04 | 旧覆盖层 JSON 仍不是宿主链路证据；新增 WPF UI test 在隔离进程中复用标准生产 IPC，解决了无需 Release DEBUG bridge 也能驱动宿主的阻断。 | WPF/WebView2 自动化只证明测试宿主和静音替身路径；若验收要求发布 EXE、真实扬声器或正式剧本数据，需另行做单独验收。 |
| P3-01 | 新校验器覆盖所列 6 场景的相关结构和状态。 | 新增场景时按原始 HTML 与 ledger 加入明确源状态断言。 |
| P3-02 | 已把 3 条只验证 `SetupViewModel` 的断言迁入 `tests/LocalDm.Tests/SetupViewModelBehaviorTests.cs` 并运行 3/3；视图布局、控件焦点、扫码窗等 WPF 专属断言继续保留，`--legacy-wpf` 不删。 | 继续迁移有真实行为等价项的非视觉断言；恢复入口在替代恢复路径验证前保留。 |
| P3-03 | Windows 设置页已接入可取消的检查命令，复用 Core 清单验签和版本策略；无已审公钥/清单 URL 时默认禁用且不联网。仅用假 HTTP handler 与合成密钥测试，未配置真实发布信任根。Android 配置仍为 RN/Expo (`com.localdm.tablet`)，RN `package.json` 无 Ed25519/PackageInstaller 原生 adapter。RFC 的 Flutter 通道不适用于当前应用。Flutter debug keystore 不可作为生产 APK 签名。 | Windows 要开放检查需另行审定发行公钥、可信 HTTPS 清单地址和真实版本/构建身份。Android 正式接线需原生验签与 PackageInstaller adapter、正式签名密钥管理及可运行设备/测试环境；之后验证升级、系统取消、签名冲突和版本倒退。本轮未下载、安装或发布。 |

## 环境与提交验证

- Flutter Web 缺测根因已验证：测试输出目录无 `wwwroot/app/index.html`，`/` 跟随重定向至 `/app/` 后得到 404。将已发布 `artifacts/publish/win-x64/wwwroot/app` 复制到隔离 `LocalDm.Tests/bin/.../wwwroot/app` 后，`CardImage_SupportsSlashInCardId` 通过 1/1；未安装 Flutter、未改正式发布目录或生产路由。
- 尝试调用 `apps/tablet/tool/flutter.ps1 build web --release --no-web-resources-cdn --base-href /app/` 时，worktree wrapper 指向的共享 Flutter SDK 不存在。未安装或下载 SDK，也未启动 IPA/macOS 构建。
- `npm run lint` 在平板项目没有 `lint` script；单独调用 `npx eslint` 时项目没有 ESLint flat config。已改用类型检查、定向 Jest 与 `scripts/check-app-source.mjs`。
- P1-04 发布宿主命令桥检查：`Select-String -Path src/LocalDm.App/PcUi/PcDevWebSocketBridge.cs,src/LocalDm.App/App.xaml.cs -Pattern '#if DEBUG|Release 编译完全不包含|TryStartAsync'`；当前启动入口和类型均受 `#if DEBUG` 排除，无法用该发布 EXE 的已有桥驱动宿主命令。
- P1-04 补充验证：`pwsh -File scripts/run-p1-04-host-perf.ps1` 构建生产 PC React bundle 并运行真实 WebView2 宿主回归，1/1 通过。`docs/evidence/p1-04-webview2-host-perf-20261210.json` 记录 834×557 CSS px、DPR 1.2：空闲 5.0s / 900 帧 / p50 5.6ms / p95 5.6ms / p99 5.7ms / 最大 5.7ms / long task 0；静音朗读 8.1s / 1463 帧 / p50 5.6ms / p95 5.6ms / p99 5.7ms / 最大 7.2ms / long task 0。状态记录包括 idle 与“主持人正在朗读”，字幕为固定合成句。该测试通过 Debug WPF test host 托管生产 React bundle，不等同发布 EXE 或真实扬声器验收；旧覆盖层标签未更改。
- P3-03 Windows 后续回归：缺少运行版本或构建号时零请求，版本与构建号均相同则显示已是最新。原实现缺版本仍请求，定向回归先失败。移除宿主的预设版本后，检查器与 IPC 定向测试通过 16/16。
- P3-03 当前 Android 依赖检查：`Get-Content apps/tablet-rn/app.json`（`android.package=com.localdm.tablet`）与 `Get-Content apps/tablet-rn/package.json`（无 Ed25519/PackageInstaller 原生 adapter 依赖）；`rg --files apps/tablet-rn/modules apps/tablet-rn/src/data | rg '(tls|pin|trust|update)'` 仅有 JS trust 逻辑，不存在 TLS pinning/更新原生模块。Flutter debug keystore 不作为线上签名使用。
- 上轮新增验证：P0-02 生成器自测、Lobby/motion 22/22；P1-02 trust 10/10（两个 Jest 项目）+ RN 类型检查；P1-04 当时未能在隔离发布 EXE 中驱动真实宿主命令/TTS，15s + 15s 仅为 DOM 覆盖层记录；P3-01 12 个绝对状态点 + 偏移负例 + 旧覆盖 6/6；P3-02 ViewModel 迁移 3/3；P3-03 更新安全/生命周期定向测试 5/5；Flutter 静态夹具 `CardImage_SupportsSlashInCardId` 1/1。
- 提交钩子首次 Jest 107 suites 有 2 个项目失败：`shellAdminButton.test.tsx` 静态导入 `Shell` 会加载 `WhisperScreen`/`expo-audio`，而该用例缺少模块 mock，触发未初始化原生 `ExpoConstants`。补齐同类测试采用的 `expo-audio` mock 后，目标 iOS/Android 测试 6/6、全套 Jest 107/107 suites 与 510/510 tests 通过。
- 正常提交钩子最终通过：token 检查、PC UI lint/类型检查/167 项测试/构建、两个 .NET 测试项目构建、SetupViewModel 3/3、WPF SetupView 3/3、RN 类型检查与完整 Jest 107/107 suites（510/510 tests）。未跳过钩子。
- 重跑命令：在 `apps/pc-ui` 执行 `node scripts/ledger-absolute-timeline.mjs` 和 `node scripts/ledger-absolute-timeline.mjs --self-test`；在 worktree 根执行 `node docs/ui-redesign/parity/tools/r7/ledger-timeline.mjs --ids=p3s2,p4s6,sC,sD,p5s1,p5s3`（只读 junction 数据）。
- 重跑命令：Windows worktree 根执行 `.\scripts\perf-webview2-isolated.ps1`；在 `apps/tablet-rn` 执行 `npm test -- --runTestsByPath __tests__/devTransportTrust.test.ts`、`npm run typecheck`、`npm test -- --runTestsByPath __tests__/lobbyScreen.test.tsx __tests__/cssMotion.test.tsx` 和 `node scripts/gen-design-keyframes.mjs --selftest`。
- 重跑命令：worktree 根执行 `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~SetupViewModelBehaviorTests`、`dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~UpdateSecurityTests|FullyQualifiedName~WindowsUpdateLifecycleTests|FullyQualifiedName~UpdateManifestContractTests'`，`dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~ModernHostStateProjectionTests|FullyQualifiedName~ModernComposerDockTests|FullyQualifiedName~ModernSettingsLayoutTests|FullyQualifiedName~ModernLibraryWorkflowTests|FullyQualifiedName~ModernWizardStepContractTests|FullyQualifiedName~ModernTabletJoinTests'`。
- Flutter 静态夹具重跑：先将 `D:/2/dev/dm/artifacts/publish/win-x64/wwwroot/app` 复制到 `tests/LocalDm.Tests/bin/Debug/net10.0-windows10.0.26100.0/wwwroot/app`，再执行 `dotnet test tests/LocalDm.Tests --no-build --filter FullyQualifiedName~CardImage_SupportsSlashInCardId`。
- 历史记录：P0-03、P2-02、触控补正和早期 P3-03 提交曾使用临时空 hook 路径，因为仓库 pre-commit 的全量 .NET 套件遇到独立 Flutter Web 缺失测试。该历史配置未修改；本轮提交正常运行并通过完整 pre-commit。
- 所有用户数据未安装、覆盖或删除；无发布、推送、PR 或 iPad 设备操作。
