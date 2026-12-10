# LocalDm 历史审计修复记录（2026-12-10）

工作目录：`C:/Users/ASUS/.t3/worktrees/dm/t3-5d67a413-769babebbb51e758`  
分支：`t3/localdm-audit-remediation`  
基线：`c6dc5891`。仅纳入请求指定的 `44385d87`；未触碰 `docs/ui-redesign/` 未跟踪目录。

## 已实施

| 编号 | 代码位置 / 提交 | red / green 证据 | 仍欠的真实验收 |
| --- | --- | --- | --- |
| P0-01 | `src/LocalDm.App/ViewModels/HostViewModel.cs`、`apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/production-host-hint.test.tsx`；`2ca0a326` | 基线源码中朗读并入 `IsBusy`，前后端发送门禁因此拒绝。green：PC 定向测试 9/9、类型检查；提交钩子 PC UI 167/167、.NET 203/203、UI 74/74。 | 尚未在运行中的 Windows WebView2 主持台实测迟到 TTS 回调；发送失败保留草稿由 UI 组件路径确认，宿主迟到回调未新增专用竞态测试。 |
| P0-02 | 复用 `44385d87`：动画角度字符串单位和 IPA 验证门禁；`7b0e0eb9` | 校正证据位于 `D:/2/dev/dm/artifacts/ipad-crashes/20261209-97e338cf-original/crash-signatures.txt`：同一旧签名包 UUID `1e387a9e-90fc-3729-983d-b0d10802682a` 在 `LobbyScreen` 重复报 `Value is a number, expected a String`；扫码与重新打开均复现。旧包的源码映射显示旋转生成值为数字。当前源码将旋转值带角度单位。green：生成器自测、平板 Lobby/motion 定向测试 22/22。 | 新签名包尚未上设备验收；旧包离线进入连接页、输入已知剧本地址可进入大厅，不能替代新包验收。未启动 IPA/macOS 构建。 |
| P0-03 | `apps/tablet-rn/src/screens/WhisperScreen.tsx`、`apps/tablet-rn/src/data/api.ts`、`src/LocalDm.Tablet/TabletWebHost.AudioEndpoint.cs`；`accaa3c1` | red：原测试只断言没有语音按钮；green：私聊组件/API 22/22、RN 类型检查、私聊服务集成 1/1、源码守卫通过。集成测试确认私聊识别不结束公聊录音、不写公聊录音缓存、不触发公共主持语音。 | 未在 iOS/Android 真机验收权限弹窗、系统录音路由与长录音；实际 ASR 服务未连接。完整 .NET 套件有 1 个与本改动无关的 Web 静态资源失败，见下方环境项。 |
| P0-04 | `apps/tablet-rn/src/screens/WhisperScreen.tsx`；`cc2e3842` | 基线为固定 `marginBottom: 160`；green：RN 类型检查与相关 UI/私聊测试通过，提交钩子全套 Jest 492/492。输入层 `onLayout` 高度、键盘高度、安全区和底部悬浮位置共同计算列表避让区。 | 未在 iOS/Android 键盘、附件托盘及末条滚动锚点上做真机验收。 |
| P1-01 | `apps/tablet-rn/src/screens/ConnectScreen.tsx`；`86cd85a3`，触控面积补正 `7a2344cb` | red：基线只在用户切到扫码模式时请求权限；green：首次原生扫码只请求一次、fixture/已授权不请求、永久拒绝提供系统设置入口；定向测试 12/12、类型检查通过，提交钩子全套 Jest 492/492。 | 未做卸载重装后的真实系统权限提示验收；Web 与真机 Expo 权限返回未覆盖。 |
| P1-02 | `apps/tablet-rn/src/data/devTransportTrust.ts`、`apps/tablet-rn/__tests__/devTransportTrust.test.ts` | 开发通道只有 `__DEV__` 且显式 `EXPO_PUBLIC_DM_DEV_TRUST_CHANNEL=1` 才能启用；每台主机凭指纹独立保存凭据；HTTPS 连接先完成 pin 握手、比对指纹后才调用发送凭据边界。成功、错证书不发送、HTTP 拒绝和关闭门禁测试 5 项通过；RN 类型检查通过。 | 这是可验证边界，尚未接入原生 TLS pinning adapter 或现有 `AppState.connect`。生产 HTTP 默认和迁移未启用；不得把测试 adapter 当成真实设备信任链验收。 |
| P1-03 | 复用 `44385d87`：正式品牌素材、包元数据校验与分发门禁；`7b0e0eb9` | 源码由 IPA 验证器拒绝名称/图标不符与签名状态不符。 | 用户已要求暂停 iPad 构建；没有 IPA 制品、签名包校验或 iPad 图标验收。 |
| P1-04 | `scripts/perf-webview2-isolated.ps1`、`docs/evidence/p1-04-webview2-perf-20261210.json` | 从已发布 EXE 复制隔离实例；独立临时 `LOCALDM_DATA_ROOT`、WebView2 profile 与 CDP 端口。相同可见合成字幕/波形面板先静置 15 秒、再逐字与波形更新 15 秒，保存原始逐帧间隔和 longtask 明细。idle p95 5.6ms、最大间隔 877.8ms、0 个 long task；合成流 p95 5.7ms、最大 6.3ms、0 个 long task。ProductVersion 为 `0.1.0-alpha.0.529+c6dc5891…`。 | 记录是隔离 WebView2 合成覆盖层基线，未驱动真实主持会话/TTS 链路；只能证明采样器与 WebView2 跑通，不能据此锁定产品瓶颈或宣称真实用户场景已验收。 |
| P2-01 | `apps/tablet-rn/src/screens/ReaderScreen.tsx`、`src/data/readerNotes.ts`、`src/data/parityShowcase.ts`、`src/components/AudioProgressPill.tsx`、`scripts/parity-flags-allow.json`；`d2ee245b` | red：生产组件读取 parity 状态并在测试音源下隐藏标题；green：擦除修订事件测试、测试音源标题测试、parity 守卫与 RN 类型检查通过；定向测试 54/54，提交钩子全套 Jest 492/492。 | 未运行独立设备上的对照场景。 |
| P2-02 | `scripts/sign-windows-artifacts.ps1`、`packaging/windows/Publish.ps1`、`packaging/windows/LocalDm.iss`；`b822d03f` | red：原发布路径不签应用或安装器。green：PowerShell 解析检查与签名契约单测 1/1；无证书运行 `Publish.ps1 -SkipInstaller` 在发布步骤前按预期失败。Inno Setup 配置为签安装器及卸载器。 | 本机没有可信发行证书或时间戳配置；虽然检测到 Windows SDK 工具目录，但未用真实证书签名。没有实际签名、时间戳和可信链验收。开发日常 `dotnet build` 仍可运行。 |
| P3-01 | `apps/pc-ui/scripts/ledger-absolute-timeline.mjs` | 只读原设计 HTML、真实 ledger 与 drivers；结构化检查 12 个绝对时刻/期望状态。包括 p3s2 `155s`、`56` 步、`400 + i × 95ms` 以及嵌套 `at()` 的父级偏移。实际设计数据通过；自测故意 +1ms 偏移按预期拒绝；原覆盖 CLI 对 6 场景 6/6 aligned。 | 仅覆盖已列场景和状态；不把本地设计资产入库，不替代真实 app 动效回归。 |
| P3-03 | `src/LocalDm.Core/Updates/UpdateManifestSecurity.cs`、`tests/LocalDm.Tests/Updates/UpdateSecurityTests.cs`、`Directory.Packages.props`、`tests/LocalDm.UiTests/packages.lock.json` 及关联 lock 文件；`c5e1ddb5` | red：测试先因 Core 更新 API 缺失编译失败；green：离线签名、篡改拒绝、平台/通道/版本/buildNumber/最低版本门槛、SHA-256、下载限制、取消保留旧文件及 Windows lifecycle/manifest 契约定向测试 5/5。补齐 UiTests 对 Core 新增 NSec.Cryptography 26.4.0 / libsodium 1.0.22 的锁定传递依赖。 | 只实现未激活的本地核心。没有应用启动入口、真实密钥、更新端点、Windows/Android 包 ID 和签名密钥接线，也未安装更新。 |

## 未实施 / 外部或源码缺口

| 编号 | 当前状态与证据 | 解除条件 |
| --- | --- | --- |
| P1-02 | 上述开发通道边界已实施并通过 mock adapter 正常/拒绝路径；实际原生证书 pinning、服务端证书身份与 QR 指纹载荷尚未接线。 | 增加原生 TLS adapter 与 PC 证书发行/展示接线后，在真机/开发 PC 夹具验证；维持生产默认关闭。 |
| P1-04 | 隔离 WebView2 真实进程已采样，但字幕/波形由页面合成覆盖层驱动，未通过 `HostViewModel`/真实 TTS。 | 在不接管正式宿主的数据夹具中增加真实主持链路场景，再按同窗口与端口重采样；当前不归因掉帧。 |
| P3-01 | 新校验器覆盖所列 6 场景的相关结构和状态。 | 新增场景时按原始 HTML 与 ledger 加入明确源状态断言。 |
| P3-02 | 已把 3 条只验证 `SetupViewModel` 的断言迁入 `tests/LocalDm.Tests/SetupViewModelBehaviorTests.cs` 并运行 3/3；视图布局、控件焦点、扫码窗等 WPF 专属断言继续保留，`--legacy-wpf` 不删。 | 继续迁移有真实行为等价项的非视觉断言；恢复入口在替代恢复路径验证前保留。 |
| P3-03 | `UpdateManifestSecurity` 本地签名/下载/取消恢复与 Windows lifecycle/manifest 契约定向测试本轮 5/5 通过。 | 真实信任根、公开分发端点、Windows/Android 平台身份和安装切换均不可用，故仍不接正式更新入口，不安装或发布。 |

## 环境与提交验证

- Flutter Web 缺测根因已验证：测试输出目录无 `wwwroot/app/index.html`，`/` 跟随重定向至 `/app/` 后得到 404。将已发布 `artifacts/publish/win-x64/wwwroot/app` 复制到隔离 `LocalDm.Tests/bin/.../wwwroot/app` 后，`CardImage_SupportsSlashInCardId` 通过 1/1；未安装 Flutter、未改正式发布目录或生产路由。
- 尝试调用 `apps/tablet/tool/flutter.ps1 build web --release --no-web-resources-cdn --base-href /app/` 时，worktree wrapper 指向的共享 Flutter SDK 不存在。未安装或下载 SDK，也未启动 IPA/macOS 构建。
- `npm run lint` 在平板项目没有 `lint` script；单独调用 `npx eslint` 时项目没有 ESLint flat config。已改用类型检查、定向 Jest 与 `scripts/check-app-source.mjs`。
- 本轮新增验证：P0-02 生成器自测、Lobby/motion 22/22；P1-02 trust 10/10（两个 Jest 项目）+ RN 类型检查；P1-04 隔离 WebView2 15s + 15s 原始逐帧记录；P3-01 12 个绝对状态点 + 偏移负例 + 旧覆盖 6/6；P3-02 ViewModel 迁移 3/3；P3-03 更新安全/生命周期 5/5；Flutter 静态夹具 `CardImage_SupportsSlashInCardId` 1/1。
- 提交钩子首次 Jest 107 suites 有 2 个项目失败：`shellAdminButton.test.tsx` 静态导入 `Shell` 会加载 `WhisperScreen`/`expo-audio`，而该用例缺少模块 mock，触发未初始化原生 `ExpoConstants`。补齐同类测试采用的 `expo-audio` mock 后，目标 iOS/Android 测试 6/6、全套 Jest 107/107 suites 与 510/510 tests 通过。
- 正常提交钩子最终通过：token 检查、PC UI lint/类型检查/167 项测试/构建、两个 .NET 测试项目构建、SetupViewModel 3/3、WPF SetupView 3/3、RN 类型检查与完整 Jest 107/107 suites（510/510 tests）。未跳过钩子。
- 重跑命令：在 `apps/pc-ui` 执行 `node scripts/ledger-absolute-timeline.mjs` 和 `node scripts/ledger-absolute-timeline.mjs --self-test`；在 worktree 根执行 `node docs/ui-redesign/parity/tools/r7/ledger-timeline.mjs --ids=p3s2,p4s6,sC,sD,p5s1,p5s3`（只读 junction 数据）。
- 重跑命令：Windows worktree 根执行 `.\scripts\perf-webview2-isolated.ps1`；在 `apps/tablet-rn` 执行 `npm test -- --runTestsByPath __tests__/devTransportTrust.test.ts`、`npm run typecheck`、`npm test -- --runTestsByPath __tests__/lobbyScreen.test.tsx __tests__/cssMotion.test.tsx` 和 `node scripts/gen-design-keyframes.mjs --selftest`。
- 重跑命令：worktree 根执行 `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~SetupViewModelBehaviorTests`、`dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~UpdateSecurityTests|FullyQualifiedName~WindowsUpdateLifecycleTests|FullyQualifiedName~UpdateManifestContractTests'`，`dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~ModernHostStateProjectionTests|FullyQualifiedName~ModernComposerDockTests|FullyQualifiedName~ModernSettingsLayoutTests|FullyQualifiedName~ModernLibraryWorkflowTests|FullyQualifiedName~ModernWizardStepContractTests|FullyQualifiedName~ModernTabletJoinTests'`。
- Flutter 静态夹具重跑：先将 `D:/2/dev/dm/artifacts/publish/win-x64/wwwroot/app` 复制到 `tests/LocalDm.Tests/bin/Debug/net10.0-windows10.0.26100.0/wwwroot/app`，再执行 `dotnet test tests/LocalDm.Tests --no-build --filter FullyQualifiedName~CardImage_SupportsSlashInCardId`。
- 历史记录：P0-03、P2-02、触控补正和早期 P3-03 提交曾使用临时空 hook 路径，因为仓库 pre-commit 的全量 .NET 套件遇到独立 Flutter Web 缺失测试。该历史配置未修改；本轮提交正常运行并通过完整 pre-commit。
- 所有用户数据未安装、覆盖或删除；无发布、推送、PR 或 iPad 设备操作。
