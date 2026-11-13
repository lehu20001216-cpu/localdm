# HANDOFF · 2026-11-13 · 平板真机第一轮之后：审查修了 3 个 P2，等推送出新 ipa 回测

## 现在
- 已验证：iPad Air 4 真机上「装 ipa → 扫码连电脑 → 认领角色」通过。
- 本轮本地提交、**没推送、没上真机**（审查后修的）：
  - 竖屏阅读页从左右 18% 边缘起手滑动翻不了页 → 边缘点按区改用 Listener，滑动和按住拆封都能穿过去，轻点照样立即翻页（`reader.dart`）。
  - 认领请求成功但取角色本断网时，自己的角色在选角页带锁点不动 → `claim()` 接住异常并给原因；电脑记着是本设备的角色在选角页可再点（`AppState.ownsOrFree`）。
  - 主持说过一次话后，停在公开对话页一直出帧 → 动画只在朗读时转（`talk.dart`）。
  - 删掉只有调试面板能到的仿 iOS 本地网络弹窗页；扫码后第一次问到电脑前不再显示「已连上」；电脑日志里 App 设备号不再只剩 2 位。
  - 新增 `apps/tablet/test/poll_test.dart`：用模拟电脑测轮询状态机（等剧本、重开 App 回阅读页、电脑释放角色、重新开局、认领半路断网）。
- 之前两个提交 `d76014d`、`77ec95d` 也还没上真机，内容见各自提交信息。
- 测试：flutter 34 项全过；本轮 .NET 只改了日志截取，提交前 hook 会跑两套测试。

## 下一步
1. 用 iloader 把 `artifacts/ipa/20261113b/localdm-tablet-ipa/localdm-tablet-unsigned.ipa` 装到 iPad（run `43393010966` 构建，含 `1baffe9`；`artifacts/ipa/20261113/` 那个是旧的）。
2. 真机回测清单：普通阅读页从右边缘往左滑能翻页；边缘轻点翻页不顺带收起或打开全屏；单页全屏左右滑；横屏收起后点左上角调回；公开对话页发言（电脑收到、主持有回应）；电脑「重新开始本局」后平板退回选角页；文字版读到中段后重开 App；阅读设置选「紧/松」后重开。
3. 回测发现的问题记在这里，不要靠记忆。

## 没提交的东西（不是本轮的，别误提交）
- `src/LocalDm.Tablet/packages.lock.json`、`docs/preview/tablet-app-20261025/`、`logo.png`。
- `scripts/sim-ipad.mjs`：用户 11-13 叫停的 Chrome 触摸模拟脚本，可直接删。

## 已知缺口
- 发言条只在「公开对话」页；10-23 设计要求看角色本和线索卡时也能发言，没做。
- 没有自动测试：MinerU 取消杀进程、备用 OCR 走 PATH、平板换电脑丢弃旧轮询。
- Blazor 网页端（`src/LocalDm.Tablet/Pages/*.razor`、`wwwroot/*.js`）这次审查没看。
- 网页版 `apps/tablet/build/web` 没打进发布包。Wi-Fi 有 AP 隔离时平板连不上，可试 Windows「移动热点」，未验证。

## 先读
- 环境结论：Windows 没有 iOS 模拟器，平板功能以 iPad 真机验证为准。
- `docs/decisions/0012-tablet-native-flutter-app.md`（草案，未提交）、`0013-pc-ui-dengxia.md`；`LESSONS.md` 末尾。

## 等用户回答
- 确认为「无文字插图」的文件现在不进平板原稿；要进得给它造占位段落，会改包格式。要不要做？
- 仍未答：接口版本号与配对令牌；投票上不上平板；平板播语音；网页端是否长期保留；电脑重启后认领是否持久化。
