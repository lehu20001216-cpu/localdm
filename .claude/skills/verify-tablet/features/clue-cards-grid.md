# 线索墙与网格总览

玩家在「线索」页签查看全部已发放线索卡，支持按分组过滤、关键字搜索、横滑海报墙与「网格总览」切换、标记已看过与 3D 翻面。

## Sub-features

- `cards-wall`：横滑海报墙展示当前可用线索卡与「未看过 X · 已看过 Y」统计。
- `cards-grid`：点击工具栏「网格总览」按钮切为多列网格缩略图并显示「新」徽章。
- `cards-group-filter`：按分组胶囊（如 `全部 6`、`地点 4`、`回忆 2`）过滤可见卡片。

## How to get to it (user POV)

- 点击底部液态玻璃胶囊导航的「线索」进入线索墙。
- 点击右上工具栏里的分段图标按钮（搜索 / 横滑浏览 / 网格总览）切换浏览形态。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch` 与 `doctor`，并已完成选角进入主界面。

- **切换到线索墙.** 点击 `getByText('线索', { exact: true })`。等待 `未看过 6` 可见，记录 `05-cards-wall.png` 与 `.txt`（可见 `全部 6`、`地点 4`、`回忆 2`）。
- **切换到网格总览.** 点击 `getByRole('button', { name: '网格总览' })`。等待网格渲染稳定后记录 `06-cards-grid.png` 与 `.txt`。
- **驱动命令.** `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-e2e --feature cards`。

## Gotchas

- 工具栏按钮依赖精确的 `accessibilityLabel`：`搜索`、`横滑浏览`、`网格总览`、`收起搜索`；不要用坐标点击图标。
- 在横滑海报墙切换为网格总览时，布局偏好会写入本地存储（`localdm.cardLayout`）；同上下文再次进入会保持上次视图。
- 网格密度双指捏合（4~8 列）仅在真机多指触摸下可用。
