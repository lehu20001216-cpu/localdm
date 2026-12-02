# 0018 平板主力端改成 React Native（Expo），Flutter 退为备份；语音两条路并存

日期 2026-11-30。状态：已在代码里成立（`apps/tablet-rn/` 是主力端），本文是补记的现状说明，不是新决策。本文件不含剧本正文、卡面或真相。

## 背景
[ADR 0012](0012-tablet-native-flutter-app.md) 定的是「一套 Flutter 出 apk 和 ipa」。实际开发里 iPad 端的原生效果（看图器、玻璃模糊、分段控件、PencilKit、键盘快捷键）用 Flutter 自绘拿不到，评估记录在 `docs/preview/tablet-ui-20261128/t3-ios-learnings.md`；2026-11-28 起主力端实际换成了 React Native（Expo），Flutter 版本保留下来做出安卓包和网页备用版。

同时 [ADR 0007](0007-tablet-live-chat.md) 第 6 条「平板不做录音」也被推翻了：平板是原生 App，麦克风不再是浏览器限制。

这两件事都进了代码，没进 ADR，导致 `docs/user-guide.md` 与代码对不上（2026-11-30 发现并修正）。

## 现在的形态（以代码为准）
| 面 | 现状 | 位置 |
|---|---|---|
| 平板主力端 | Expo SDK 58 / React Native，iPad + 安卓同一套代码 | `apps/tablet-rn/` |
| 平板备份端 | Flutter：安卓包与网页版 `/app/` | `apps/tablet/` |
| 电脑服务端 | ASP.NET（`LocalDm.Tablet`），提供 `/tablet/*` 全部接口 | `src/LocalDm.Tablet/` |
| 旧网页外壳 | 已删除，`/` 由服务端 302 到 `/app/` | `TabletWebHost.cs` |

## 角色私聊（Batch P1-2，2026-12-01）
- RN 主力端在 Talk 页提供「私聊」面板。服务端只把公开手册、当前公开局面、当前角色本和该角色自己的私聊历史交给模型。
- `GET /tablet/whisper` 与 `POST /tablet/whisper` 按本局与认领角色读取、写入 `private_messages`。回复经现有 SSE 连接按设备及认领身份定向推送。
- 私聊不写电脑公屏消息或 DM 备忘，不触发电脑 TTS，也不占用公屏发言忙碌闸。Flutter 备用端尚无私聊面板。
- 要使用私聊，电脑与全部平板必须同步升级（`LESSONS.md` #46）；旧电脑端不支持私聊接口。

## 语音与听写：两条路并存（2026-11-30 查证）
1. **系统键盘自带听写**（iPad / 安卓都有）：任何 `TextInput` 里都能用，软件不写代码。这是 ADR 0007 原定方案。
2. **App 内录音 → 电脑识别**（2026-11-28 起，提交 `4cc4b37`）：平板录 PCM 16k 单声道，`POST /tablet/say/audio`，电脑用**本地离线模型**识别（`DictationRecognizer` + `DictationModelStore`），结果回填输入框。
   - 入口：平板输入条旁的麦克风键，设置项 `talkMode` 有「按住」与「点击开始/再点结束」两档。
   - 录音开始时先发 `POST /tablet/say/started`，携带当前对局、代次、角色身份、单调递增的 `recordingSeq` 和 `recordingId`；电脑只接受新序号，音频仍在松手后上传。序号也随 `/ended`、`/say` 和 `/say/audio` 发送，避免乱序请求清除新录音。
   - 服务端录音门禁租期为 70 秒，高于 RN 端 60 秒录音上限，断网时仍能自动过期。
   - 限制：单次 60 秒；最多 6 台平板同时识别（`TabletAudioAdmission.Capacity`，超了 429 + `Retry-After: 2`）；电脑没备好离线模型时 503。
   - 电脑自己的听写是另一条选择：`AppComposition.cs` 里在线引擎已配置就用 `OnlineDictationService`，否则用本地 `DictationService`。**平板音频固定走本地**，与电脑当前选哪个引擎无关——这是有意的（平板没有"在线模型已授权"的上下文），但两处选择逻辑分散在两处，改动时要同时看。
3. **没有做的**：iOS 26 的 App 内本机识别（`SpeechAnalyzer` / `SpeechTranscriber`）。参考实现只在外部项目（`docs/preview/tablet-ui-20261128/t3-ios-learnings.md` 第 9 条），我们自己的 `t3/ios-device-speech-transcription` 分支写了 Swift 但从未编译，且挂在 Flutter 备份端的 Runner 上。

边界与规则（与 ADR 0007 一致）：公屏发言先认领角色；主持忙时公屏发送键灰掉、不排队不打断；公屏单条最多 300 字（`TabletSpeechService.MaxLength`）；同一平板两次公屏发送至少隔 2 秒；推进类只到提案。私聊独立于公屏忙碌闸，单条最多 300 字。

## 其他随之作废或改变的
- **ADR 0008（平板界面镜像）不再按原样做**：它定的「推进/开局只能在电脑上操作」已被 [ADR 0017](0017-tablet-lobby-autonomy.md) 推翻（管理员平板可以选剧本、开局、推进）。镜像本身从未实现，`docs/user-guide.md` 里「镜像（开发中）」一段已删。
- **ADR 0012 的「网页端也用 Flutter」仍成立**：`/app/` 是 Flutter 网页版，作装不了原生 App 的备用。

## 后果
- 文档与代码必须一起改：改平板交互口径时，同一个提交里更新 ADR / `docs/user-guide.md` / `HANDOFF.md`。2026-11-30 之前就是因为只改代码，手册里还写着「平板不录音、只用系统键盘」。
- 两套平板端（RN 与 Flutter 备份）都要接同一套 `/tablet/*` 接口，改接口要同时跑 `npx jest`（`apps/tablet-rn`）与 `flutter test`（`apps/tablet`）；出包前的全量检查已包含两者。
- 真实 iPad 与安卓平板上的语音、常亮、翻页手感仍需真机验，通过前不能说功能完成。
