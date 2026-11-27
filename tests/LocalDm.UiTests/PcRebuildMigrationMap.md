# PC 重构测试迁移台账

基线：4f808c0c1cccf4f270856e9e24cc79052305c5a8。本台账不替代运行测试，不将原型测试算作真实宿主等价验收。

| 历史测试范围 | 生产重构对应验证 | 状态 |
|---|---|---|
| UiScaleVisualTests、ModernResponsiveScaleTests、ModernLayoutContractTests | PcRebuildShellRuntimeTests.I17 真实 WebView2 物理 200% 对话区域及横向宽度 | 保留旧测试，I17 待复测 |
| HostAndSetupUiTests、ModernHostStateProjectionTests、ModernPhaseActionContractTests | PcRebuildShellRuntimeTests.SessionActionsUseExistingViewModelAndAuthoritativeRevision | 保留旧测试，其他交互尚须逐条核对 |
| DictationUiTests、TabletSpeechE2ETests | PcRebuildStreamingVoiceTests、VoiceWindow.test.tsx | 保留旧测试，真实设备与并发事件尚须复测 |
| LibraryAndWizardUiTests、ImportWizardTests、ModernWizardValidationTests | PcRebuildShellCommandTests、生产导入 IPC | 保留旧测试，真实 WebView2 逐步骤交互尚缺等价测试 |
| SetupViewTests、SetupModelDiscoveryTests、SetupModelSelectionTests | PcRebuildCliCapabilityTests、PcRebuildShellCommandTests | 保留旧测试，设置全流程和实际模型能力仍须验收 |
| TabletJoinTests、ModernTabletJoinTests、TabletUiE2ETests | 生产平板权限命令 schema 测试，原有宿主服务 | 保留旧测试，真实授权交互尚须复测 |
| 其余历史 WPF 视觉、主题、控件、辅助功能、材料预览、导航及工作流测试 | 原测试继续作为门禁；对应前端原型测试不可代替生产运行时 | 尚未完成逐方法等价映射 |

全量门禁由 scripts/check.ps1 执行：锁定依赖安装、前端 check（含 build）、dist/index.html 存在检查，然后运行 .NET 构建、单元测试、UI 测试与原 Flutter 检查。此台账为阶段性记录，不宣称历史表现层迁移已全部完成。
