# 派活：平板大厅（feat/tablet-lobby）

派给远端 GPT，2026-11-29 15:02，基于 main `5e1d23d`。需求原文见 `docs/decisions/0017-tablet-lobby-autonomy.md`；审查结果与归因见 `docs/agent-brief-template.md` 的来由。

```text
任务：让平板端能独立完成一整局：扫码（或自动连上）后进入大厅，管理员选剧本、开局、推进到结束、回到大厅，全程不用碰电脑。一次性做完，中途不用等我确认，最后由我在 Windows 本机统一构建、测试、审查。
仓库 kyrieove/localdm，从 main 拉新分支 feat/tablet-lobby。你的环境不能编译和运行。
注意：另一项安卓适配工作在 feat/tablet-rn-android 分支上进行。本任务不要改安卓专属代码，共享文件尽量少动，合并冲突由我处理。

## 已定需求（不可改）
1. 电脑仍是服务器：AI 主持（本机 Claude CLI / Codex CLI，不是 Magpie）、语音朗读、语音识别、剧本数据都在电脑上；电脑大屏字幕和音箱照旧。导入剧本、模型和音色设置留在电脑上，平板不做。
2. 权限：只有管理员平板能选剧本、开局、推进。电脑上没有任何管理员时，第一台连上的平板自动成为管理员（首用即信任）。管理员身份绑设备、跨局保留；管理员能在平板上把身份转给另一台已连接的平板；电脑上已有的「清除管理员」（TabletJoinViewModel.ClearAdminsCommand）保留，清除后下一台连上的平板自动接任。
3. 大厅：连上电脑、还没开剧本时进入大厅（替代现在只能干等的 WaitingScreen）。所有平板都能浏览剧本列表和每本的公开信息；只有管理员能选定。非管理员显示「等管理员选剧本」和已连接的设备。
4. 大厅里只能显示已标成公开的内容：剧本名、人数、时长、公开简介、已确认的角色公开简介和公开人物图。角色本、手册、真相、线索、流程在选定前一律不出现在任何接口响应里。复用电脑端已有的公开预览投影 src/LocalDm.App/PcUi/LibraryPreviewProjection.cs 和「确认公开简介」的结果，不另造一套。
5. 管理员选定剧本后，所有平板同时进入选角页。游戏中途换剧本或重开，保留现有的二次确认，确认后所有平板回到选角页。
6. 游戏中，管理员平板的环节面板（apps/tablet-rn/src/components/PhaseSheet.tsx）新增 5 个操作，复用电脑端同名命令背后的 HostViewModel 命令（见 src/LocalDm.App/PcUi/PcShellCommandRouter.cs）：开场白（OpeningSpeechCommand）、问进度（AskStatusCommand）、问规则（HostAskRules 对应命令）、重播上一句（HostReplay）、确认 / 忽略 AI 纠错提议（ConfirmCorrectionCommand / HostDismissCorrection 对应命令）。压缩上下文和电脑麦克风不搬。
7. 新增「结束本局，回到大厅」：管理员二次确认后，电脑结束当前局，所有平板回到大厅，可以再选下一本或重开同一本。
8. 免扫码：
   a) 平板记住上次连上的电脑地址（持久化，用 apps/tablet-rn/src/data/storage.ts 的 KeyValueStore；现在 appState.ts:525 只存在内存里，重开 App 就丢），App 启动时自动重连。
   b) 连不上时自动在局域网里找：拿到平板本机 IP（可用 expo-network，版本按 Expo SDK 58 匹配），并发探测同一 /24 网段所有地址的 5188 端口；限制并发数和单次超时，找到就连。电脑上新增一个不需要身份、只回 {app:"localdm", version} 的轻量识别接口给探测用，不暴露任何剧本信息。
   c) 电脑端 5188 被占用时会回落到随机端口（TabletJoinViewModel.cs:257），这时自动查找找不到，必须回落到扫码，并在界面上说明。
   d) 扫码保留，作为兜底。mDNS/Bonjour 这一版不做。

## 实现约束
- 服务端沿用现有模式：新接口一律要求设备会话（TabletSessions.KeyFor）；需要管理员的用 state.IsAdmin；改状态的指令带 OperationId 和 ExpectedRevision（参照 /tablet/administration 和 /tablet/flow）；进 WPF 的操作走 Dispatcher，参照 TabletFlowBridge / TabletAdministrationBridge。
- 现有的 /tablet/packages 只给管理员；改成所有已连接设备都能读公开列表，「打开剧本」仍只给管理员。
- 管理员授予现在只有 SetRoleAdmin（按已认领角色）。要新增按设备凭据授予（首用即信任和转让都要用），持久化沿用现有管理员凭据文件的格式，旧数据要能读。
- 第一批整改的任务身份校验（TabletTaskIdentity、resyncRequired、STALE_SESSION）在大厅和新操作上同样生效：换局、回大厅后，旧请求不能作用到新局。
- 不为某本剧本写专属逻辑，对任何剧本通用。不写任何剧本正文、卡面、真相内容；测试用合成数据。
- 已定的产品规则不变：所有平板能看全部线索卡、手册、真相（开局后）；角色本逐页长按拆封；AI 主持可读完整剧本。
- 因为你没法编译：每用一个已有的类型、方法、组件，先在仓库里查到定义核对签名；改了签名就 grep 全部调用方（含 tests/）一起改；新增依赖写进 package.json。

## 测试（每项都要有）
- .NET：首台设备自动成为管理员，第二台不是；有管理员时不触发；转让后新旧身份正确；电脑清除后下一台接任；管理员凭据重启后仍在，旧格式能读。
- .NET：未开剧本时公开列表和预览的响应里不含角色本、手册、真相、线索、流程字段（对响应 JSON 做字段白名单断言）。
- .NET：非管理员打开剧本、结束本局、调用 5 个新操作都返回 403；回大厅后带旧身份的请求被拒绝。
- UI 测试（tests/LocalDm.UiTests，用静音 TTS）：平板发「结束本局回大厅」，电脑会话结束、平板状态回到大厅；5 个新操作确实调用到 HostViewModel 对应命令。
- RN jest：启动时用存储的地址自动重连；连不上时网段探测找到电脑；探测全部失败回落到扫码；大厅里管理员和非管理员看到的按钮不同。

## 交付
- 每项需求一个提交，提交信息用中文，结尾写「未编译」。不合并，不推 main。
- 全部写完后一次性告诉我：分支 HEAD；每个提交的 SHA 和改动文件；新增接口列表（方法、路径、权限、请求和响应字段）；你最没把握会编译失败或行为出错的 3 处；需真机验证的清单（至少包括：iPad 首次弹「本地网络」权限后自动查找能否找到电脑、多台平板同时在大厅、管理员转让、结束本局回大厅后再开一局）。
- 看不准的写「待确认」并说明原因，不要猜。
```
