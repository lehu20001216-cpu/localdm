# HANDOFF · 2026-11-20 · 导入管线已修：整版图片线索卡、专属卡走向导，不再手写 JSON

## 现在
- 分支 `claude/import-pipeline-fix-58486f`：复盘 `docs/playtest/2026-11-20-import-retro-jinyuan.md` 里的 P1 1–4、P2 5–7 都做完了（用户决定 `OpenPage` 不按环节限页，保持只按顺序翻），定向测试已过。真剧本验收还没做。
- 正反配对（`TabletAssetBuilder.PairSingleCards`）：按去掉正反标记后的文件名主干配对，认「正 / 反 / 背 / back / front」。编号不撞：「调查1」和「随身物品1」各算各的，没编号的文件也不再挤到 0。纯数字文件名的卡号和卡片 ID 跟以前一样。「正 / 反」哪面是卡面按整组识别字数猜，向导里可以按组翻转。
- 整版切卡：图片和 PDF 都走整版。`CardSheetDetector` 自动检测行列、空格和镜像；`CardSheetProposals` 给向导列出待确认的整版。没确认过、但检测出多张卡的图片组，标 `CropUnconfirmed`，不会整张当一张卡发。
- 向导第 5 步「平板线索卡」：可以改行列、勾空格、标镜像、整组翻转、按角色领取并指定每张的领取者。只有勾了按角色领取才显示列表面的小图。确认后按源文件 hash 写进 `assets/card-layouts.json`，再重新准备平板材料；有专属卡时只写 `.tablet.private.json`。老的 `card-sheets.json` 照读，同一个 hash 以 `card-layouts.json` 为准。
- 完成页文案会点名：搜证没挂线索、哪组卡没准备好（附原因）、可用卡和专属卡各几张。第 4 步每个环节可以勾选发放哪些线索组。
- 分组兜底改成「待确认」。认出「人物 / 角色 / 剧本」归为角色本，「道具」归为线索。有待确认的组、或角色本比人数多时，不能进下一步。
- 运行日志 `Import` 标签记录分组、识别、起草、建包，以及平板材料每组的卡数、专属数和原因码，不写任何正文。
- 在用的剧本库没动：瑾园孤花 `pkg-5913a3c9f94e-1` 仍是 codex 手切的旁路清单（搜证是手改挂上的）；K16 `pkg-dfd15543140c` 仍读手写的 `card-sheets.json`。

## 下一步
1. 验收标准见共享笔记 `import-pipeline-fix-acceptance.md`（发起会话：`C:\Users\ASUS\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_8a330bd2-52ef-45cc-8f90-0ca904f53bcb\`）。用户已放开用 Read 工具读 `stories/`（不含 Bash 里的 python，被拦就停下问）。领取者三选一还没答。
2. 在隔离数据目录（`LOCALDM_DATA_ROOT`）里从零导入 K16、瑾园孤花，全程只在向导里操作。核对卡数，再用规则引擎从开局走到揭晓。
3. 验收过了以后，用新导入的包替换在用的 5913 包，删掉手改的旁路清单。

## 已知缺口
- 网格检测假设卡与卡之间有底色空隙。卡紧贴、没有空隙的版式会退成 1×1，要人在向导里改行列数。真图上的效果还没测。
- 识别时没识别出字的图片（纯花纹卡背）不进包的来源文件，这一面会缺。推测会让这一对变成单面卡，没用真材料验证。
