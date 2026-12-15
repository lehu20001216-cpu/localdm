# 施工方案：让流程贴合线下玩法 · 2026-12-13

给执行者看。背景和证据在 `D:\2\dev\dm\docs\research\product-discovery-20261213.md`；两份冲突时以本文为准。

## 用户拍板的事

1. 线下用手指着谁就算投票，**软件不收票、不计票，也不要求在软件里收尾**。原提案的「不等了」「投票答题合一张卡」「接揭晓板」因此作废，改为投票完全不挡路。
2. 推进卡要说实话。
3. 管理员保留，但开局前就要定好，而且人人看得见是谁。昨天全桌不知道谁是管理员，最后在电脑设置里才找到分配入口。
4. 材料不用发放，大家本来就都能看到全部线索。
5. 删 Storylets，删举手与发言队列。
6. 闪退已由用户确认修好，不用再查。

## 总规则

- 先读 `CLAUDE.md`、`docs/INVARIANTS.md`、`CODING_STANDARDS.md`。
- 不做新功能，不加依赖，能删就删。只改本文列出的行为。
- 界面文字用中文，不用对号和箭头字符。报告、日志、测试名里不写剧情和角色名。
- 已装剧本和旧存档必须照常打开：不改剧本包的哈希算法，不删数据库列，不重新导入剧本。JSON 里的旧字段忽略即可；`PublicAction`、`GameCommandType` 等枚举的已有数值不改、不复用。
- 只跑与改动直接相关的测试，不跑全量、不做整局走查。旧测试断言的是被作废的规则时，改测试或删测试，并在汇报里列出。
- 行号是 12-13 `main`（`715ad687`）的，动手前用符号名再定位一次。

## 第 1 批：投票不挡路

**目标**：进入投票环节后，管理员按住就能进下一环节，再公开真相，全程不用录票。

| 位置 | 改什么 |
|---|---|
| `GameEngine.cs` `Advance`（约 107 行）、`Reveal`（约 366 行） | 去掉「必须有票数汇总」两道检查。`HasSummaryFor` 若还有旧存档展示在用就留下，否则删 |
| `TabletUiProjector.cs`（约 44、74 行） | 推进控件不再看 `VoteSummary`；不再下发 `SubmitVote` 控件 |
| `SessionViewModel.cs`（约 364 行、`ActionHint`） | 同上，去掉投票条件和「总票数应等于人数」的说明 |
| 平板 `PhaseSheet.tsx`、`Shell.tsx`、`appState.ts`、`models.ts` | 删投票页、「去投票」、「还差 N 人投票」、胶囊里的「已投 N/M」、投票请求 |
| 电脑 `ProductionShell.tsx`、`styles.css` 等 | 删票数文本框、计票与揭晓板（`VoteControlPanel`、`VoteRevealBoard`）和对应样式 |
| `TabletVoteCoordinator.cs`、`/tablet/vote`、`TabletWebHost.cs` 的补汇总逻辑 | 删 |
| `CorrectionProposal.cs`、`HostReplyProtocol.cs`、`HostViewModel.cs` | 删「重新录入票数」提议；旧回复里残留的这个标记仍要隐藏，不能显示给玩家 |
| `HostNarration.cs` 第 8、10 条 | 投票环节说法改成：请大家想好后同时用手指出来，指完由管理员进入下一环节。不提平板投票和票数 |
| `SessionStore.cs`、`SqliteSchemaSql.cs` | 表和列保留，旧局能读；不再写新票 |

**答题面板（私密提交）**：它也用于别的环节的密码和暗号，**功能保留**。改成默认收成一条，写「有 N 道题，可以不答」，点开才展开，能收回，不挡对话和推进。去掉投票环节里「等主持人揭晓」这类让人以为还要等的话。密码类提交的文字写「输入密码」，不要写「可以不答」。

**验收**
- 三种剧本：有投票和答题、有投票无答题、没有投票环节。从投票环节到公开真相，没有一票也能走完。
- 一局停在投票环节的旧存档，升级后直接能推进。
- 一局已有旧票数的存档能正常打开。

## 第 2 批：开局前定好管理员

**规则**：仍然只由电脑授予，**不做「第一台自动成为管理员」**。以前有过自动授予，12-03 的安全审查（`494b7bdc`）特意改掉了，`First_join_requires_PC_authorization_and_existing_admins_persist` 守着，不能破。授权跨局保留、可以有多位管理员，这些不变。

**电脑开局页**（`ProductionShell.tsx` 约 4395 行的圆桌入座）：
- 管理员座位带「管理员」标记。点任一已入座的座位可「设为管理员」，按住撤销。复用现有 `SetDeviceAdmin` 命令，不新增接口。
- 有人入座、但在座的人里没有在线管理员时，「开始这一局」不可用，旁边写「先点一个座位，选一位管理员」。没有平板入座时照常能开，纯电脑玩法不受影响。
- 设置里原有的分配入口保留。

**平板**：
- 入座后的等待页、环节面板各显示一处「管理员：角色名」，多位就都列出；没有时写「还没有管理员，请在电脑上选一位」。
- 自己刚成为管理员时提示一次「你是管理员，由你带大家进入下一环节」，之后靠顶栏已有的「管理员」标记。
- 大厅「等管理员选剧本」：没有管理员时写「请在电脑上选剧本」。
- `/tablet/ui` 给所有人下发管理员角色名，并计入 ETag，否则换人后平板不刷新。大厅阶段没有角色，只下发有没有管理员。

**验收**：在座无管理员时不能开局，选了立刻能开；没有平板时能开；换人后所有平板更新；管理员中途掉线不影响已开的局，电脑能随时另选一位；重启电脑后授权仍在；换本、重开、结束仍只限管理员或电脑；上面点名的测试仍通过。

## 第 3 批：推进卡说实话

| 位置 | 改什么 |
|---|---|
| `TalkScreen.tsx`（约 285–300、416 行） | 卡片只在真实的推进控件**可见且可用**时出现，不再因为有环节提示 `ui.hint` 就出现 |
| 同上 | 普通推进的标题写「下一环节」，正文用控件自带的文案。只有主持模型真的提出建议时才写「主持提议」 |
| 同上 | 单击改为按住，复用控场面板现有的 800 毫秒按住逻辑和动效，不另写一套 |
| 同上 | 非管理员没有按钮，只看到「等【管理员】进入下一环节」 |
| `TabletUiProjector.cs` 和 `SessionViewModel.cs` | 推进控件的「可用」要算上必过卡点（`RequiredToAdvance`）。已装剧本里有一本共 5 个，现在平板点了必失败 |
| 控场面板 | 有卡点未过时写「还有 N 个卡点没过」。管理员可以按住「仍然进入下一环节」，走已有的 `OverrideCheckpointGate`；服务端要验管理员身份 |
| `HostNarration.cs` 第 8 条和其他「操作者」「一个人在电脑上操作软件」 | 改成符合现实的说法：管理员在自己平板或电脑上按住进入下一环节。把当前管理员的角色名放进【当前局面】，让主持说得出找谁 |

环节提示 `ui.hint` 本身还有用，放回环节面板里显示，不要丢。

**验收**：推进后旧卡消失；两台同时按只推进一次；提前松手不执行；断网时不出现可按的卡；非管理员请求推进和跳过卡点仍被拒绝。

## 第 4 批：取消材料发放

**规则**：进入环节（含开局第一环、退回再进）时，这个环节的材料全部自动标为已公开。没有「发放」「待发」「补发」这些步骤。

| 位置 | 改什么 |
|---|---|
| `GameEngine.cs` `ReleasePassiveMaterialsForEntry`、`Advance` | 所有环节进入即并入；删 `RequiresAllMaterials` 挡推进和残余策略分支 |
| 同文件 `ReleaseMaterials`、补发命令 | 删执行逻辑和入口，枚举值保留 |
| 投影、`SessionViewModel`、`PcShellCommandRouter`、平板面板 | 删发放按钮、待发数量、补发按钮和「发完才能下一步」 |
| `HostViewModel` `ScheduleReleaseMaterialsNarration` 一组 | 删，不再逐组播报。「这一轮可以看哪些卡」由进入环节那次主持播报一并说 |
| `HostNarration.cs`、`CorrectionProposal.cs`、`HostReplyProtocol.cs` | 删「发放材料」提议；旧标记仍隐藏 |
| `RealScriptPackageBuilder.cs`（约 775 行） | **不改**。它继续写 `ReleaseMaterials` 动作，运行时一律忽略，免得剧本哈希变化 |

**旧存档**：停在环节中间、有材料没发的局，载入后当前环节的材料视为已公开，`BackfillableMaterialIds` 里的也并入。在载入处做一次，不要散到各个读取点。

**不能碰**：
- 专属卡的授权和私发。材料「已公开」不等于授权给某个角色，也不等于主持可以对全桌讲专属卡。`RequiresGrant`、`RecipientRoleId`、`ChatBlockSanitizer`、`PrivateDispatchGuard` 的限制照旧。已装剧本里有两本的专属卡组出现在环节材料里，要有测试：自动公开后主持仍不能把专属卡发到公屏。
- 含剧透的音频，仍由人手动播放。
- 主持仍以各人实际翻开记录判断谁看过卡，不能把「已公开」当成「看过」。

**验收**：进搜证环节后没有任何发放按钮；推进不受材料影响；只有一次进环节播报；专属卡测试通过；旧存档能继续。

## 第 5 批：两处删除

**Storylets**
- 删 `Storylets.cs`、`StoryletEvaluator.cs`，以及 `GameModels`、`ScriptFlow`、`ScriptPackage`、`FlowDrafter`、`FlowSpoilerCheck`、`RealScriptPackageBuilder`、`SessionStore` 里的引用和对应测试用例。
- 已装的 6 本都没有用到。旧包里没有这个字段时哈希不变；用一个已装剧本验证 `ManifestHash` 校验仍通过。
- 数据库列 `fired_storylets` 留着，不再读写，靠默认值。
- `AutonomyPolicy.cs` 里其他动作还在用的部分保留。

**举手与发言队列**
- `TabletFloorQueue.cs` **不能整个删**：它还管「有平板正在录音时主持别抢话」。保留 `StartTabletRecording`、`EndTabletRecording`、`IsTabletRecording`、`TryRunIfNoTabletRecording` 和录音租约，把类改名为符合它剩余职责的名字；删队列、`Change`、`Read`、`PrioritySpeakerChanged`、`RemoveUnclaimed`。
- 删 `/tablet/floor` 接口、`floor` 事件、电脑的发言队列面板和 `tablet.floor-next`、`tablet.floor-select` 命令、平板 `appState.ts` 的轮询与 `changeFloor`、`ProactiveDirector` 的队首优先。删完核对主持主动说话的其他条件不变。
- 旧 Flutter 端 `apps/tablet` 的 `talk.dart`、`app_state.dart` 也有举手按钮和轮询，一起删，否则它会一直请求 404。
- `TabletFloorQueueTests.cs` 里录音互斥的用例保留并搬走，其余删。

## 文档一起改

- `docs/INVARIANTS.md`：A3（每个角色能在平板投票）移到「已作废」，写「12-13 用户：线下用手指投票，软件不收票」。A4 去掉「和自己的投票入口」。新增一条：有平板入座时，开局前必须先在电脑上选好管理员，所有平板都看得到是谁。编号不复用。
- `docs/user-guide.md`：投票、发放材料、举手、管理员四处。
- `scripts/story-walk.mjs`：去掉替投票和发放，改为没有一票也能走到真相。只改脚本，不为此跑整局。
- `tools/LocalDm.Probe` 里用到投票和发放的地方跟着改，保证能编译。

## 顺序与交付

1. 从最新 `main` 开一个 worktree，按 1 到 5 批做。`docs/research/` 没有进 git，新 worktree 里没有本文，要读主目录 `D:\2\dev\dm\docs\research\` 下的原件。每批做完跑相关测试，再开始下一批。批次之间不要混改。
2. 每批先写一个能复现旧问题的失败测试，再改。第 1 批是「0 票不能推进、不能揭晓」，第 2 批是「有人入座但没有管理员时仍能开局」。
3. 不提交、不推送、不部署、不打 ipa。改动留在 worktree，交给用户看后再说。
4. 汇报写：每批改了什么、跑了哪些命令和结果、删了哪些测试及原因、没验证的项、worktree 路径。
5. 遇到和 `INVARIANTS.md` 其他条目冲突、或必须动剧本哈希和存档结构时，停下来问用户。

电脑和全部平板要同时更新：旧平板会继续请求已经删掉的接口。平板改动都在 JS 里，不含原生代码。

## 不做

每座「准备好了」、到点提醒、遥测、模拟整局、重开保留拆封进度、换播报控件。用户没批，不顺手做。
