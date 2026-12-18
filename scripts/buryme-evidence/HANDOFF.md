# HANDOFF · 2026-12-18 · 《请将我深埋》证据包与 AI 主持验证

## 现在
- 已验证：
  - 导入对账：131 个原件、437 个资产、7 个 PDF、18 段音频全部对上。音频用 ffmpeg 完整解码通过。
  - 坏扫描件 4 张（第 80、84、85 张卡和主海报）已用 `原始素材.zip` 根目录的干净版覆盖原件。用户 12-18 授权不备份、只修坏的。
  - 软件侧只替换了 3 个卡面资产，以及它们在 `pkg-37327a10beae-1.json` 和 `assets/pkg-37327a10beae.tablet.private.json` 里登记的哈希和尺寸。SourceFiles 哈希故意没动，因为审核指纹依赖它。
  - 实包测试 `--filter Buried` 11/11 通过。
  - 揭晓前主持读不到手册话术的修复已提交，提交号 417e957c。
- 未验证：
  - PC 端重启后，3 张新卡面在电脑和平板上的实际显示。
  - 书架封面实际显示什么：自动封面候选为 0，海报没导入。
  - AI 会不会照流程主持：从没用真模型跑过，现有 AI 测试全是桩模型。
- 证据页：`.local/buryme-evidence/证据包.html`，含剧透原图，不提交。

## 下一步
1. 重跑证据包，按顺序跑：`python scripts/buryme-evidence/reconcile.py`、`python scripts/buryme-evidence/verify_extra.py`、`python scripts/buryme-evidence/build_page.py`，再用 `node ~/.claude/skills/answer-me-with-html/scripts/am.mjs render .local/buryme-evidence/page.md -o .local/buryme-evidence/证据包.html`。
2. 真模型评测（等用户批准）：先实测 1 次 `codex/gpt-6.2-sol` 调用的耗时，再报精简方案的费用和时长，方案是 504 次调用。黄金对照草稿在证据页 A4 节，要用户先批准。
3. 剩余缺口见证据页 G 节：P1 有分支无结构、真相层没人确认、角色本没有停读映射；P2 有防换说法剧透、计时没有结构字段等。

## 先读
- `docs/audit/buryme-traceability.md`（可追溯矩阵）
- 提交 417e957c

## 等用户回答
- 13 个没导入的文件要逐个确认导不导，包括 8 张海报和书架封面用哪张。
- `scripts/buryme-evidence/` 下的脚本还没提交，要不要提交。
