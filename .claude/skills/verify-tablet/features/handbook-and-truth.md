# 流程手册与真相复盘

玩家点击底部「手册」页签查看公开流程手册；当真相页数量大于 0 时，可在顶部通过「流程手册 / 真相复盘」分段控件切换阅读。

## Sub-features

- `manual-open`：从底部导航进入「手册」并显示页码（合成探针为 `1 / 2`）。
- `manual-truth-switch`：当 `truthUnlocked && truthPageCount > 0` 时顶部显示分段控件切换流程手册与真相复盘。

## How to get to it (user POV)

- 在主界面底部胶囊导航中点击「手册」。
- 若顶部分段控件出现，点击「流程手册」或「真相复盘」切换内容。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch` 与 `doctor`，并已完成选角进入主界面。

- **打开手册页签.** 点击 `getByText('手册', { exact: true })`。等待 `1 / 2` 可见，记录 `.local/verify/evidence/e2e/07-manual.png` 与 `.txt`。
- **驱动命令.** `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-e2e --feature manual`。

## Gotchas

- 独立合成探针模式（`SpikeTabletContent`）下 `TruthPageCount` 为 `0`，因此只显示 `1 / 2` 流程手册，不显示顶部的「流程手册 / 真相复盘」分段切换；该分段切换需在加载了带真相页的合成/展示数据（如 `App.tsx` 假数据）或桌面真包时出现。
- 根据项目规则，所有玩家任何时候均可打开完整流程手册与真相（含专属卡），无额外锁定门槛。
