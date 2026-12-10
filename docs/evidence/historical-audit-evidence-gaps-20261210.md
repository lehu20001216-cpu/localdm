# 历史审计「证据不足」复核（2026-12-10）

范围：P0-05；P1-08～15；P2-04～10；P3-04～05。按审计基线 `7ae6c032` 复核；工作分支为 `t3/localdm-audit-remediation`。只读原审计 HTML 和主目录。没有安装、发布、推送、启动 IPA/macOS 构建，也没有操作正式 LocalDm 进程或真实账号/数据。

状态只描述本次证据可支撑的结论。合成测试、源码检查和真实安装版/设备/硬件验收分开记载。`重跑命令` 均在 worktree 根目录运行，除非行内说明。

| 编号 | 状态 | 根因或证据边界 | 文件 / 提交 | 重跑命令 | 剩余验收条件 |
| --- | --- | --- | --- | --- | --- |
| P0-05 | 证据不足 | 缺六人实际安装版从导入/开本、六席联机、完整主持到复盘的同一局记录。HTTP 席位、包校验及合成旅程不等价于安装版真人局。 | `docs/release-checklist.md`；本次无代码变更 | 无可重跑的本地命令能补真人验收 | 在实际安装版完成六人真局并保留开本、联机、流程、复盘记录；确认安装包版本和数据隔离。 |
| P1-08 | 证据不足 | UI 按本项目归一化的档位顺序显示滑块，并以 `supportedReasoningEfforts` 吸附/拒绝具体档位；“default”是不向模型指定强度。没有该用户现场对应的同一宿主能力探测回包，无法区分宿主/CLI 支持集、能力缓存或 UI 归一化导致的拖动限制。没有改动滑块。 | `apps/pc-ui/src/ProductionShell.tsx`；`src/LocalDm.App/PcUi/PcShellCommandRouter.cs` | `npm test -- src/production-p3-controls.test.tsx`（完整提交钩子含此测试） | 在出现问题的安装环境记录模型 ID、CLI/宿主探测返回的原始能力集合、滑块目标档及 `host.send` 拒收结果；据此定位并复现后再改。 |
| P1-09 | 已修待验证 | 现行 PC 有生产设置页和 IPC 设置路由；设置组件测试覆盖导航、控件和保存行为。WebView2 性能宿主测试没有实际点击设置入口；旧版本“设置弹不出”的复发不能由源码契约测试排除。 | `apps/pc-ui/src/P5Settings.tsx`、`src/LocalDm.App/PcUi/PcShellCommandRouter.cs`；本次 WebView2/UI 测试无代码变更 | `dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~PcWebViewHostPerfTests|FullyQualifiedName~ModernSettingsLayoutTests|FullyQualifiedName~ModernHostStateProjectionTests|FullyQualifiedName~ModernComposerDockTests|FullyQualifiedName~ModernLibraryWorkflowTests|FullyQualifiedName~ModernWizardStepContractTests'`（6/6） | 用现行 Windows 安装版打开设置、切换设置页并返回，确认页面可见且操作可用。 |
| P1-10 | 证据不足 | 命令链为 `HostComposerDock.send → ProductionShell.run → WebView2Adapter.command → host.send IPC → PcShellCommandRouter.Send → HostViewModel.SendWithModelAsync`。`host-rejected` 时当前 UI 显示拒收原因、保留草稿且不做成功回显；新增回归覆盖此客户端路径。此模拟拒收不证明真实忙态到后端拒发时数据库确实无用户消息，也不以已有入库消息证明发送不漏。 | `apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/production-host-hint.test.tsx`；测试提交 `6e17b9f3` | `npm test -- src/production-host-hint.test.tsx`（10/10） | 在隔离会话制造后端忙态拒发，核对 IPC 返回、SQLite/对话记录、用户提示和草稿保留；另测接受后超时/回包丢失，避免把拒绝与发送成功混淆。 |
| P1-11 | 证据不足 | OCR/导入服务及识别预检现行存在，合成导入测试验证了缓存缺失等拒绝路径；这不等于干净目标环境已具备识别引擎并成功导入扫描本。本次导入测试组 34 项中 33 项通过；唯一失败因私有 fixture `fixtures/synthetic/.private/expected.json` 不在该 worktree，按约定未同步、不跳过。 | `src/LocalDm.App/ViewModels/ImportWizardViewModel.cs`、`src/LocalDm.Infrastructure/Import/ScriptImportService.Extract.cs`；本次无代码变更 | `dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~ScriptImportServiceTests|FullyQualifiedName~ImportCoverageTests|FullyQualifiedName~ImportScriptCommandTests|FullyQualifiedName~ScriptImportScanTests|FullyQualifiedName~ImportPackage|FullyQualifiedName~FrozenPackage'` | 在干净目标机核验 OCR 依赖/权限/预检后，从扫描文件夹实际导入并确认缓存、失败页和完成页；恢复私有 fixture 后可重跑本地遗漏用例。 |
| P1-12 | 已解决并验证 | 合成替换回归验证：旧包、流程 sidecar、平板私有清单及旧存档移入备份；新包使用内容身份；旧存档保留在备份，新流程不会静默覆盖旧局。证据是隔离临时目录行为测试，不是旧现场用户文件。 | `tests/LocalDm.Tests/ImportScriptCommandTests.cs`、`src/LocalDm.Core/Domain/ScriptFlow.cs`；无本次代码改动 | `dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~ScriptImportServiceTests|FullyQualifiedName~ImportScriptCommandTests'`（13/13） | 若验收要求现场旧包，另用其副本复核备份/恢复；本次合成行为验证已通过。 |
| P1-13 | 已修待验证 | WebView2 测试用真实 WPF 宿主加载生产 React bundle，并验证一条主持命令链及性能；不能验证旧复盘表格列宽、长文阅读和远距离可读性，也不含真人复盘。 | `tests/LocalDm.UiTests/PcWebViewHostPerfTests.cs`、`scripts/run-p1-04-host-perf.ps1`；此前证据见 `docs/evidence/p1-04-webview2-host-perf-20261210.json` | `dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~PcWebViewHostPerfTests|FullyQualifiedName~ModernSettingsLayoutTests|FullyQualifiedName~ModernHostStateProjectionTests|FullyQualifiedName~ModernComposerDockTests|FullyQualifiedName~ModernLibraryWorkflowTests|FullyQualifiedName~ModernWizardStepContractTests'`（6/6） | 在当前 Windows WebView2 宿主打开真实/合成长复盘，检查语义时间线列位、长文滚动和常用观看距离；确认后再做真人复盘验收。 |
| P1-14 | 证据不足 | 当前代码含系统音色、Edge 和云端声音选择/回退路径；本次没有用同一安装版本让用户试听确认默认音色，也没有真实音频验收。 | `src/LocalDm.App/AppComposition.cs`、`src/LocalDm.Infrastructure/Voice/EdgeTtsEngine.cs`；本次无代码变更 | 无安全的合成命令能替代听音确认 | 在同一安装版记录默认 voice ID、所走引擎及失败回退，并由用户试听确认音色。 |
| P1-15 | 本地行为已解决并验证 | `ProductionShell` 在 80% 显示建议整理警示、90% 显示立即整理警示；上下文整理入口调用宿主 `host.compact` 动作，并按宿主 `enabled` 状态禁用。行为测试覆盖 79/80/89/90、命令发送及禁用态。 | `apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/production-p3-controls.test.tsx`、`apps/pc-ui/src/styles/p3.css`；本轮修复提交待记录 | `npm test -- src/production-p3-controls.test.tsx`（23/23）；`npm run typecheck`（通过） | 本地组件行为已验证；现场安装版可见性与实际用户识别仍需在目标运行环境检查。 |
| P2-04 | 证据不足 | 当前 Expo 配置有深色启动图资源/背景；源码状态不能证明目标 iPad 上冷启动时没有系统白屏、旧应用名或缓存旧资源。 | `apps/tablet-rn/app.json`；本次无代码变更 | `npm --prefix apps/tablet-rn run typecheck`（只验证类型，不代表 iPad 验收） | 按要求暂不构建 IPA；以后用当前正式包在 iPad 冷启动并记录首帧与显示名称。 |
| P2-05 | 证据不足 | 当前 RN 有大厅界面与连接状态分流；本次没有在历史网络/会话条件下复现“连接后没看到大厅”，也没有 iPad 现场证据。 | `apps/tablet-rn/src/screens/LobbyScreen.tsx`、`apps/tablet-rn/src/screens/ConnectScreen.tsx`；本次无代码变更 | `npm --prefix apps/tablet-rn run typecheck`（源码检查，不代表设备验收） | 用 iPad 分别测试电脑未开局、已开局、首次连接和重连，确认连接反馈及大厅入口。 |
| P2-06 | 证据不足 | RN 有地址复用/自动发现逻辑，但历史现场权限、子网、广播端口未记录；本机模拟不能重建该网络状态。 | `apps/tablet-rn/src/screens/ConnectScreen.tsx`、`apps/tablet-rn/src/data/api.ts`；本次无代码变更 | `npm --prefix apps/tablet-rn run typecheck`（源码检查，不代表网络发现） | 在 iPad 与 Windows 主机同网、首次/拒绝局域网权限/重启等状态下验发现进度、错误反馈和地址复用。 |
| P2-07 | 证据不足 | 合成服务测试确认人工选定分组可将组织者、角色本和线索分开放入包；它没有复现 11-20 原文件名/目录名歧义，也未证明从零扫描时自动默认分组正确。 | `tests/LocalDm.Tests/ScriptImportServiceTests.cs`、`src/LocalDm.Infrastructure/Import/ScriptGroup.cs`；本次无代码变更 | `dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~ScriptImportServiceTests|FullyQualifiedName~ImportScriptCommandTests'`（13/13） | 用不含真实剧情的同形合成目录复现原命名歧义，从初始扫描开始检查默认分组、人工修正和最终 package 角色/材料清单。 |
| P2-08 | 已解决并验证 | 确认现行缺陷：流程含 `Search` 环节但没有任何已解析的线索材料时，包此前仍可 `CanStart=true`。新增 `SEARCH_WITHOUT_MATERIALS:<stepId>` 阻断项；保留“发放线索”动作便于诊断，但包降为 NeedsReview。测试先红（CanStart 实为 true），修复后绿。 | `src/LocalDm.Core/Import/RealScriptPackageBuilder.cs`、`tests/LocalDm.Tests/PhaseFlowTests.cs`；修复提交 `49181dad` | `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~PhaseFlowTests`（36/36）；提交钩子相关 .NET 141/141 | 本地合成缺卡行为已验证；现场扫描包仍应核实错误文案易懂且完整/有卡的合法搜证流程不受影响。 |
| P2-09 | 证据不足 | 当前导入向导和提取服务按分组、预检、识别、卡片版式及完成阶段写 `RunLog`；没有录到一份覆盖失败、重试、恢复且可供试玩后定位的完整实跑日志，不能据代码调用数宣称已解决诊断时长。 | `src/LocalDm.App/ViewModels/ImportWizardViewModel.cs`、`src/LocalDm.Infrastructure/Import/ScriptImportService.Extract.cs`、`src/LocalDm.Core/Diagnostics/RunLog.cs` | 运行一次合成导入后检查其隔离数据根目录 `logs/run-*.log`；代码路径：`dotnet test tests/LocalDm.Tests --filter 'FullyQualifiedName~ScriptImportServiceTests|FullyQualifiedName~ImportScriptCommandTests'` | 保存合成导入的分阶段日志样本，覆盖预检失败、识别失败/重试、完成及日志脱敏，再核对试玩人员能据日志定位卡点。 |
| P2-10 | 证据不足 | Quickstart 的 OpenLess 真麦落字与连续 20 次发送/取消压力仍未执行。本轮未连麦克风、未调用真实 ASR，也没有用 PC/RN 合成 UI 测试替代硬件门禁。 | `docs/evidence/final-validation.md`；本次无代码变更 | 未运行：需要真麦和现场 20 次操作 | 在目标硬件上按 Quickstart §4 完成真麦识别和 20 次发送/取消，记录每轮结果、漏字、重复及残留任务。 |
| P3-04 | 证据不足 | 当前看图器组件有单击关闭处理，但 React Native Web/Jest 的 click 不等于 iPad 原生手势识别，也未覆盖原用户反馈的同屏卡片与角色本对照。 | `apps/tablet-rn/src/components/WhisperPhotoViewerModal.tsx`、`apps/tablet-rn/src/screens/ReaderScreen.tsx`；本次无代码变更 | `npm --prefix apps/tablet-rn run typecheck`（不代表 iPad 手势验收） | 用 iPad 在看图放大状态单击图片、空白区与关闭控件，检查一次点击缩回并与角色本手势一致。 |
| P3-05 | 证据不足 | 隔离启动同一 worktree Debug apphost 两份，分别用临时 `LOCALDM_DATA_ROOT` 和 localhost 端口 `25181/25182`、`25191/25192`；15 秒后两个 PID 均存活、均有窗口、各自有启动日志且 tablet 端口监听。进程已关闭、临时根已清理、端口复查均未监听。故障未在隔离端口配置复现；这不能验证相同端口冲突、发布安装版或原用户环境。源码中 `crash.log` 只记录未处理异常/非零退出，正常关窗明确不记。 | `src/LocalDm.App/App.xaml.cs`、`src/LocalDm.App/ViewModels/TabletJoinViewModel.cs`；本次无代码变更 | 在两份 apphost 上分别设 `LOCALDM_DATA_ROOT=<独立临时目录>`、`LOCALDM_TABLET_BIND=127.0.0.1`、`LOCALDM_TABLET_PORT=25181/25182`、Debug `LOCALDM_PC_WS_PORT=25191/25192`，启动后检查 PID、`logs/run-*.log` 和监听端口，最后正常关闭并清理自己创建的临时目录。本次实测使用了此配置。 | 若要查端口冲突假设，在同样隔离的数据根下做受控同端口对照；核对两进程存活、窗口提示、日志和端口占用。之后才可判断历史“第二实例即退”是否能复现。 |

## 本次验证摘要

- `dotnet test tests/LocalDm.Tests --filter FullyQualifiedName~PhaseFlowTests`：修复后 36/36 通过；修复前新增回归 1 项失败，实际 `CanStart=True`。
- P2-08 修复提交钩子：`dotnet build LocalDm.slnx` 0 警告、0 错误；相关 .NET 测试类 141/141 通过。
- `npm test -- src/production-host-hint.test.tsx`：10/10 通过；测试通过真实命令契约模拟宿主 `host-rejected` 异常，验证提示和草稿保留，不声称验证了 SQLite 写入。
- P1-15 阈值/入口回归：`npm test -- src/production-p3-controls.test.tsx` 23/23 通过，覆盖 79/80/89/90、`host.compact` 调用和宿主禁用状态；`npm run typecheck` 通过。现场安装版可见性尚未验证。
- P1-10 测试提交钩子：PC UI 37 文件、169/169 测试通过；token 检查、TypeScript 类型检查、lint、Vite 构建及字体产物检查通过。构建过程有共享依赖的字体绝对路径解析警告，最终字体打包与产物检查通过。
- P1-09/P1-13 WebView2/UI 定向套件：6/6 通过；包含真实 WPF WebView2 宿主性能路径，但不包含 P1-09 设置入口点击或 P1-13 复盘远距可读性验收。
- `dotnet test tests/LocalDm.Tests` 的导入相关筛选：33/34 通过；唯一失败是测试私有文件缺失 `fixtures/synthetic/.private/expected.json`，不是代码断言失败。没有从主目录同步 fixture。
- 导入与旁路材料合成测试：`ScriptImportServiceTests` + `ImportScriptCommandTests` 共 13/13 通过，覆盖人工分组构包及旧包/sidecar/私有清单/旧存档备份。
- P3-05 隔离双实例实测：两份 Debug apphost 使用独立临时数据根和不同 localhost tablet/Debug bridge 端口；15 秒后均存活且各自监听。正常关闭后复查两 PID/端口为空，临时数据根已清理。该结果不证明同端口、发布安装版或用户现场行为。

P3-05 双实例复跑（先完成 `dotnet build LocalDm.slnx`；脚本只在系统临时目录建独立数据根，结束时只删除自己创建且名称符合前缀的目录）：

```powershell
$exe = (Resolve-Path 'src/LocalDm.App/bin/Debug/net10.0-windows10.0.26100.0/LocalDm.exe').Path
$root = Join-Path ([IO.Path]::GetTempPath()) ('localdm-p3-05-' + [guid]::NewGuid().ToString('N'))
$items = @()
try {
  1..2 | ForEach-Object {
    $i = $_
    $data = Join-Path $root "instance-$i"
    $proc = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -PassThru -Environment @{
      LOCALDM_DATA_ROOT = $data
      LOCALDM_TABLET_BIND = '127.0.0.1'
      LOCALDM_TABLET_PORT = [string](25180 + $i)
      LOCALDM_PC_WS_PORT = [string](25190 + $i)
      LOCALDM_EDGE_PROBE_TIMEOUT_MS = '1000'
    }
    $items += [pscustomobject]@{ Instance = $i; Pid = $proc.Id; Data = $data }
  }
  Start-Sleep -Seconds 15
  $items | ForEach-Object {
    $p = Get-Process -Id $_.Pid -ErrorAction SilentlyContinue
    [pscustomobject]@{
      Instance = $_.Instance
      Alive = ($null -ne $p)
      Window = if ($p) { $p.MainWindowTitle } else { '' }
      Log = Test-Path (Join-Path $_.Data 'logs/run-20261210.log')
      Listening = [bool](Get-NetTCPConnection -State Listen -LocalPort (25180 + $_.Instance) -ErrorAction SilentlyContinue)
    }
  }
} finally {
  $items | ForEach-Object {
    $p = Get-Process -Id $_.Pid -ErrorAction SilentlyContinue
    if ($p) { [void]$p.CloseMainWindow(); if (-not $p.WaitForExit(8000)) { Stop-Process -Id $_.Pid -ErrorAction SilentlyContinue } }
  }
  $fullRoot = [IO.Path]::GetFullPath($root)
  if ($fullRoot.StartsWith([IO.Path]::GetFullPath([IO.Path]::GetTempPath()), [StringComparison]::OrdinalIgnoreCase) -and
      (Split-Path $fullRoot -Leaf).StartsWith('localdm-p3-05-', [StringComparison]::Ordinal)) {
    Remove-Item -LiteralPath $fullRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
```

本轮未对只读 HTML 做任何修改；工作区已有未跟踪 `docs/ui-redesign/` 未触碰。
