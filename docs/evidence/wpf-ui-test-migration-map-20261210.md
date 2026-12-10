# WPF UI 测试迁移映射（2026-12-10）

目标是保留有用户可见行为价值的旧断言，迁移到当前 ViewModel、WebView2 命令边界或实际 UI 路径后再考虑删除旧 WPF 视图和恢复入口。此表记录现有覆盖，不宣称它们已逐项等价。

| 旧 WPF 用例 | 当前承载路径 | 可对应的现有断言 | 尚未逐项迁移的行为 |
| --- | --- | --- | --- |
| `HostAndSetupUiTests` 的主持台忙碌、输入与状态呈现；`ConversationVisualTests` 的主持台布局和窄窗 | `apps/pc-ui/src/ProductionShell.tsx` + `PcShellSnapshot`；宿主状态由 `HostViewModel` 投影 | `ModernHostStateProjectionTests`、`ModernComposerDockTests`、`ModernConversationLayoutTests`、`production-host-hint.test.tsx`、`production-sentence-progress.test.tsx` | 旧 WPF 每个尺寸/主题的像素快照尚未换成 WebView2 真窗的尺寸与滚动验收。 |
| `SetupViewTests` 的音色、模型和高级设置 | `SetupViewModel` / `Settings` WebView2 壳 | `SetupModelSelectionTests`、`SetupModelDiscoveryTests`、`ModernSettingsLayoutTests`、`production-settings.test.tsx` | 每条旧 WPF 可编辑控件的焦点、键盘与错误提示断言尚未映射。 |
| `LibraryAndWizardUiTests` 与 `ImportWizardTests` 的剧本库、分步导入和流程编辑 | WebView2 `ProductionShell` + 现有导入 ViewModel 命令 | `ModernLibraryWorkflowTests`、`ModernWizardStepContractTests`、`ModernLibraryVisualContractTests`、PC `Wizard.test.tsx`、`production-wizard-p2.test.tsx` | 旧 WPF 拖放、对话框关闭和窗口缩放组合仍需逐断言核对。 |
| `HostAndSetupUiTests` 的平板加入面板；`TabletJoinTests` 的角色认领与连接 | Tablet WebView2 API 与 RN `ConnectScreen` / `LobbyScreen` | `ModernTabletJoinTests`、`TabletSpeechE2ETests`、RN `uiUxA11yAndSafeArea.test.tsx` | 真实安装包扫码、首次权限、重连和多设备并发仍缺设备验收。 |
| `DictationUiTests`、`TtsDisposalTests`、主持台语音生命周期 | `HostViewModel` 和 RN 本地录音/ASR | .NET `SpeechLifecycleTests`、RN `talkAppleSpeechIntegration.test.tsx`、私聊语音 `whisperUi.test.tsx` | 设备音频路由、权限拒绝后的系统状态和迟到原生回调仍需对应平台真实运行。 |

目前只保留映射关系；没有删除旧实现或 `--legacy-wpf`。迁移完成门槛是：每个旧断言有明确的新行为断言、运行时结果可读、重复旧断言可删除且恢复路径已验证。
