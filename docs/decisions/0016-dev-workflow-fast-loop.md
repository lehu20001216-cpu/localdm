# 0016 · 开发流程：快速更新 + 分工写代码 + 开局前压测

2026-11-22 用户接受。

## 背景
- 11-22 会话核算（`cost.mjs`）：4.45M effective token，59% 花在上下文 >200k 之后；Claude 亲手写代码（本地卡片功能、落实复盘）占 38%，压测查根因占 20%，出包只占 7%。
- 每轮都出全部包：`Publish.ps1` 约 6.5 分钟（全量检查 3.3、网页版 1、publish 0.5、zip 0.5、安装器 1.2），apk 约 3 分钟，ipa 云端约 10 分钟。
- 用户开局前一个人用电脑 + iPad 测，测不出多人问题（11-21 人一多点线索就断线）。

## 决定
1. **电脑端开发时不出安装包**：`LocalDm.iss` 只是把 `artifacts/publish/win-x64` 复制进安装目录，运行数据在 `%LOCALAPPDATA%\LocalDm`。开发时关软件 → `dotnet publish` → `robocopy` 同步进 `%LOCALAPPDATA%\Programs\LocalDm`（先备份、可还原）。安装器只在出正式版时做。
2. **平板**：vivo pad 用 `.tools\android-sdk\platform-tools\adb.exe` 无线 `install -r`；iPad 只改 `apps/tablet/lib/` 界面逻辑时先用网页版 `/app/` 试，改 `ios/`、`dart:io` 功能、Pencil 手势、要看真实网络表现时才重打 ipa，攒一批再装。
3. **测试分层**：改着跑定向测试；提交跑 `check.ps1 -StagedOnly`（含改平板 lib 时编网页版，用户决定保留）；全量只在 `Publish.ps1`。
4. **分工**：ChatGPT（`chatgpt-review`）写范围清楚、门禁能判的大块功能；T3 Code 轻量子模型（优先 **Gemini 4 Hydrogen**，替代旧 `/orch` 任务卡）做小改动、补测试、写脚本；主模型只做查根因（压测、日志）、定方案、验收、协议兼容判断、读剧本原件。
5. **批准点**：① 查 Bug 根因与多文件方案先过目拍板（小改动跳过，改完直接交验收）；② ChatGPT 流程以用户说「合并」为准，本机一串改动做完提交前问一次。
6. **开局前压测**：对已安装版本跑 `pwsh -File scripts/pregame-check.ps1`（底层调用 `scripts/tablet-load/load.mjs` 模拟 6 台平板）。
7. **会话超过 300k 就写 `HANDOFF.md` 交接换新会话**（原 200k，2026-11-22 用户调整为 300k）。
8. **统一入口**：整套流程已沉淀为项目内 skill `/dm-optimize`（`.agents/skills/dm-optimize/SKILL.md`）。

## 待用户确认的验收标准（草案）
只改电脑端改完到看到效果 ≤2 分钟；安卓 ≤4 分钟不碰平板；同等功能 Claude token ≤0.4M（本次 0.94M）；实战「断开了」0 次。

## 否掉的
- 每轮都出全部包：耗时，且出包本身不是 token 大头。
- 每次提交全量测试：用户原话「不要每一次提交都做全量测试」。
