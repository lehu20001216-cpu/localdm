# WPF UI 测试迁移映射（2026-12-10）

> 历史快照：内容停在 2026-12-10，不再更新，文中的路径、文件名和状态可能已过时。

目标是保留有用户可见行为价值的旧断言，迁移到当前 ViewModel、WebView2 命令边界或实际 UI 路径后再考虑删除旧 WPF 视图和恢复入口。已迁移项记录对应的新测试；静态结构检查不作为运行时行为等价证明。

| 旧 WPF 用例 | 当前承载路径 | 可对应的现有断言 | 尚未逐项迁移的行为 |
| --- | --- | --- | --- |
| `HostAndSetupUiTests` 的主持台忙碌、输入与状态呈现；`ConversationVisualTests` 的主持台布局和窄窗 | `apps/pc-ui/src/ProductionShell.tsx` + `PcShellSnapshot`；宿主状态由 `HostViewModel` 投影 | `ModernHostStateProjectionTests`、`ModernComposerDockTests`、`ModernConversationLayoutTests`、`production-host-hint.test.tsx`、`production-sentence-progress.test.tsx` | 旧 WPF 每个尺寸/主题的像素快照尚未换成 WebView2 真窗的尺寸与滚动验收。 |
| `SetupViewTests` 的音色、模型和高级设置 | `SetupViewModel` / `Settings` WebView2 壳 | `SetupModelSelectionTests`、`SetupModelDiscoveryTests`、`ModernSettingsLayoutTests`、`production-settings.test.tsx` | 每条旧 WPF 可编辑控件的焦点、键盘与错误提示断言尚未映射。 |
| `LibraryAndWizardUiTests` 与 `ImportWizardTests` 的剧本库、分步导入和流程编辑 | WebView2 `ProductionShell` + 现有导入 ViewModel 命令 | `ModernLibraryWorkflowTests`、`ModernWizardStepContractTests`、`ModernLibraryVisualContractTests`、PC `Wizard.test.tsx`、`production-wizard-p2.test.tsx` | 旧 WPF 拖放、对话框关闭和窗口缩放组合仍需逐断言核对。 |
| `HostAndSetupUiTests` 的平板加入面板；`TabletJoinTests` 的角色认领与连接 | Tablet WebView2 API 与 RN `ConnectScreen` / `LobbyScreen` | `ModernTabletJoinTests`、`TabletSpeechE2ETests`、RN `uiUxA11yAndSafeArea.test.tsx` | 真实安装包扫码、首次权限、重连和多设备并发仍缺设备验收。 |
| `DictationUiTests`、`TtsDisposalTests`、主持台语音生命周期 | `HostViewModel` 和 RN 本地录音/ASR | .NET `SpeechLifecycleTests`、RN `talkAppleSpeechIntegration.test.tsx`、私聊语音 `whisperUi.test.tsx` | 设备音频路由、权限拒绝后的系统状态和迟到原生回调仍需对应平台真实运行。 |

尚未迁移的行为继续按映射追踪；本轮没有删除旧实现或 `--legacy-wpf`。移除旧实现前仍要求每个保留断言有明确的新行为断言、运行时结果可读，且替代恢复路径已验证。

## 本轮已迁移

以下 3 条只操作 `SetupViewModel`、不访问 WPF 控件树的测试已从 `SetupViewTests` 移到 `tests/LocalDm.Tests/SetupViewModelBehaviorTests.cs`。新测试不启动 WPF dispatcher/window，定向运行 3/3：

| 原测试 | 新测试 | 保留的行为断言 |
| --- | --- | --- |
| `Load_replaces_unavailable_saved_voice_with_first_available_voice` | 同名 | 已失效的保存音色回退到首个可用音色。 |
| `Setup_defaults_to_edge_and_only_persists_an_explicit_local_voice_choice` | 同名 | Edge 默认选择不落盘；用户明确选择本地音色后跨重载保留。 |
| `Busy_transition_raises_save_and_check_voices_can_execute_changed` | 同名 | Busy 往返通知保存/检查音色命令，完成后命令可用。 |

其余仍需要旧窗口测量、焦点/键盘交互或真实 WPF 视图的测试留在 `LocalDm.UiTests`。没有删 `--legacy-wpf`；它仍是当前唯一已实现的 WPF 恢复入口。
