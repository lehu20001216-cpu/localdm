# HANDOFF · 2026-11-20 · 修导入管线：让整版图片线索卡、专属卡不靠手工就能导进平板

## 现在
- 瑾园孤花（6 人）在用包 `pkg-5913a3c9f94e-1`，旧包已删。今天手改过：搜证环节挂了「调查线索」「道具」（备份 `%LOCALAPPDATA%\LocalDm\backup-jinyuan-20261120\`）。54 张整版卡是 codex 用仓库外脚本切的，写在 `assets/pkg-5913a3c9f94e.tablet.private.json`。
- 已提交、未推送：专属卡按角色授权 `9ede3a7`、授权跨重启保存 `977c82f`（存 `%LOCALAPPDATA%\LocalDm\tablet-card-grants.json`）。全套测试通过。
- 复盘已写：`docs/playtest/2026-11-20-import-retro-jinyuan.md`，未提交。管线断点、代码行号、修复方案 P1/P2 都在里面。
- 未验证：真软件里搜证环节显示材料、授权重启恢复；真 iPad。

## 下一步
1. 用户确认复盘里的修复方案（P1 1–4、P2 5–7），再问 `OpenPage` 不看环节就能翻页（`TabletSpikeState.cs:492`）要不要一起修。
2. 确认后先写失败先行测试：`scripts/make-synthetic-fixtures.py` 造 PNG 整版 3×3、PDF 整版、一卡一文件三种；先跑 `TabletAssetBuilder` 现有测试，并用 K7、K16 的命名做回归。
3. 验收在 `LOCALDM_DATA_ROOT` 指向的隔离目录里，从零导入 K16 和瑾园孤花，全程不手改 JSON。

## 先读
- `docs/playtest/2026-11-20-import-retro-jinyuan.md`（整份）。
- `LESSONS.md` 末尾 2 条（正反配对、手改包后哈希不符）。
- `src/LocalDm.Infrastructure/Import/TabletPackagePreparer.cs:60-112`、`TabletAssetBuilder.cs:169-204`、`PdfCardSheet.cs`。

## 等用户回答
- 修复方案做多大（方案 2 的网格检测 + 向导确认是大头）。
- 「正 / 反」哪面是卡面：推测这本是「反」，没看原件确认。
- 旧问题：孽岛疑云旧版本是否删；无文字插图进不进平板；认领是否跨重启保留。
