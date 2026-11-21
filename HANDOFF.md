# HANDOFF · 2026-11-21 · 修平板笔迹/线索加载，等用户批准提交并重打 IPA/APK

## 现在
- **工作区有未提交改动，等用户批准**（提交前必须用户说可以，见项目 CLAUDE.md）：
  - `apps/tablet/lib/data/pencil_kit.dart`：去掉「原生就绪前 Opacity 0」，图片页原生画布始终叠在占位图上（修 iPad 图片页写不了字、单击不放大）。
  - `apps/tablet/lib/screens/cards.dart`、`shell.dart`、`main.dart`：卡墙/详情/全屏共用 `cardFace()`；外壳一进游戏 `preloadCardFronts`；ImageCache 768MB。
  - `apps/tablet/test/ipad_native_parity_test.dart`：新测试「还没点开线索页时全部卡正面已预加载」。
- 已验证：flutter analyze 0 问题；`ipad_native_parity_test`、`batch1_bugs_test`、`pencil_kit_scratchpad_test` 35 个通过。
- 未验证：真 iPad 上写字、单击放大、线索墙加载速度；原生端 URLSession 下载原稿图是否失败（推测 ATS/网络，未核实）。
- PC：16:55 安装包已装本机（含专属卡全开、无旧存档提示/续局卡）；四本剧本发布版核验状态码全 200。《瑾园孤花》新包 `pkg-3df701d96854`。

## 下一步
1. 用户批准后：`git add` 上述 5 个文件并提交（钩子只跑相关 Flutter 测试）。
2. 打 IPA：`pwsh -File scripts/build-ipa-remote.ps1`（推 xburner23412/localdm-ipa，拉回 `artifacts/ipa/`），复制成 `artifacts/绘合·Paletale.ipa`；打 APK：`pwsh apps/tablet/tool/flutter.ps1 build apk --release` 后复制成 `artifacts/绘合·Paletale.apk`。
3. 用户要先做一轮「笔记与手指操作」潜在问题排查：提示词见上一会话 `/deepen` 输出（审查 `pencil_kit.dart`、`PencilCanvasPlugin.swift`、`reader.dart`、`cards.dart`、`scratchpad.dart`、`android_ink.dart` 的手势与笔迹链路，真机清单验收）。

## 先读
- `LESSONS.md` 末尾三条（Opacity 0 平台视图、线索缓存键、钩子挑测试的盲区）。
- `.agents/skills/prepare-script/SKILL.md`、`docs/prepare/script-preparation-workflow.md`（#2、#4 未做）。
- 提交：`cefbb22`…`8336692`（导入命令、skill、专属卡全开、删旧存档提示、钩子只跑相关测试）。

## 等用户回答
- 是否批准提交上面 5 个文件并重打 IPA/APK。
- 平板清单是否要单独分出「真相」页（P2，现在 12 页都算手册）。
- 专属卡授权代码已不触发，是否整块删掉。
