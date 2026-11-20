# HANDOFF · 2026-11-14 · 明天 6 人玩 K16：剧本已修好，差 iPad 实测

## 现在
- K16-血色唐人街 只剩新包 `pkg-dfd15543140c-1`：11 个环节，两轮搜证分别挂「盛昌公寓」和「地图 + 东逛逛 + 西逛逛」；平板 50 张卡（49 张整版切出的单卡，列表显示卡背标签，翻面看线索）。旧包已移进回收站，备份在 `%LOCALAPPDATA%\LocalDm\backup-k16-20261114\`。
- 已验证：规则引擎用真包从开局走到揭晓，没有报错；平板清单资产齐、哈希对；main 已包含起草流程给环节挂材料（`a3864d5`）、`card-sheets.json` 切整版卡（`7187ae4`）、PC「灯下」界面优化（`22a5258`）与 Flutter 网页端后备（`/app/`），已通过全量测试并推送远端。
- 未验证：真 iPad 上切卡显示与翻面；AI 主持按新环节说话、开场白；第二个软件实例为什么一开就退（推测是平板端口被占）。
- 平板 App 11-13 以来修复（`1baffe9`、`3865eff` 等）也还没上真机。
- 11-14 网页端已换成 Flutter 编译的网页版（`/app/`），随发布包打进 `wwwroot/app`。
- 11-16 PC 界面整体重构为「夜读」（ADR 0014）：宋体标题、新配色、环节面板与主持台重排；91 个界面测试全过。没在真软件里点过，长对话（几百条）滚动是否卡没测。
- 11-18 打包入口：只打 PC 包不弹窗用 `packaging/windows/Publish.ps1`；`kyrieove` 的 GitHub Actions API 被限，云端打 IPA 改跑 `scripts/build-ipa-remote.ps1`（经 `xburner23412/localdm-ipa` 私有镜像出包到 `artifacts/ipa/<日期>/`）。

## 下一步
1. 关掉旧代码的软件实例，用 `scripts\start-local-test.ps1` 重新发布并打开；剧本库里应只有一本 K16，卡片显示 50 张卡。
2. 用 iloader 装 `artifacts/ipa/20261114/localdm-tablet-unsigned.ipa`，认领一个没人玩的角色，翻一张盛昌公寓卡的正反面。用户可能是玩家，最好由不玩的人做。
3. 11-15 已实玩一局，9 条问题记在 `docs/playtest/2026-11-15-k16-six-player-issues.md`，交给 Antigravity + ChatGPT（chatgpt-review）处理。

## 先读
- `LESSONS.md` 末尾 3 条（旧实例覆盖平板清单、手册里没有流程）。
- `src/LocalDm.Infrastructure/Import/PdfCardSheet.cs`：整版卡的版式靠手写 `%LOCALAPPDATA%\LocalDm\assets\card-sheets.json`。
- `docs/decisions/0012-tablet-native-flutter-app.md`（草案）、`0013-pc-ui-dengxia.md`、`0014-pc-ui-yedu.md`（取代 0013 的视觉部分）。

## 已知缺口
- 起草器只读组织者手册：流程写在角色本里的剧本会被编出流程（K16 是手工改的）。
- 整版卡没有向导确认界面；抽卡靠自觉，平板不限制谁看哪张。
- Wi-Fi AP 隔离时连不上（移动热点未验证）。

## 等用户回答
- 孽岛疑云 3 个版本要不要也只留最新的？
- 「无文字插图」要不要进平板原稿；接口版本号与配对令牌；投票上不上平板；平板播语音；认领是否跨重启保留。
