# 剩余界面启发式评估记录（未验收）

基线：f0ea778c7fe4d91b1985cabc9ecd88901f3d4edd。以下是源码审查记录，不是运行测试报告。S2 为影响主要流程的可用性问题，S3 为一般问题，S4 为轻微问题。候选修复均需在本机验证，未完成项不得标为解决。

| 编号 | Nielsen 原则 | 区域、复现条件与影响 | 根因与候选措施 | 严重度 | 验证证据及状态 |
|---|---|---|---|---|---|
| H-01 | 状态可见性 | 主持台，平板接入摘要较长时挤占标题宽度 | 横向标题内嵌键值行；分离标题、状态、接入摘要并使用共享行模板 | S2 | SecondaryHostDetailRailTests，源码改动已提交，运行待验 |
| H-02 | 现实匹配 | 导入向导，按实际流程查看最后阶段 | 既有五状态，线索确认位于完成阶段；保持真实状态而不制造第六业务状态 | S3 | SecondaryImportWizardTests，运行待验 |
| H-03 | 用户控制 | 主持台生成中查看对话，同时出现两个停止入口 | 全局停止按钮与控制坞共享状态；按当前页面互斥呈现 | S3 | SecondaryHostDetailRailTests，完整状态矩阵运行待验 |
| H-04 | 一致性 | 设置页打开模型区及高级配置，输入框宽度不一致 | 局部手写列和堆叠；统一 SettingRowGrid、FlatSectionHeader | S2 | SecondarySetupLayoutTests，实际 DPI 和全量控件运行待验 |
| H-05 | 错误预防 | 导入完成、编辑线索与重启确认 | 扁平化外框并保留确认、选择及校验命令，不改变状态机 | S2 | SecondaryImportWizardTests、SecondarySheetVisualTests，运行待验 |
| H-06 | 识别优于回忆 | 库中选中长标题项目 | 标题截断无完整提示；增加原绑定的 ToolTip，保留详情与选择 | S3 | SecondaryLibraryUsabilityTests，运行待验 |
| H-07 | 效率 | 平板竖屏打开草稿面板，触控区域较窄 | 原 16 逻辑像素；竖屏改为 32，横屏和细线保留 | S3 | scratchpad_divider_touch_test.dart，运行待验 |
| H-08 | 美观与极简 | 公开流程、材料、导入分类与线索组 | 独立重复装饰面；共享阅读布局、底线与必要功能边界 | S3 | SecondaryHostReadingSurfaceTests、SecondaryImportWizardTests，运行待验 |
| H-09 | 错误恢复 | 模型额度异常；断网后翻到远距离页面 | 旧提供商回退和页码距离推测缓存；待完成双 CLI 迁移及真实持久缓存 | S2 | 未完成；不得宣称已修复 |
| H-10 | 帮助与文档 | 设置高级说明、扫码连接失败 | 保留解释、诊断和帮助折叠入口；扫码关闭按钮单独占布局行 | S3 | SecondarySheetVisualTests，运行待验 |

## 未完成的架构项

- Magpie 退役：LocalDm.slnx 包含 tools/LocalDm.Probe，其中 DmAcceptanceProbe.cs、ImportWizardProbe.cs、PlaytestProbe.cs、ReplayProbe.cs、SpeechProbe.cs 直接使用该客户端或其装配入口。它们不属于当前授权的修改目录。不得通过保留无用途生产 HTTP 客户端、删除探针或关闭构建来绕过。
- 独立 scripts/test-pc-ui-scope.ps1 仍为原 PC 专用白名单，已经新增的 Flutter 改动会被该脚本拒绝；需明确授权升级脚本。历史 UI 测试和本轮增量范围测试分开验证。
- 离线读取：现有目录投影只有会话 ID、标题及进程内内容代数，角色原图存在 ETag，其他阅读资源缺少同等版本信息。尚未完成本地授权快照、按资源隔离的真实持久存储、校验及重连处理；没有引入不安全的替代缓存。
- 全量设计 token 空间网格、所有实际 DPI/缩放状态、全部 30 条不变量及六项门禁未完成验证。无真实渲染或构建结果。

