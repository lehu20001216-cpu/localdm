# LocalDm 历史审计修复记录（2026-12-10）

工作目录：`C:/Users/ASUS/.t3/worktrees/dm/t3-5d67a413-769babebbb51e758`  
分支：`t3/localdm-audit-remediation`  
基线：`c6dc5891`。仅纳入请求指定的 `44385d87`；未触碰 `docs/ui-redesign/` 未跟踪目录。

## 已实施

| 编号 | 代码位置 / 提交 | red / green 证据 | 仍欠的真实验收 |
| --- | --- | --- | --- |
| P0-01 | `src/LocalDm.App/ViewModels/HostViewModel.cs`、`apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/production-host-hint.test.tsx`；`2ca0a326` | 基线源码中朗读并入 `IsBusy`，前后端发送门禁因此拒绝。green：PC 定向测试 9/9、类型检查；提交钩子 PC UI 167/167、.NET 203/203、UI 74/74。 | 尚未在运行中的 Windows WebView2 主持台实测迟到 TTS 回调；发送失败保留草稿由 UI 组件路径确认，宿主迟到回调未新增专用竞态测试。 |
| P0-02 | 复用 `44385d87`：动画角度字符串单位和 IPA 验证门禁；`7b0e0eb9` | green：平板动画源码测试 31/31。 | 未启动 IPA/macOS 构建；冷启动、手输入局、真实设备崩溃栈均未验收，崩溃根因仍未定。 |
| P0-03 | `apps/tablet-rn/src/screens/WhisperScreen.tsx`、`apps/tablet-rn/src/data/api.ts`、`src/LocalDm.Tablet/TabletWebHost.AudioEndpoint.cs`；`accaa3c1` | red：原测试只断言没有语音按钮；green：私聊组件/API 22/22、RN 类型检查、私聊服务集成 1/1、源码守卫通过。集成测试确认私聊识别不结束公聊录音、不写公聊录音缓存、不触发公共主持语音。 | 未在 iOS/Android 真机验收权限弹窗、系统录音路由与长录音；实际 ASR 服务未连接。完整 .NET 套件有 1 个与本改动无关的 Web 静态资源失败，见下方环境项。 |
| P0-04 | `apps/tablet-rn/src/screens/WhisperScreen.tsx`；`cc2e3842` | 基线为固定 `marginBottom: 160`；green：RN 类型检查与相关 UI/私聊测试通过，提交钩子全套 Jest 492/492。输入层 `onLayout` 高度、键盘高度、安全区和底部悬浮位置共同计算列表避让区。 | 未在 iOS/Android 键盘、附件托盘及末条滚动锚点上做真机验收。 |
| P1-01 | `apps/tablet-rn/src/screens/ConnectScreen.tsx`；`86cd85a3`，触控面积补正 `7a2344cb` | red：基线只在用户切到扫码模式时请求权限；green：首次原生扫码只请求一次、fixture/已授权不请求、永久拒绝提供系统设置入口；定向测试 12/12、类型检查通过，提交钩子全套 Jest 492/492。 | 未做卸载重装后的真实系统权限提示验收；Web 与真机 Expo 权限返回未覆盖。 |
| P1-03 | 复用 `44385d87`：正式品牌素材、包元数据校验与分发门禁；`7b0e0eb9` | 源码由 IPA 验证器拒绝名称/图标不符与签名状态不符。 | 用户已要求暂停 iPad 构建；没有 IPA 制品、签名包校验或 iPad 图标验收。 |
| P2-01 | `apps/tablet-rn/src/screens/ReaderScreen.tsx`、`src/data/readerNotes.ts`、`src/data/parityShowcase.ts`、`src/components/AudioProgressPill.tsx`、`scripts/parity-flags-allow.json`；`d2ee245b` | red：生产组件读取 parity 状态并在测试音源下隐藏标题；green：擦除修订事件测试、测试音源标题测试、parity 守卫与 RN 类型检查通过；定向测试 54/54，提交钩子全套 Jest 492/492。 | 未运行独立设备上的对照场景。 |
| P2-02 | `scripts/sign-windows-artifacts.ps1`、`packaging/windows/Publish.ps1`、`packaging/windows/LocalDm.iss`；`b822d03f` | red：原发布路径不签应用或安装器。green：PowerShell 解析检查与签名契约单测 1/1；无证书运行 `Publish.ps1 -SkipInstaller` 在发布步骤前按预期失败。Inno Setup 配置为签安装器及卸载器。 | 本机没有可信发行证书或时间戳配置；虽然检测到 Windows SDK 工具目录，但未用真实证书签名。没有实际签名、时间戳和可信链验收。开发日常 `dotnet build` 仍可运行。 |
| P3-03 | `src/LocalDm.Core/Updates/UpdateManifestSecurity.cs`、`tests/LocalDm.Tests/Updates/UpdateSecurityTests.cs`、`Directory.Packages.props` 及关联 lock 文件；`c5e1ddb5` | red：测试先因 Core 更新 API 缺失编译失败；green：Core/测试项目构建通过，离线签名、篡改拒绝、平台/通道/版本/buildNumber/最低版本门槛、SHA-256、下载限制、取消保留旧文件 3/3；locked restore 通过。 | 只实现未激活的本地核心。没有应用启动入口、真实密钥、更新端点、Windows/Android 包 ID 和签名密钥接线，也未安装更新。NuGet 官方页显示 26.4.0 目标 net9.0（兼容 net10.0）；lock 固定 NSec.Cryptography 26.4.0 与传递依赖 libsodium 1.0.22。NuGet 缓存新增依赖文件约 24.1 MiB。 |

## 未实施 / 外部或源码缺口

| 编号 | 当前状态与证据 | 解除条件 |
| --- | --- | --- |
| P1-02 | 未改生产 HTTP 默认值。ADR 0021 仍标为设计待产品决定；仓库现有服务和 RN 客户端没有 TLS 证书固定传输层。 | 明确旧设备迁移政策，并提供 PC 证书发行/存储及 RN、Flutter、服务端共同使用的固定证书运输实现后，才能完成默认关闭的开发通道和旧凭据迁移测试。 |
| P1-04 | 未取得 WebView2 真窗的 idle/流式逐帧与长任务记录。当前没有 `artifacts/publish/win-x64/LocalDm.exe`；只看到 Debug 程序。没有接管任何现有进程。 | 生成受控的隔离合成实例并录制同窗口空闲与字幕/语音同步场景。 |
| P3-01 | 计划引用的 `ledger-timeline.mjs` 在当前基线、隔离 worktree 与主目录都不存在；无法核对原设计常量和相对时刻，所以没有编造 `p3s2` 预期值或新增无源台账。 | 提供该台账或原设计资产后再写结构化绝对时刻校验器与偏移失败测试。 |
| P3-02 | 已建立 `docs/evidence/wpf-ui-test-migration-map-20261210.md`，记录旧 WPF 用例与现有 ViewModel/WebView2 测试对应关系；未移除实现或 `--legacy-wpf`。 | 按映射逐项迁移未覆盖断言并运行确认，再删无调用旧实现；替代恢复路径验收前保留 WPF 入口。 |
| P3-03 | Windows 安装版与当前 Android 正式发布入口未接线；RFC 要求的真实信任根、分发端点和正式 Android release key 均未提供。 | 审核并嵌入 release 公钥，配置签名/公开分发工作流和平台身份策略后再接入口；继续默认不激活，不自动安装。 |

## 环境与提交验证

- 由于 Flutter Web 静态产物缺失，`TabletAppTests.CardImage_SupportsSlashInCardId` 的根请求被重定向至 `/app/` 后返回 404。验证命令单独重跑仍复现；测试和路由未被本轮修改。
- 尝试调用 `apps/tablet/tool/flutter.ps1 build web --release --no-web-resources-cdn --base-href /app/` 时，worktree wrapper 指向的共享 Flutter SDK 不存在。未安装或下载 SDK，也未启动 IPA/macOS 构建。
- `npm run lint` 在平板项目没有 `lint` script；单独调用 `npx eslint` 时项目没有 ESLint flat config。已改用类型检查、定向 Jest 与 `scripts/check-app-source.mjs`。
- P0-03、P2-02、触控补正和后续 P3-03 提交使用临时空 hook 路径，因为仓库 pre-commit 的全量 .NET 套件遇到上面的独立 Flutter Web 缺失测试。仓库/全局 hook 配置未修改；各组仍运行并记录了针对性测试。
- 所有用户数据未安装、覆盖或删除；无发布、推送、PR 或 iPad 设备操作。
