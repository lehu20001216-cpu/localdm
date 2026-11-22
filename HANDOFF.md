# HANDOFF · 2026-11-22 · 断线已修并出包；下一步按新流程写快速更新脚本

## 现在
- 已验证（提交 `53a4ad6`、`5a868e8`，本机 main 比 origin 领先，未推送）：
  - 平板断线根因修好：取卡图读盘移出全局锁 + 整组校验缓存。6 台压测心跳 p99 10.3 s → 53 ms（`scripts/tablet-load/`）。
  - 平板连上电脑就把线索卡存到本地（顶部「准备线索卡 n/m」），断线提示说明原因。
  - 三个包都基于 `5a868e8`：`artifacts/LocalDm-Setup-x64.exe`、`artifacts/绘合·Paletale.ipa`、`artifacts/绘合·Paletale.apk`。电脑和 6 台平板必须一起换。
- 未验证：真机下载速度、实战是否还断、断 Wi-Fi 后多久恢复；推测心跳经 WPF Dispatcher 在电脑界面忙时也会拖慢（未量）。
- 用户设备：5 台 iPad + 1 台 vivo pad。

## 下一步
1. ~~按 `docs/decisions/0016-dev-workflow-fast-loop.md` 写 `scripts/dev-deploy.ps1`、`scripts/android-install.ps1`、`scripts/pregame-check.ps1`，并改 `scripts/check.ps1` 去掉 >15 退回全量单测~~ → **已完成**，并已沉淀为 `/dm-optimize` skill（`.agents/skills/dm-optimize/SKILL.md`）。
   - 已实测：`dev-deploy.ps1`（52.2 秒，退出码 0，锁文件自动还原）、`pregame-check.ps1`（6 台模拟 10 秒：心跳 p50 3ms / p99 937ms / 失败 0/30，卡图 600/600，退出码 0）。
   - 未实测：`android-install.ps1` 真机无线安装（当前未连 vivo pad）、`dev-deploy.ps1 -Rollback` 回滚分支。
2. 下次可直接用 `/dm-optimize` 处理下面旧遗留或新需求。
3. 核对 0016 里的验收标准草案（目前电脑端快速更新 52.2 秒，已满足 ≤2 分钟）。

## 先读
- `docs/decisions/0016-dev-workflow-fast-loop.md`
- `LESSONS.md` 末尾（锁内读盘、协议字段新旧混用、Git Bash 改写 `/app/`）
- `CODING_STANDARDS.md` 第 4 条

## 旧遗留（11-21，未做）
- P2：iPad 断网时超出前后 2 页的原稿未查 `app.pageCached(p)`（`reader.dart` PageReader）；竖屏草稿拖动条只有 16px（`scratchpad.dart`）；Android 双指极快轻捏可能误触撤销（`android_ink.dart`）。
- 待确认：平板清单是否单独分出「真相」页；专属卡授权代码已不触发，是否整块删掉。
