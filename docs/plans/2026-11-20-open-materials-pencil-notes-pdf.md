# 方案 · 2026-11-20 · 材料全开 + iPad 笔记重做（PencilKit）+ 角色本导出 PDF

决定来源：2026-11-20 与用户逐条确认（grilling Q1–Q18），决定记录见 `docs/decisions/0015-tablet-all-materials-open.md`。

## 第一部分（今晚必须完成，明天开局要用）：材料全开，只改电脑端

现状（已核实）：
- 两本真实包的平板清单：瑾园 `pkg-2777cc38478a.tablet.private.json`、K16 `pkg-40105da17fad.tablet.json` 都是 `PublicHandbookPageAssetIds = 0`、`HandbookPageAssetIds = 0`，真相页分别 12 / 8。
- 手册页只在 `allowPublicHandbook`（= 审核指纹通过）时生成，且只取 `SegmentVisibility.Public` 的页：`src/LocalDm.Infrastructure/Import/TabletPackagePreparer.cs:194`、`RoleSourceAssetBuilder.MaterializeHandbook`。
- `TabletMaterials.Ensure` 在未审核时清空公开手册：`src/LocalDm.Infrastructure/Import/TabletMaterials.cs:21-41`。
- 平板接口：`src/LocalDm.Tablet/TabletWebHost.cs:326-366` 发 `handbookPageCount / publicHandbookPageCount / truthUnlocked / truthPageCount / openedPages`；页读取在 `PackageTabletContent.cs:56-90`。
- 平板 App 只看这几个值决定显示（`apps/tablet/lib/data/app_state.dart:375-384`、`screens/shell.dart:57`），**所以只改电脑端即可，不用重装 ipa**。
- 电脑端材料区：`HostViewModel.cs:827 ShowMaterials = TruthAccess.IsUnlocked(...)`，朗读真相 `:1146`。

要做：
1. 平板清单生成**完整组织者手册原稿页**（组织者手册分组的全部页，原顺序，不按 Visibility 筛，不看审核指纹）；去掉 `TabletMaterials` 里清空手册的分支。清单版本号 +1，让旧缓存重建。
2. 接口：`truthUnlocked` 对平板恒为 true，`truthPageCount` 恒为实际页数；手册页数 = 完整手册页数；真相页、手册页读取不再查解锁状态。
3. ~~角色本：`openedPages` 返回全部页，`/tablet/role/open` 不再 409。~~ 11-21 撤回：用户没要求过，见 ADR 0015 更正。
4. 电脑端：材料/真相区域随时可打开（`ShowMaterials` 不再看 `TruthAccess`）；AI 提示词的分层不动。
5. 线索卡：全部线索卡（含专属卡、未发放的）对所有平板随时可见，平板「线索」页列出全部卡；电脑端发放/授权操作保留但不再决定可见性。其他角色的角色本仍按角色隔离。
6. 测试：断言旧门槛的用例改成断言新行为；隔离类用例保留。不删测试。
7. 用真实数据验证：发布 PC 版（`pwsh -File packaging/windows/Publish.ps1 -SkipInstaller`），开瑾园孤花一局，用 `/tablet/role` 接口（或平板）确认手册页数 > 0、真相 12 页、角色本全部页可读。只看页数和 HTTP 状态，**不读、不打印剧本内容**。

验收：两本包手册页数 > 0；平板线索卡数 = 包内全部卡数（瑾园 127、K16 50）；开局即可在平板「手册」页签看到手册与真相；`dotnet test` 两套全过。

## 第二部分：iPad 笔记重做（PencilKit），只做 iOS，安卓不动

已定：
- 路线：iOS 原生 PencilKit。能写的页面整页用原生视图显示（`UiKitView` 平台视图：外层 `UIScrollView` 管缩放，里面原稿图片 + 同尺寸 `PKCanvasView`，画布自身不滚动），Flutter 只管顶栏、侧栏、翻页。
- 能写的地方：所有能看到原稿的地方——角色本单页/双栏、放大视图、全屏看图、手册、真相、线索卡大图、草稿本。
- 输入：`drawingPolicy = .pencilOnly`；手指只翻页/缩放/滚动；设置里「用手指书写」开关默认关（打开即 `.anyInput`）。
- 工具：系统 `PKToolPicker`（笔、荧光笔、铅笔、整笔/局部橡皮、套索、尺子、颜色、粗细）。记住上次的工具。
- 手势：双指点按 = 撤销，三指点按 = 重做（`UITapGestureRecognizer` 调 `canvas.undoManager`），工具栏另有撤销/重做按钮；撤销范围为当前页。
- 草稿本：新增侧栏分区「草稿」，可加页，背景 空白/横线/方格。
- 保存：`PKDrawing.dataRepresentation()` 按「本局 sessionId + 角色 + 页键」存到 App 文档目录；误关 App 重开仍在；换局清空。**不做旧笔迹迁移**，旧 `InkStroke` 数据可直接丢弃。文字笔记/摘录保持现状。
- 现有 Flutter 画笔（`reader_notes.dart` 墨迹部分、`reader.dart:585-640` 画笔层）在 iOS 上不再使用；安卓保持原样。

验收（真 iPad）：240fps 慢动作下笔尖与墨迹末端间隔 ≤ 2 帧；写满一页不掉帧；2000 笔后打开页面 < 0.5 秒；放大后写的字回到原尺寸位置不偏。

## 第三部分：角色本导出 PDF（iPad）

- 入口：角色本顶栏「导出 PDF」。
- 内容：本角色角色本**全部原稿页**，原顺序，每页按图片原比例一页，不带笔迹，不含线索卡。
- 实现：Dart 取全部页图片字节（同 `app.image('/tablet/role/source/$n', ...)`），经 MethodChannel 交给 Swift，`UIGraphicsPDFRenderer` 生成，`UIActivityViewController` 分享（存到「文件」、在 Notability 打开）。不加新依赖。
- 文件名：`<角色名>-角色本.pdf`。

## 验证限制
- 本机是 Windows：Dart 部分跑 `pwsh apps/tablet/tool/flutter.ps1 analyze` 和 `test`；Swift 只能靠云端打包（`scripts/build-ipa-remote.ps1`，工作流 `.github/workflows/tablet-ipa.yml`）编译，真机行为只能由用户在 iPad 上验。
