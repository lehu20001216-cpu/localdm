# 生产接入阶段记录（未验收）

> 历史快照：内容停在 2026-11-25，不再更新，文中的路径、文件名和状态可能已过时。生产接入已完成，宿主侧见 `src/LocalDm.App/PcUi/`。
 
批准原型：03189ee2e6a1f460c5ab61061a946f125dab3fae，用户指令 req-20261125-162534-011。

当前仅完成只读 IPC/剧本投影、前端只读适配器、CLI 请求档位及全量检查基础。未切换应用启动入口；不得发布或宣称完成。生产接口与实际 WebView2 生命周期、安全配置、业务命令以及真实音频必须接入后再验收。

## 历史测试迁移初稿（待逐项批准）

原有业务测试、Core、平板与存档测试保留原运行路径。旧 WPF 可视树测试只有在每条断言具备同等或更强的真实 WebView2 运行时证据并获批准后才能迁移。不可用旧页面代替生产界面通过门禁。

| 现有测试文件/组 | 拟迁移的真实运行时测试目标 |
|---|---|
| ModernResponsiveScaleTests.cs | PcRebuildResponsiveTests：物理窗口与系统 DPI、WebView2 RasterizationScale/ZoomFactor、140 DIP 对话可视区 |
| ModernComposerDockTests.cs、ConversationVisualTests.cs、ModernConversationLayoutTests.cs | PcRebuildComposerTests：真实 DOM 边框与焦点归属、输入/工具/发送几何、滚动和消息布局 |
| SecondarySetupLayoutTests.cs、ModernSettingsLayoutTests.cs、ModernSetupVisualContractTests.cs | PcRebuildSettingsTests：400/220/36 DIP、节标题和状态卡无重叠、响应式和真实命令 |
| SecondaryImportWizardTests.cs、ModernWizardStepContractTests.cs、ModernWizardValidationTests.cs | PcRebuildLibraryWizardTests：五个业务状态/六个视觉区域、真实校验、回退和确认 |
| ModernActionHierarchyTests.cs、ModernPhaseActionContractTests.cs、ModernHostStateProjectionTests.cs | PcRebuildHostSurfaceTests：每种状态唯一主操作、真实业务门禁、侧栏与当前指引唯一投影 |
| DictationUiTests.cs、ModernInteractionRegressionTests.cs、TabletSpeechE2ETests.cs | PcRebuildInteractionTests：真实输入法、字幕、取消、朗读和桌面/平板事件生命周期 |
| ModernThemeTokenTests.cs、ModernTypographyContractTests.cs、ThemeContrastTests.cs、ModernAccessibilityMotionTests.cs | PcRebuildDesignSystemTests：实际双主题 DOM、Token、对比度、键盘及减少动态效果 |

上表仅为初稿，不是完整测试断言映射，也不是已批准的历史测试迁移。现阶段仅调整阶段范围门禁的历史区间：保留已完成阶段的原始范围约束，增加精确原型审批证据和新的获准路径白名单。所有 WPF 表现层与业务断言保持原状。

## 尚未完成的阻塞项

- WebView2 SDK 版本与 NuGet 锁文件必须经实际 restore；完整安全宿主、真实命令桥与前端页面生产绑定尚未实现。
- Zipformer/Silero、Kokoro/AEC 与真实 PCM 播放和取消尚未实现；不得将模拟状态解释为真实音频。
- 真实模型能力发现、每轮选择传递、授权资源解析、宿主会话修订及所有发布与回滚验证尚未完成。
- 仓库指定提交的 scripts/ 下不存在 Publish.ps1；不得凭假定路径修改未授权脚本。
- 当前无法执行 Windows/.NET/Flutter/WebView2，且 npm registry 不可达。不得宣称 RED/GREEN 或全量门禁通过。


## 012 候选进度（未验收）

- Windows 显式候选入口：构建前端、构建桌面后，向 LocalDm.exe 传入 `--pc-ui-candidate`。复用真实 AppComposition，不启动模拟数据适配器。默认入口尚未切换。
- 已加入原生窗口、隔离资源、生产 IPC、状态事件、真实宿主页面和 WebView2 安全、窗口、DOM 实测用例。历史 WPF 用例不删除、不跳过、不降低断言。
- 已加入 Zipformer/Silero 在线解码及 Kokoro PCM 合成、播放组件，尚未装配到默认麦克风和朗读服务。模型文件及版本校验、AEC、整轮停止朗读与生成解耦尚未验收。
- CLI 支持显式单轮档位及实际安装版本/帮助探测；Codex app-server model/list 和按模型动态档位能力仍未完成。不可把候选列表当作订阅授权。
- 导入分类/流程编辑、材料授权、部分设置和全部历史运行时映射尚未完成。本候选不得视为完整替换版本。
- Microsoft.Web.WebView2 版本已固定，NuGet 锁文件必须在 Windows 实际 restore 后检查；不伪造依赖哈希。先运行 npm ci、npm run check，再还原 .NET 并运行全部门禁。未验收前不得发布到正式安装目录。
