# HANDOFF · 2026-11-21 · 平板笔记/手势修复已出包，等今晚实战反馈后统一收尾

## 现在
- **已提交 `da37533`**（钩子全量 107 项 Flutter 测试通过，云端 iOS RunnerTests 通过）：
  - 修复平板笔记与手指操作排查出的全部 P0/P1（横屏 `UiKitView` 手势声明防单击被外层抢占、线索卡翻面清空旧面图防遮挡、原稿下载失败自动重试与断网重连恢复、原生就绪后撤掉底层占位图防重影、换角色保留 `sessionId` 且重置草稿、手册公开流程/真相独立 `PageReader`、全屏/双页撤销优先当前书写焦点页、原生手势防串扰、笔迹内存缓存 + 串行读盘防丢笔）。
  - 含上一轮图片页笔迹显示修复与线索卡正面预加载（768MB ImageCache）。
- **已出包**（PC 端沿用 16:55 本机安装包，无需重打）：
  - iPad：`artifacts/绘合·Paletale.ipa`（13.84 MB，基于 `da37533`）
  - Android：`artifacts/绘合·Paletale.apk`（72.1 MB，基于 `da37533`）
- **待真机实战验收**：12 项手势/笔迹清单与线索墙加载速度实测（`T1–T4`）。

## 今晚玩完后一起改（已记录，暂不动代码）
1. **平板偶发提示「和电脑断开了」**：
   - `apps/tablet/lib/data/app_state.dart`：`poll()` 容错次数为 0，单次 6s 超时或后台切回旧 keep-alive 失效即弹断线横幅 → 改为连续失败 2–3 次再弹横幅。
   - `apps/tablet/lib/screens/cards.dart`：`preloadCardFronts` 一次性并发拉取全部卡正面，挤占同 host 连接/带宽把 2s 心跳挤超时 → 改为每次限流并发 3–4 张分批预加载。
2. **本次排查留待后续的 P2/P3**：
   - P2-1：iPad 断网时超出前后 2 页的原稿未检查 `app.pageCached(p)`（`reader.dart:257-271`）。
   - P2-2：竖屏草稿面板拖动条宽度仅 16px，手指偏难抓（`scratchpad.dart:93`）。
   - P2-3：Android 双指极快轻捏（≤320ms 且 ≤18px）可能误触撤销（`android_ink.dart:587-596`）。
3. **遗留待确认**：
   - 平板清单是否要单独分出「真相」页（P2，现在 12 页都算手册）。
   - 专属卡授权代码已不触发，是否整块删掉。

## 先读
- `LESSONS.md` 末尾三条（Opacity 0 平台视图、线索缓存键、钩子挑测试的盲区）。
- `.agents/skills/prepare-script/SKILL.md`、`docs/prepare/script-preparation-workflow.md`（#2、#4 未做）。
