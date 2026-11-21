# HANDOFF · 2026-11-21 · 三端安装包已出，等真机验笔记 / PDF / 材料全开

## 现在
- 已验证：
  - main 到 cadc6f2：手册/真相/角色本/全部线索卡对所有平板永远开放（eb5f2e2）；iPad 笔记改 PencilKit + 草稿侧边面板、只认笔（efac076、cadc6f2）；角色本导出 PDF（iPad 06f0b0e、安卓 0050c97）；安卓手写笔记（eff4f50）。
  - PC 便携版 11-21 01:23 发布（`artifacts/publish/win-x64/LocalDm.exe`、`artifacts/LocalDm-win-x64.zip`），含最后一次 `src/` 改动 eeadda1。
  - ipa：云端 run 44839264401 在 cadc6f2 上成功，已下到 `artifacts/ipa/20261121-cadc6f2/localdm-tablet-unsigned.ipa`（含 Runner、Info.plist）。
  - apk：11-21 上午在 cadc6f2 上重打，输出 `artifacts/绘合·Paletale.apk`。
  - 平板 analyze 无问题、flutter test 全过。没推送。
- 未验证（只能真机）：Swift 部分本机编译不了，只靠云端编译通过 + 眼审。

## 下一步：真机清单（用户做）
1. iloader 装 `artifacts/ipa/20261121-cadc6f2/localdm-tablet-unsigned.ipa` 到 iPad。
2. 开 PC 版，开一局，iPad 扫码进；看手册/真相/线索卡页签都在、都能翻。
3. 角色本上用笔写字：笔落得下、手指只翻页缩放；双指点撤销、三指点重做；关 App 重开笔迹还在。
4. 角色本顶栏「草稿」从右侧拉出，可拖宽；全屏看图时页签同步。
5. 角色本顶栏「导出 PDF」→ 分享面板出现、PDF 页数对。
6. 安卓平板装 apk 重复 2、3、5（安卓用手写笔）。
7. 有问题按现象记下来交给下个会话；都过了说「推」再推 main。

## 先读
- `docs/decisions/0015-tablet-all-materials-open.md`
- `docs/plans/2026-11-20-open-materials-pencil-notes-pdf.md`（验收标准在各部分末尾）
- `LESSONS.md` 末两条

## 已知缺口
- 手机扫描整版卡要人在向导第 5 步填行列；向导行列上限 8，超出静默丢弃。
- 起草器只读手册，流程写在角色本里的剧本会被起草成通用流程。

## 等用户回答
- 孽岛疑云的旧版本删不删；无文字插图放不放进平板。
