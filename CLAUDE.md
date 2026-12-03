# LocalDm 本局主持

Windows 单电脑剧本杀 AI 主持软件（.NET 10 + WPF），通过本机已安装的 Claude CLI 或 Codex CLI 调用模型（`src/LocalDm.Infrastructure/NativeCli/`），已不再依赖 Magpie。

**接手前先读根目录 `HANDOFF.md`，再跑 `pwsh -File scripts/worktree-status.ps1`**查未合并分支与待合并改动（它比 `git worktree list` 多两样关键信息：worktree 脏不脏、相对 main 多出多少行——派活执行者常把改动留在 worktree 里没提交）；用户已确认的需求和旧记录在 `docs/handoff-archive.md`，踩过的坑在 `LESSONS.md`。

- 查构建产物直接看 `artifacts/` 与 `%LOCALAPPDATA%\Programs\LocalDm\`，查源码用 `rg --files`（自动跳过忽略目录），不在仓库根做无过滤递归扫描。
- 修改任何 `.json` 文件（含 `packages/`、`assets/`）严禁使用纯文本查找替换（中文常为 `\uXXXX` 转义，替换会静默失效），必须反序列化为对象修改后再写回，并对每个目标字段做回读断言。

- 用户说的剧本名，先对 `stories/` 下的目录名（只列名字）。软件真正在用的数据在 `%LOCALAPPDATA%\LocalDm\packages`，`.appdata/` 是测试数据；只确认是哪一本时 grep `"Title"` 字段即可（值是 `\u` 转义的）。
- 全量构建与测试直接跑 `pwsh -File scripts/check.ps1`（它会自动杀残留进程、构建并分项目跑 .NET 单测/UI 测试、PC 前端、RN 平板与 Flutter 检查，跑完再汇总失败项）。
- 审查别人交回的分支：`pwsh -File scripts/review-branch.ps1 -Ref <分支>`（独立 worktree、必然重新编译、全量检查，`-Flaky <测试类>` 连跑判断间歇性失败）。给不能编译的远端 GPT 写派活提示词时，末尾拼上 `docs/agent-brief-template.md` 的三段。
- 云端全量检查：`pwsh -File scripts/ci-mirror.ps1 -Ref <分支>`（走 xburner 镜像）。打平板 ipa（`scripts/build-ipa-remote.ps1`）要等用户攒够改动、明确批准后才跑一次，不随改动自动打。
- 平板 App 的 Flutter 命令走 `pwsh apps/tablet/tool/flutter.ps1 <参数>`，它会设好 `.tools\` 下的环境变量；本机 `adb` 位于 `.tools\android-sdk\platform-tools\adb.exe`。Expo Metro 平板端日常走 `pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1`；**在 AI 会话沙盒内起 Metro 需用守护模式（`IsDaemon`）或 `run-long.mjs --detach`**，避免命令结束时子进程被连带回收。
- 平板断线、卡顿、线索卡加载慢：先用 `scripts/tablet-load/run.sh`（用法在文件头）压测修改前后，拿数字下结论。
- 发布 PC 版后做无剧透平板页数/状态码核验，直接跑 `pwsh -File scripts/verify-tablet-counts.ps1 -Title <剧本名>`。
- 把本机开始菜单里的 LocalDm 更新到新版：跑 `pwsh -File scripts/dev-deploy.ps1 -BuildWeb -StopRunning`（覆盖安装目录，可 `-Rollback`），不让用户重装；`packaging/windows/Publish.ps1` 只出安装包，不更新本机。
- 同时开两个会话时各用各的 worktree，不在同一个工作区里并行改。

## 必须遵守

- **对用户说的每一句话都用中文**，包括工具调用之间的一两句进度说明、后台任务回调后的播报、问题轮次。技能名、路径、代码、命令保持原样。用户已多次指出长会话里会滑成英文，每条消息发出前检查。

- `stories/`、`.appdata/`、`.local/` 下是剧本原文、含真相的剧本包和验收对话记录：**准备和核对剧本时可以读全部原件**（用户 11-21 授权，按 `docs/prepare/script-preparation-workflow.md` 做），但不打印到给用户的汇报里、不提交。汇报只写页码、通过或不通过、数字。仓库里的文档不写剧本正文、卡面或真相。
- **并行 worktree 收尾节奏**：T3 并行子代理直接在工作区分配的分支提交（不抢固定分支名），过程只跑最小定向测试；交回提交前只跑一次 `pwsh -File scripts/check.ps1 -StagedOnly`（命中 `check-pass` 缓存后 `git commit` 不重跑），全量 `LocalDm.UiTests` 留到合入 `main` 前由 `review-branch.ps1` 跑齐。并发/异步/音频流改动与审查先看 `docs/concurrency-review-checklist.md`。
- 不删除、不跳过测试来让测试通过（唯一例外：`EdgeTtsTests` 里会真的出声的语音用例，本机有中文系统音色时保留跳过标记；静音替身用例不跳过）。
- 提交前检查由 `.githooks/pre-commit` 调 `scripts/check.ps1 -StagedOnly` 自动跑：构建，加上和改动有关的测试（改到的测试文件 + 引用改动类型的测试文件），不过就挡住提交；全套在 `packaging/windows/Publish.ps1` 出包前跑。新克隆先跑 `git config core.hooksPath .githooks`。新 worktree 先跑 `scripts/sync-local-fixtures.ps1`（自动同步私有真值、链接 `node_modules` 并还原 NuGet）。提交前先给用户看改动、等用户批准；一串改动做完只提交一次。提交信息用中文。**钩子一次 5～10 分钟**（碰 `src/LocalDm.App/` 时还会带上 pc-ui 全套），所以 `git commit` 超时给 ≥900s；用 `-q` 时被打断不会报错、改动还留在暂存区，提交后一律 `git log --oneline -1` 确认。刚手动跑过 `-StagedOnly` 的话钩子会沿用记录，不再重跑。
- **已有 UI 改动先批准再动工**：做功能新增或局部 UI 修复时，不得顺手改掉未点名的已有界面（背景/主题令牌、顶栏、右侧场控卡、字幕字号、平板主题与弹窗形态等）。确需调整已有视觉风格或主题色板时，**动代码前必须先获用户批准，并交付前后 UI 对比图供确认**；确认后再同步更新 `apps/pc-ui/e2e/visual-evidence.spec.ts` 中的视觉锚点基线。
- 不为某一本剧本写专属规则或专属提示词措辞：软件要对任何剧本通用。
- 用户可能是这局的玩家：汇报还没玩过的剧本时，不出现任何剧情。
- **组织者手册（完整）、真相、全部线索卡（含专属卡），所有平板、所有玩家、任何时候都能打开**，看不看由玩家自己决定。不加审核门槛、揭秘前锁定或开关。用户原话：「看不看我们玩家自己决定 你的任务是把真相 线索 组织者手册 角色本什么的分清楚了 准备好了」。软件的职责是导入时把这几类分对、准备好，不是替玩家藏。（这只管平板上能不能看到；AI 主持的提示词照旧按剧本分层。）**角色本不在全开范围**：仍按长按逐页翻开（只能翻下一页）；导出 PDF 导出全部页。11-20 曾自作主张取消翻开门槛，11-21 用户纠正。

## 工程设计与交付原则

1. **先定受众与领域**：开工前先明确服务对象与真实需求，再拆解涉及的技术领域（系统工程、算法、数据分析、形式化验证、文案、音视频、界面设计等）。
2. **分域设标准与禁区**：对每个领域明确「高水准交付长什么样」、关键设计决策，以及防走偏的**约束**（约束是限制或禁止，绝不是顺手加功能）。
3. **无损极简**：保留不可再简的核心，只留一条清晰主路径；砍掉重复抽象、多余开关与配置项、重复解释和无用界面装饰。
4. **用对工具并明示**：为每项工作选最合适的数据结构、编译器/求解器、系统服务、统计检验、界面控件或 Agent 技能，并把工具选择同步给用户。
5. **核实原始输入契约**：依赖任何 API、日志流、数据集、传感器或基准前，先查清其设计目的与信号处理边界（采样窗口、超时、分辨率、上限、质量标记），避免越界使用制造假象或盲区。
6. **最小错误面与刻意留白**：在计划中写明「因不服务于需求而刻意不做的事」；不因为手头有数据就暴露多余参数、中间指标、盘点数字或工作区细节，每条关键事实只陈述一次。
7. **迭代收窄计划**：列出实施计划并套用上述约束反复删减，直到只剩非做不可的核心工作。
8. **在约束内打磨工艺**：把精力投在承重细节上（如干净的失败边界与资源清理、严密的不变量与边界覆盖、校准的对照基线、自然的文本与音频节奏、均衡的排版对齐），而非堆砌额外功能。
9. **全程透明同步与派活透传**：在聊天中向用户同步计划、工具选择、约束与刻意省去的部分；派发子 Agent 时连同用户需求一并透传。
10. **中途门禁复检**：在中途检查点停下来复核：方向是否仍服务于用户需求、产出是否达到各领域标准、自己和子 Agent 是否仍守住既定约束。
