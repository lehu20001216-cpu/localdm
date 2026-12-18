# 历史审计「证据不足」复核（2026-12-10）

> 历史快照：内容停在 2026-12-10，不再更新，文中的路径、文件名和状态可能已过时。

范围：P0-05；P1-08～15；P2-04～10；P3-02～05。按审计基线 `7ae6c032` 复核；工作分支为 `t3/localdm-audit-remediation`，起始 commit `8e7a1e29`；P1-08/P1-14 先提交 `97fe7ea4`，后续补正提交 `d0c8f2d1`，快照兼容修正提交 `2c9478cc`。本报告只写入指定隔离 worktree，未修改主目录、共享 `docs/ui-redesign` 或用户 HTML。没有安装、发布、推送、启动 IPA/macOS 构建、启动/停止 MinerU 服务，也没有操作真实剧本数据。

状态只描述本次证据可支撑的结论。合成测试、源码检查和真实安装版/设备/硬件验收分开记载。`重跑命令` 均在 worktree 根目录运行，除非行内说明。

| 编号 | 状态 | 根因或证据边界 | 文件 / 提交 | 重跑命令 | 剩余验收条件 |
| --- | --- | --- | --- | --- | --- |
| P0-05 | 待 12 月 12 日实玩 | 缺六人实际安装版从导入/开本、六席联机、完整主持到复盘的同一局记录。HTTP 席位、包校验及合成旅程不等价于安装版真人局；本轮未启动现场验收。 | `docs/release-checklist.md`；本次无代码变更 | 无可重跑的本地命令能补真人验收 | 按用户安排于 2026-12-12 实玩；保留开本、联机、流程、复盘记录和安装包版本，确认数据隔离。 |
| P1-08 | 已修待验证 | 根因：旧探测取 `codex exec --help` 中首次出现 `model_reasoning_effort` 的 `--remote` 说明行；该行没有枚举，因此支持档位被误清空。改为识别真实配置参数契约，Codex 具体值继续受逐模型白名单限制；`null` 表示未知、空数组表示已知无档位。Medium-capable 模型在未手动指定时默认向 IPC 发送 `medium`，手选值保留；档位标签改为 Default / Low / Medium / High / Extra High。 | `NativeCliGatewayBase.cs`、`ModelCatalog.cs`、`CompositeModelGateway.cs`、`PcShellCommandRouter.cs`、`ProductionShell.tsx`、`pc-shell-contract.ts`；提交 `97fe7ea4` | 实际 Codex 0.175.0 help 形状夹具；`dotnet test tests/LocalDm.Tests --filter "FullyQualifiedName~PcRebuildCliCapabilityTests|FullyQualifiedName~NativeCliModelIdTests|FullyQualifiedName~SetupViewModelBehaviorTests|FullyQualifiedName~DashScopeCosyVoiceTests"`（43/43）；PC UI 能力/IPC 定向测试（27/27）与类型检查 | 仍未在正式安装版复测当前模型的真实宿主能力回包和真人连续发送；登录/权限/真实模型响应不在合成测试范围内。 |
| P1-09 | 已修待验证 | 真实 WPF `PcWebViewWindow` 加载生产 React bundle；通过主导航打开设置，点击“外观”分类，再返回主持页并确认当前页。未操作安装版。 | `tests/LocalDm.UiTests/PcWebViewHostPerfTests.cs`；证据测试 `750c2d5b` | `dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~P1_09_SettingsOpensFromProductionUiAndReturnsToHost'`（1/1） | 当前隔离构建可见性与往返导航通过；正式安装版仍需目标机器验收。 |
| P1-10 | 已修待验证 | 真实 WebView2 UI 发出首条消息并让合成模型保持挂起；第二条 `host.send` IPC 在忙态返回拒绝。SQLite 公开消息只含首条，不含被拒的第二条。忙态下的输入保留/拒收提示由 `production-host-hint` 组件的宿主拒收回归独立验证，不声称其由同一 IPC 测试触发。未覆盖接收成功后超时/回包丢失。 | `tests/LocalDm.UiTests/PcWebViewHostPerfTests.cs`、`apps/pc-ui/src/production-host-hint.test.tsx`；证据测试 `750c2d5b`，既有 UI 测试见 `6e17b9f3` | `dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~P1_10_RealBusyHostRejectsSecondIpcSendWithoutPersistingIt'`（1/1）；`npm test -- src/production-host-hint.test.tsx`（10/10） | 隔离 IPC 与 SQLite 拒发通过；接受后超时/回包丢失仍需单独验证。 |
| P1-11 | 已修待验证 | 路径字段为空原先被设置页当成工具缺失，尽管导入器对未配置路径会解析 `%USERPROFILE%\.local\bin\mineru.exe`。现在诊断按有效路径检查文件存在与否，并注明这不代表导入门禁已通过。`telemetry status --json` 的 `server_not_running` 以前归为普通遥测未知；现给 `TOOL_STATUS_SERVICE_NOT_RUNNING`，仍阻断导入，因为无法据此证明遥测已关闭。MinerU 4.0.1 文档要求显式检查/关闭遥测；服务未运行不等于遥测已禁用。[MinerU 4.0.1 文档](https://pypi.org/project/mineru/4.0.1/) | `MineruPageExtractor.cs`、`MineruPrivacyPreflight.cs`、`PcShellCommandRouter.cs`、`P5Settings.tsx`、`DocumentToolContractTests.cs` | `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~DocumentToolContractTests`（13/13）；PC 设置/契约测试（15/15）与类型检查；合成状态覆盖版本/专属 HOME/disabled、unset 与 `server_not_running` | LocalDm 导入探针已使用独立 MINERU_HOME 通过预检和提取。MinerU 4.0.1、遥测 disabled、单页合成图 1/1 完整，来源定位与文字提取通过，退出码 0。正式环境的专属服务未启动，已安装版真实剧本导入仍待验证。 |
| P1-12 | 已解决并验证 | 合成替换回归验证：旧包、流程 sidecar、平板私有清单及旧存档移入备份；新包使用内容身份；旧存档保留在备份，新流程不会静默覆盖旧局。证据是隔离临时目录行为测试，不是旧现场用户文件。 | `tests/LocalDm.Tests/ImportScriptCommandTests.cs`、`src/LocalDm.Core/Domain/ScriptFlow.cs`；无本次代码改动 | `dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~ScriptImportServiceTests|FullyQualifiedName~ImportScriptCommandTests'`（13/13） | 若验收要求现场旧包，另用其副本复核备份/恢复；本次合成行为验证已通过。 |
| P1-13 | 已修待验证 | WebView2 测试用真实 WPF 宿主加载生产 React bundle，并验证一条主持命令链及性能；不能验证旧复盘表格列宽、长文阅读和远距离可读性，也不含真人复盘。 | `tests/LocalDm.UiTests/PcWebViewHostPerfTests.cs`、`scripts/run-p1-04-host-perf.ps1`；此前证据见 `docs/evidence/p1-04-webview2-host-perf-20261210.json` | `dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~PcWebViewHostPerfTests|FullyQualifiedName~ModernSettingsLayoutTests|FullyQualifiedName~ModernHostStateProjectionTests|FullyQualifiedName~ModernComposerDockTests|FullyQualifiedName~ModernLibraryWorkflowTests|FullyQualifiedName~ModernWizardStepContractTests'`（6/6） | 在当前 Windows WebView2 宿主打开真实/合成长复盘，检查语义时间线列位、长文滚动和常用观看距离；确认后再做真人复盘验收。 |
| P1-14 | 已修待验证 | 未配置主持音色且云端音色可用时，优先选已注册的 `cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69`（“年轻男口语 · 脱口秀风”）；已保存或手动选择的音色优先。无云密钥/云端失败仍走现有本机回退和提示。现有显式用户值不会被默认值覆盖。 | `SetupViewModel.cs`、`DashScopeCosyVoiceOptions.cs`、`DashScopeCosyVoiceTests.cs`、`SetupViewModelBehaviorTests.cs`；提交 `97fe7ea4` | `DashScopeCosyVoiceTests` + `SetupViewModelBehaviorTests`（43/43 合并定向集）；PC UI 选择/能力测试 | 未试听真实云端声音，也未用真实账号验证服务端；正式设置中的另一云端预设没有读取或覆盖。 |
| P1-15 | 已解决并验证 | `ProductionShell` 在 80% 显示建议整理警示、90% 显示立即整理警示；上下文整理入口调用宿主 `host.compact` 动作，并按宿主 `enabled` 状态禁用。行为测试覆盖 79/80/89/90、命令发送及禁用态。 | `apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/production-p3-controls.test.tsx`、`apps/pc-ui/src/styles/p3.css`；修复提交 `6186d7c8` | `npm test -- src/production-p3-controls.test.tsx`（23/23）；`npm run typecheck`（通过） | 本地组件行为已验证；现场安装版可见性与实际用户识别仍需在目标运行环境检查。 |
| P2-04 | 设备未验证 | `app.json` 的 app 名称和 iOS bundle ID 正确，深色背景为 `#1B0A0E`，图标文件存在；Splash 配置没有品牌图。源码不能证明 iPad 冷启动首帧、白屏时间或系统缓存。 | `apps/tablet-rn/app.json`、`apps/tablet/design/logo.png`；本次无设备改动 | 源码检查；未构建 IPA | 按要求不构建 IPA。之后需用正式包在 iPad 冷启动记录首帧与系统显示名。 |
| P2-05 | 源码与合成状态已核验；设备未验证 | `App.tsx` 仅在 `waitingStory && online && api` 时渲染 `LobbyScreen`；否则 `WaitingScreen` 显示连接中/重连状态。大厅在无包时显示明确空态与刷新入口。未能重建历史 iPad 网络/会话条件。 | `apps/tablet-rn/App.tsx`、`LobbyScreen.tsx`、`WaitingScreen.tsx`、`lobbyScreen.test.tsx` | `npm test -- --runTestsByPath __tests__/lobbyScreen.test.tsx __tests__/tabletDiscovery.test.ts`（6/6 suites、24/24 tests） | iPad 端首次连接、已开局、空大厅和重连仍需现场确认。 |
| P2-06 | 已修发现反馈；网络现场未验证 | `AppState` 已有 `searching/notFound` 状态并在变化时通知 UI，但 `ConnectScreen` 没有读取它，用户点自动发现后看不到结果。现在显示搜索中、失败恢复提示，并在搜索时禁用重复点击。 | `apps/tablet-rn/src/screens/ConnectScreen.tsx`、`uiUxA11yAndSafeArea.test.tsx` | 平板 Jest（ios/android 两项目 14/14 tests）与 `npm run typecheck`；`tabletDiscovery.test.ts` 保持地址复用/失败状态回归 | 没有 iPad/Windows 同网、权限拒绝、路由器隔离或重启后的现场网络记录。 |
| P2-07 | 已修待验证 | 从零扫描三份同名叶目录“张三”，分别位于“组织者手册”“角色本”“线索卡牌”父目录；服务用相对路径消歧并默认归入 Organizer、Role、Material，且不报缺少组织者组。未复现现场原始目录内容。 | `tests/LocalDm.Tests/ScriptImportServiceTests.cs`；证据测试 `750c2d5b` | `dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~Scan_disambiguates_identically_named_subfolders_using_their_parent_paths'`（1/1） | 同形合成路径的扫描猜测通过；现场目录的最终包清单未验证。 |
| P2-08 | 已解决并验证 | 确认现行缺陷：流程含 `Search` 环节但没有任何已解析的线索材料时，包此前仍可 `CanStart=true`。新增 `SEARCH_WITHOUT_MATERIALS:<stepId>` 阻断项；保留“发放线索”动作便于诊断，但包降为 NeedsReview。测试先红（CanStart 实为 true），修复后绿。 | `src/LocalDm.Core/Import/RealScriptPackageBuilder.cs`、`tests/LocalDm.Tests/PhaseFlowTests.cs`；修复提交 `49181dad` | `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~PhaseFlowTests`（36/36）；提交钩子相关 .NET 141/141 | 本地合成缺卡行为已验证；现场扫描包仍应核实错误文案易懂且完整/有卡的合法搜证流程不受影响。 |
| P2-09 | 已修待验证 | 原日志只有失败数量，现场不易定位。现在识别结果携带组序号及组内页序号；日志只写 `G#:P#` 或页范围，不写分组名、文件名、路径或识别正文。首轮失败与重试成功都由同一合成 WPF 向导验证。 | `ScriptImportContract.cs`、`ScriptImportService.Extract.cs`、`ImportWizardViewModel.cs`、`ImportWizardTests.cs` | `dotnet test tests/LocalDm.UiTests --filter FullyQualifiedName~Synthetic_import_logs_a_failed_page_then_successful_retry_without_source_text_or_paths`（1/1） | 合成失败/重试脱敏已验证；真实试玩日志定位效率和 OCR 现场故障仍待验。 |
| P2-10 | OpenLess 路径移除；本机模型验证 | `DictationModelStore` 原默认来源和 VAD 查找会探测 `%APPDATA%/OpenLess`，缺模型提示也要求安装 OpenLess。现默认只检查应用资源目录，已有 LocalDm 专属数据目录中的完整模型仍由 `IsReady` 复用；干净安装提示 LocalDm 目标目录。用户模型、VAD 和 OpenLess 数据均未删改。用户指南及第三方说明已更新；无调用者的旧 OpenLess UIA 验收脚本已删除。许可证链接已改为 Qwen 官方仓库。[Qwen3-ASR Apache 2.0 来源](https://github.com/QwenLM/Qwen3-ASR) | `DictationModelStore.cs`、`DictationTests.cs`、`docs/user-guide.md`、`packaging/windows/THIRD-PARTY-NOTICES.txt`、删除 `scripts/verify-openless-input.py`；本轮修复提交 | `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~DictationTests`（10/10）：本地模型复用、缺模型提示不提 OpenLess、默认资源路径；删除脚本在仓库无调用者 | 当前本机 LocalDm 三个模型文件与 VAD 的用户提供只读核对保持有效；未运行真麦或 20 轮发送取消。旧 OpenLess 压力验收已取代，不能当作当前听写验收。 |
| P3-02 | 已复核；仅留迁移候选 | `SetupViewTests` 前 3 个用例只测 ViewModel 状态，与 `LocalDm.Tests/SetupViewModelBehaviorTests` 有对应行为用例，属于可迁移/重复候选；其余设置测试触及 WPF 控件、窗口、布局或绑定。`scripts/check.ps1` 无 `--legacy-wpf` fallback 参数，完整检查直接跑 UI 测试程序集。按本轮范围未迁移。 | `tests/LocalDm.UiTests/SetupViewTests.cs`、`tests/LocalDm.Tests/SetupViewModelBehaviorTests.cs`、`scripts/check.ps1`；本次无代码变更 | `rg` 只读检查测试方法及脚本入口 | 迁移候选留待单独测试整理；未发现需要保留/清理的 legacy runner fallback。 |
| P3-03 | 证据不足 | 当前 Android 实际是 Expo/RN，`applicationId` 为 `com.localdm.tablet`，不是旧 RFC 的 Flutter 包。`package.json` 没有 Ed25519 验签或 Android `PackageInstaller` 适配依赖；源码没有对应原生更新模块。 | `apps/tablet-rn/app.json`、`apps/tablet-rn/package.json`；本次无代码变更 | JSON/依赖及源码搜索（无匹配 Ed25519、PackageInstaller、expo-updates） | 未构建/签名/安装 Android 发布包；P3-03 更新接线仍需原生验签、正式签名身份、发布清单与真机升级验证。 |
| P3-04 | 单击逻辑已对齐；设备未验证 | 活跃的聊天看卡路径是 `ChatMessageBlocks → FullscreenCardViewer`；Role Reader 在 iOS 可走 `LocalDmImageViewer`，Android 使用 RN fallback。源码对比发现 iOS 原生 viewer 在已缩放时单击为空操作，而 RN fallback 单击会缩回 1×；已改为同样先缩回，再次单击关闭。旧 `WhisperPhotoViewerModal` 没有运行时调用者，当前不作为活路径。 | `apps/tablet-rn/modules/localdm-image-viewer/ios/LocalDmImageViewerModule.swift`、`__tests__/nativeImageViewerContract.test.ts` | `npm test -- --runTestsByPath __tests__/nativeImageViewerContract.test.ts`（ios/android 项目 2/2）与 RN typecheck；未构建 IPA/macOS | iPad 原生 viewer 的实际 tap/pinch/close 与角色本手势对照未验；未声称真机通过。 |
| P3-05 | 已修待验证 | 两个 Debug apphost 共用回环偏好端口 25281、使用独立临时数据根及独立 Debug WS 端口 25282/25283。两进程持续存活；首实例监听 25281，第二实例回退到 1838。通过每个实例的 Debug WS 读取真实 PC 生产壳快照：第二实例 `tablet.error` 显示端口冲突、回退地址变化及需重扫二维码；首实例无错误。RunLog 只含启动行，没有记录端口冲突原因。进程已关闭、临时根已清理、端口复查未监听。 | `src/LocalDm.App/ViewModels/TabletJoinViewModel.cs`、`src/LocalDm.App/PcUi/PcDevWebSocketBridge.cs`；本轮无产品代码变更 | 隔离 PowerShell 启动两份 apphost，同设 `LOCALDM_TABLET_BIND=127.0.0.1`、`LOCALDM_TABLET_PORT=25281`、独立 `LOCALDM_DATA_ROOT` 与 Debug `LOCALDM_PC_WS_PORT=25282/25283`；读取 `ws://127.0.0.1:<debug-port>/pc-ws` 首个 `bridge-hello` 的 `snapshot.tablet.error`。本次确认 1/2 实例均存活、第二实例回退且提示可见。 | 当前 Debug apphost 的同端口回退及真实生产快照提示通过；该复核不代表已安装发布版或用户原现场。正常 RunLog 未记录冲突原因。 |

## 本次验证摘要

- `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~PhaseFlowTests`：修复后 36/36 通过；修复前新增回归 1 项失败，实际 `CanStart=True`。
- P2-08 修复提交钩子：`dotnet build LocalDm.slnx` 0 警告、0 错误；相关 .NET 测试类 141/141 通过。
- `npm test -- src/production-host-hint.test.tsx`：10/10 通过；测试通过真实命令契约模拟宿主 `host-rejected` 异常，验证提示和草稿保留，不声称验证了 SQLite 写入。
- P1-15 阈值/入口回归：`npm test -- src/production-p3-controls.test.tsx` 23/23 通过，覆盖 79/80/89/90、`host.compact` 调用和宿主禁用状态；`npm run typecheck` 通过。现场安装版可见性尚未验证。
- P1-09 真实设置往返：`dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~P1_09_SettingsOpensFromProductionUiAndReturnsToHost'` 1/1 通过。
- P1-10 真实忙态 IPC：`dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~P1_10_RealBusyHostRejectsSecondIpcSendWithoutPersistingIt'` 1/1 通过；SQLite 仅含已接受首条消息，无拒发消息。
- P2-07 同名目录扫描：`dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~Scan_disambiguates_identically_named_subfolders_using_their_parent_paths'` 1/1 通过。
- P1-08 CLI 能力、档位默认与 IPC：Codex 0.175.0 help 形状夹具证明配置契约探测可识别 `model_reasoning_effort`；模型档位仍按逐模型白名单过滤；未手动调整的 Medium-capable 模型实际发送 `effort: medium`。PC UI 相关测试 27/27，.NET 能力/模型/设置/语音集合 43/43。
- P1-11 MinerU：诊断按有效路径检查工具，服务未运行仍会阻断导入。后续用一次性专属 HOME 启动本机 MinerU 4.0.1，确认遥测为 `disabled`。运行 `dotnet run --project tools/LocalDm.Probe --no-build -- --import --story <合成图目录> --single --home <一次性 HOME> --out <临时报告目录> --pages 1 --tier Flash`，LocalDm 预检放行，1/1 页完整，提取 1 个 span、62 字符，退出码 0。临时服务已停止并复查。未改变正式配置、用户数据或现有服务。档位、语音、听写及 OCR 相关 .NET 定向测试复跑 48/48。
- P1-14 默认音色：有云端音色可用时选择已注册的年轻男口语音色，保留保存/手动选择和云端失败后的本机回退；PC UI 相关测试 27/27、.NET 合并定向集 43/43。未作真实试听。
- P2-06 自动发现反馈：ConnectScreen 现在显示 searching/notFound 并防止发现中重复触发；平板 Jest 定向组 6 suites / 24 tests 与 TypeScript 类型检查通过。未做 iPad/PC 同网实测。
- P2-09 识别失败/重试日志：`dotnet test tests/LocalDm.UiTests --filter FullyQualifiedName~Synthetic_import_logs_a_failed_page_then_successful_retry_without_source_text_or_paths` 1/1 通过；日志出现组/页序号定位且不包含正文、原文件名或临时路径。
- P2-10 本机语音模型：`dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~DictationTests` 10/10 通过；验证 LocalDm 目标目录内模型复用、缺模型提示与专用资源路径，不触碰现存模型文件。
- P2-04/05：只读确认 splash 背景为深色、app 名称/图标设置正确，但无 splash image；启动首帧仍需 iPad 验收。`App.tsx` 按在线/阶段分流，大厅空包状态和刷新入口合成测试通过；设备分流仍待 iPad。
- P3-02/03：Setup UI 有 3 个 ViewModel-only 的重复迁移候选，其余为 WPF 测试；检查脚本无 legacy-WPF fallback 调用。Android 实际依赖仍为 Expo/RN `com.localdm.tablet`，没有 Ed25519/PackageInstaller 更新适配器；没有构建或签名发布包。
- P3-04 iOS 原生看图缩放单击：iOS 源码单击缩回测试在 Jest ios/android 两项目 2/2 通过，RN 类型检查通过；未运行 Swift/Xcode、IPA 或 iPad 真机。
- P3-05 隔离双 apphost 同端口：两进程用 25281 回环偏好端口、独立 Debug WS 25282/25283；第二进程回退到 1838，两个 `bridge-hello` 生产快照均可读，第二份含可见端口冲突提示；进程、临时根与端口均已清理。启动日志没有记录冲突原因。
- P1-10 测试提交钩子：PC UI 37 文件、169/169 测试通过；token 检查、TypeScript 类型检查、lint、Vite 构建及字体产物检查通过。构建过程有共享依赖的字体绝对路径解析警告，最终字体打包与产物检查通过。
- P1-09/P1-13 WebView2/UI 定向套件：6/6 通过；包含真实 WPF WebView2 宿主性能路径，但不包含 P1-09 设置入口点击或 P1-13 复盘远距可读性验收。
- `dotnet test tests/LocalDm.Tests` 的导入相关筛选：33/34 通过；唯一失败是测试私有文件缺失 `fixtures/synthetic/.private/expected.json`，不是代码断言失败。没有从主目录同步 fixture。
- 导入与旁路材料合成测试：`ScriptImportServiceTests` + `ImportScriptCommandTests` 共 13/13 通过，覆盖人工分组构包及旧包/sidecar/私有清单/旧存档备份。
- P3-05 隔离同端口实测：两份 Debug apphost 共用回环 tablet 偏好端口 25281，Debug WS 分别用 25282/25283。两 PID 均存活；首实例监听 25281，第二实例回退到 1838。读取生产快照确认第二实例显示端口冲突与重新扫码提示。关闭后复查 PID/端口为空，临时数据根已清理；RunLog 没有冲突原因行。

P3-05 同端口双 apphost 复跑（先完成 `dotnet build LocalDm.slnx`；端口只绑定 `127.0.0.1`，脚本只在系统临时目录建独立数据根，结束时只停止自己创建的进程并删除自己创建且名称符合前缀的目录）：

```powershell
$exe = (Resolve-Path 'src/LocalDm.App/bin/Debug/net10.0-windows10.0.26100.0/LocalDm.exe').Path
$root = Join-Path ([IO.Path]::GetTempPath()) ('localdm-p3-05-sameui-' + [guid]::NewGuid().ToString('N'))
$items = @()
$preferred = 25281
function Read-BridgeHello([int]$port) {
  $ws = [System.Net.WebSockets.ClientWebSocket]::new()
  $buffer = [byte[]]::new(32768)
  $memory = [System.IO.MemoryStream]::new()
  try {
    $ws.ConnectAsync([Uri]"ws://127.0.0.1:$port/pc-ws", [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    do {
      $result = $ws.ReceiveAsync([ArraySegment[byte]]::new($buffer), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
      $memory.Write($buffer, 0, $result.Count)
    } while (-not $result.EndOfMessage)
    return [Text.Encoding]::UTF8.GetString($memory.ToArray()) | ConvertFrom-Json
  } finally { $memory.Dispose(); $ws.Dispose() }
}
try {
  foreach ($port in @($preferred, 25282, 25283)) {
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw "隔离测试端口 $port 已被占用" }
  }
  1..2 | ForEach-Object {
    $i = $_
    $data = Join-Path $root "instance-$i"
    $proc = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -PassThru -Environment @{
      LOCALDM_DATA_ROOT = $data
      LOCALDM_TABLET_BIND = '127.0.0.1'
      LOCALDM_TABLET_PORT = [string]$preferred
      LOCALDM_PC_WS_PORT = [string](25281 + $i)
      LOCALDM_EDGE_PROBE_TIMEOUT_MS = '1000'
    }
    $items += [pscustomobject]@{ Instance = $i; Pid = $proc.Id; Data = $data }
    if ($i -eq 1) {
      $deadline = (Get-Date).AddSeconds(30)
      do {
        Start-Sleep -Milliseconds 250
        $listener = Get-NetTCPConnection -State Listen -LocalPort $preferred -ErrorAction SilentlyContinue | Where-Object LocalAddress -eq '127.0.0.1'
        $running = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
      } while (-not $listener -and $running -and (Get-Date) -lt $deadline)
      if (-not $listener) { throw '第一实例未能在隔离回环偏好端口启动' }
    }
  }
  $deadline = (Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 250
    $second = Get-Process -Id $items[1].Pid -ErrorAction SilentlyContinue
    $secondBridge = if ($second) { Get-NetTCPConnection -State Listen -OwningProcess $second.Id -ErrorAction SilentlyContinue | Where-Object LocalPort -eq 25283 }
  } while ($second -and -not $secondBridge -and (Get-Date) -lt $deadline)
  if (-not $secondBridge) { throw '第二实例或其 Debug WS 未能启动' }
  $hello1 = Read-BridgeHello 25282
  $hello2 = Read-BridgeHello 25283
  $instances = $items | ForEach-Object {
    $p = Get-Process -Id $_.Pid -ErrorAction SilentlyContinue
    $listeners = if ($p) { Get-NetTCPConnection -State Listen -OwningProcess $p.Id -ErrorAction SilentlyContinue | Where-Object LocalAddress -eq '127.0.0.1' }
    [pscustomobject]@{
      Instance = $_.Instance
      Pid = $_.Pid
      Alive = ($null -ne $p)
      LoopbackPorts = @($listeners.LocalPort)
    }
  }
  [pscustomobject]@{ Instances = $instances; FirstTabletError = $hello1.snapshot.tablet.error; SecondTabletError = $hello2.snapshot.tablet.error } | ConvertTo-Json -Depth 5
} finally {
  $items | ForEach-Object {
    $p = Get-Process -Id $_.Pid -ErrorAction SilentlyContinue
    if ($p) { [void]$p.CloseMainWindow(); Start-Sleep -Milliseconds 400; if (Get-Process -Id $_.Pid -ErrorAction SilentlyContinue) { Stop-Process -Id $_.Pid -ErrorAction SilentlyContinue } }
  }
  $fullRoot = [IO.Path]::GetFullPath($root)
  if ($fullRoot.StartsWith([IO.Path]::GetFullPath([IO.Path]::GetTempPath()), [StringComparison]::OrdinalIgnoreCase) -and
      (Split-Path $fullRoot -Leaf).StartsWith('localdm-p3-05-sameui-', [StringComparison]::Ordinal)) {
    Remove-Item -LiteralPath $fullRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
```

本轮未对只读 HTML 做任何修改；工作区已有未跟踪 `docs/ui-redesign/` 未触碰。
