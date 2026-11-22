# 2026-11-15 六人实玩 K16 后的问题清单

用户 11-15 晚和朋友用本软件玩了一局（剧本代号 K16）。下面是玩完后提出的 9 条，原话整理，附 Claude 初步定位的代码入口（只是起点，执行端要自己核对）。

剧本原文、剧本包、对话记录都不在仓库里（`stories/`、`.appdata/`、`.local/` 被忽略，且仓库公开，不能上传）。需要真实剧本复现的问题，执行端在本机用 `%LOCALAPPDATA%\LocalDm\packages\pkg-dfd15543140c-1` 复现；文档和提交里不写剧情、卡面文字或真相。

## 问题

### 1. 朗读会把 `**` 念出来（bug）
模型回复里带 Markdown（`**加粗**` 等），TTS 原样朗读。
- 入口：`src/LocalDm.Core/Hosting/HostDirector.cs`（第 116、198 行调用 `_tts.SpeakAsync`）；平板发言的朗读在 `src/LocalDm.Tablet/TabletSpeechService.cs`。
- 期望：送进 TTS 的文本去掉 Markdown 标记；屏幕上的显示是否也去掉或渲染成加粗，由计划决定。修在共用的地方一次修好。

### 2. 看角色本时做笔记（新功能）
像 Notability：在角色本页面上高亮、画线、橡皮擦。
- 入口：`apps/tablet/lib/screens/reader.dart`（角色本阅读器，842 行）。
- 待定：笔记存在平板本地还是回传电脑；换平板或重开局后是否保留；翻页、缩放时笔迹要跟着页面走。

### 3. 线索卡翻过后关掉会变回背面（体验）
希望翻开过的卡保持翻开，或者在列表上标出「已看过」，方便知道哪些线索已经翻开。
- 入口：`apps/tablet/lib/screens/cards.dart` 的 `FlipCard`（第 201 行起，状态在 `_FlipCardState` 里，关掉就丢）。
- 待定：「已翻开」是每台平板各自记，还是全桌共享（一个人翻了大家都看到）。

### 4. 平板上的主持人对话：角色管理员与流程按钮（新功能）
- 现在平板发言会带上角色名。希望开局时设一个或多个「管理员」平板：管理员可以选择以角色身份说话，或不带角色名、代表全体和主持人说话。
- 希望平板上能点流程按钮（推进环节等），不用每次回电脑操作。权限是否只给管理员，由计划决定。
  - 2026-11-17 用户决定：流程按钮所有认领了角色的平板都能点（带二次确认），不限管理员。
- 入口：`src/LocalDm.Tablet/TabletWebHost.cs`（`/tablet/say` 第 371 行、`/tablet/claim` 第 138 行）、`src/LocalDm.Tablet/TabletSpeechService.cs`、`apps/tablet/lib/screens/talk.dart`；电脑端流程命令在 `src/LocalDm.Core/Game/CommandDispatcher.cs`。

### 5. 平板上没有投票（指认凶手）按钮
- 电脑端有投票；`src/LocalDm.Core/Game/TabletUiProjector.cs` 第 73 行已经投影出 `SubmitVote` 控件，但 Flutter 端 `apps/tablet/lib` 里搜不到 `SubmitVote`，推测是平板没渲染、也没有提交接口。要核对。

### 6. 复盘功能要大改（先出设计，不急着写代码）
这局没用上复盘，用户也没想好怎么设计，想先听方案。请给 2–3 个方向，说明每个方向玩家在桌上实际怎么用、电脑和平板各显示什么、要改哪些地方，等用户选了再做。

### 7. 区分「组织者手册」和「真相复盘」
这本剧本把真相放在了组织者手册的位置，流程写在角色本末尾。结果主持人无法主持时，玩家没法自己翻组织者手册找流程。
- 希望加一个按钮或入口，把「组织者手册（流程，可随时看）」和「真相复盘（结束前不能看）」分开。
- 入口：导入分组 `src/LocalDm.Infrastructure/Import/ScriptGroup.cs`（`ScriptGroupKind.Organizer`）；电脑端真相查看 `src/LocalDm.App/ViewModels/TruthDocument.cs`、`HostViewModel.cs`。
- 注意：要对任何剧本通用，不能为这一本写专属规则；导入时分错的情况要能在软件里改正。已知缺口见 `HANDOFF.md`「起草器只读组织者手册」。

### 8. 平板横屏时线索图片点不开放大（bug）
竖屏能点开放大，横屏点不开。
- 入口：`apps/tablet/lib/screens/cards.dart`（第 115、139 行的 onTap，第 195 行横竖布局，第 275 行 `zoomable`）。

### 9. 「盛昌公寓」那组线索放大后不能拖动（bug）
点图放大后没法平移。这组卡是整版拍照页切出来的单卡（`card-sheets.json`，见 `src/LocalDm.Infrastructure/Import/PdfCardSheet.cs`）。
- 入口：`apps/tablet/lib/screens/cards.dart` 第 275 行 `InteractiveViewer(maxScale: 4, ...)`，以及外层手势是否抢走了拖动。

## 约束（来自 `CLAUDE.md`）
- 不读取、不提交 `stories/`、`.appdata/`、`.local/`；文档不写剧情。
- 不为某本剧本写专属规则或提示词措辞。
- 不删除、不跳过测试来让测试通过。
- 提交信息用中文；pre-commit 钩子会跑 dotnet 构建与测试、flutter analyze 与 test。
- Flutter 命令走 `pwsh apps/tablet/tool/flutter.ps1 <参数>`。
- 新 worktree 先跑 `scripts/sync-local-fixtures.ps1`。
