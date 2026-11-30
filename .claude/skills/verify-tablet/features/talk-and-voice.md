# 对话（聊天与按住说话）

游戏内「对话」页签：看公开消息流（我 / 主持人 / 其他玩家），输入文字发给主持，或按住麦克风说话转文字。合成探针模式自带一段合成对话，不需要真实剧本。

## Sub-features

- `talk-feed`：消息流显示公开对话（探针模式预置两句合成问答）。
- `talk-send`：底部输入框（占位文本 `对大家说…`，管理员全体发言时是 `以「全体」身份对大家说…`）输入后按回车发送；主持回应期间输入框被锁为 `主持正在回应…`。
- `talk-voice`：输入框右侧麦克风按住说话（按住录音、松开识别），识别结果插入输入框，可点 `撤回` 撤销。
- `talk-all-hands`：管理员 + 全体模式时输入框占位变成 `以「全体」身份对大家说…`。

## How to get to it (user POV)

- 主界面底部胶囊导航点「对话」。
- 输入文字后按回车（发送键是纯图标按钮，没有 aria 名称）。
- 按住麦克风说话，松开后识别结果进输入框；再按回车发出。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch` 与 `doctor`，`drive-e2e --feature all` 已经完成选角进入主界面。

- **打开对话页.** 点 `getByText('对话', { exact: true })`，留证 `.local/verify/evidence/e2e/08-talk.png/.txt`。探针模式下证据里应看到 `主持人`、`我` 与合成那两句，以及 `textbox "对大家说…"`。
- **发言（手工）.**
  ```js
  await page.getByPlaceholder('对大家说…').fill('合成测试消息');
  await page.getByPlaceholder('对大家说…').press('Enter');
  ```
  发送键和麦克风都是无 `aria-label` 的图标 Pressable，**不要用坐标点**；回车是唯一稳定的免坐标入口。
- 该页没有 `drive-e2e --feature talk` 之外的自动断言：发送后的主持回应依赖 `SpikeTabletSpeech` 的固定应答，暂未纳入自动驱动。

## Gotchas

- `--feature talk` 只切到页签并截图，不发送消息；`--feature all` 同样只截 `08-talk`。
- 按住说话依赖 `SpikeTabletSpeech`，网页端没有真实录音设备路径：`上屏`/录音失败提示（如「连上主持电脑并认领角色后可使用按住说话」「请按住麦克风，看到录音提示后再说话」）属于预期；真实录音与上传只能在 iPad 真机验证。
- 会议模式下的「全体」发言开关（`以「全体」身份对大家说…`）只在 `isAdmin && speakerAll` 时出现，展示态可用 `?stage=inGame&section=talk&admin=1` 观察。
