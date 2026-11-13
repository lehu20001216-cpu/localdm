# HANDOFF · 2026-11-13 · 平板真机测试第一轮：修了两个阅读 bug 和 7 项审查问题，等新 ipa 回测

## 现在
- 已验证：iPad Air 4 真机上「装 ipa → 扫码连电脑 → 认领角色」通过（第一次上真机）。
- 已改、**没上真机**：
  - `d76014d` 单页全屏可左右滑页；横屏翻页收起控件后，左上角菜单按钮能调回导航栏（用户在 iPad 上撞到：全屏滑不动、左栏调不出来，只能重启 App）。
  - `77ec95d` sol 整仓审查 7 项：平板阅读设置取值与电脑端一致（行距 1.75/1.95/2.2，字号 16–26）；目录接口新增 `mine`，认领归属按本设备核对；文字版记住位置（按占全文万分比）；导入中「回到导入」可点且不清向导；重新整理流程恢复分组类别（`ScriptLayering.GroupKinds`）；起草请求响应取消；剧本库同版本按包文件写入时间选最新。
- 测试：flutter 27 项、.NET 485 + 68 项全过（6 项是授权跳过的语音用例）。
- 新 ipa：已推送 main，GitHub 工作流 run `43389610250` 构建成功，已下载到 `artifacts/ipa/20261113/localdm-tablet-unsigned.ipa`（13.7 MB，含上面两个提交；`artifacts/` 被 git 忽略）。

## 下一步
1. 用 iloader 把上面那个 ipa 装到 iPad（旧包在 `artifacts/ipa/localdm-tablet-ipa/`，别搞混）。
2. 真机回测清单：单页全屏左右滑、横屏收起后点左上角调回、公开对话页发言条（电脑端收到、主持有回应）、电脑「重新开始本局」后平板退回选角页、文字版读到中段后重开 App、阅读设置选「紧/松」后重开。
3. 回测发现的问题记在这里，不要靠记忆。

## 没提交的东西（不是本轮的，别误提交）
- `src/LocalDm.Tablet/packages.lock.json`（会话前就有）、`docs/preview/tablet-app-20261025/`、`logo.png`。
- `scripts/sim-ipad.mjs`：Chrome 触摸模拟平板网页版的脚本，用户 11-13 叫停（「还是用 iPad 验证」），未跑完，可直接删。

## 已知缺口
- 发言条只在「公开对话」页；10-23 设计要求看角色本和线索卡时也能发言，App 里没做。
- 没有自动测试：重开局清对话、MinerU 取消杀进程、备用 OCR 走 PATH、平板换电脑丢弃旧轮询。
- 网页版 `apps/tablet/build/web` 没打进发布包，现在只在源码目录里找。
- Wi-Fi 有 AP 隔离时平板连不上电脑，可试 Windows「移动热点」，未验证。

## 先读
- 环境结论：Windows 没有 iOS 模拟器，未签名 ipa 电脑上跑不了；Claude 桌面的 iOS Simulator 窗格只支持 macOS；`.tools/playwright-browsers` 里没有 WebKit，Android SDK 没装 emulator。所以平板功能以 iPad 真机验证为准。
- `docs/decisions/0012-tablet-native-flutter-app.md`（草案，未提交）、`0013-pc-ui-dengxia.md`
- 出 ipa 的流程：`.github/workflows/tablet-ipa.yml`，改 `apps/tablet/**` 并推送 main 即触发。
- `LESSONS.md` 末尾

## 等用户回答
- sol 审查第 8 条：确认为「无文字插图」的文件现在不进平板原稿（向导文案写明「不进包」）。要进的话得给它造占位段落，会改包格式。要不要做？
- 仍未答：接口版本号与配对令牌；投票上不上平板；平板播语音；网页端是否长期保留；电脑重启后认领是否持久化。
