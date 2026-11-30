# 平板端验证功能地图（verify-tablet）

本目录是验证 `apps/tablet-rn` 用户可见行为的唯一事实来源。动手验证前先读本索引，再按对应功能文档驱动并留证。

## Baseline preconditions（基线前置条件）

- 由 `verify-tablet.mjs launch` 启动独立的合成探针服务端与同源 Web 代理（不设置 `LOCALDM_TABLET_PACKAGE`，严禁接触真实剧本）。
- 视口固定为 iPad 横屏 `1180×820`（`deviceScaleFactor: 1`）。
- 驱动前先执行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs doctor`，确认返回 `ok: true` 且角色名为 `合成角色`。
- 禁止连接非本次 `launch` 启动的桌面端实例。

## Driving conventions（驱动约定）

- 优先使用页面真实文本与 ARIA 名称（如 `getByRole('button', { name: '连接' })`、`getByRole('button', { name: '网格总览' })`），避免依赖坐标。
- React Native Web 有些入口只把 `accessibilityLabel` 渲染成 `aria-label`、**没有 `role="button"`**（如 `管理平板权限`、`关闭平板列表`）：这些用 `getByLabel(...)`，`getByRole('button', ...)` 会超时。
- 涉及真实接口的路径通过同源代理执行；独立服务端缺失的形态（如大厅、下载 4 态、捏合开本、多管理员授权）按各功能文档说明使用 `?stage=...` 展示态，并在报告中如实区分「真服务端实测」与「展示假数据」。
- 收尾只执行 `cleanup`，严禁删除 `.local/verify/evidence/` 下的截图与快照。

## Proof and skip reporting（证据与跳过口径）

- 每项功能至少留存操作后截图（`.png`）与文本/无障碍快照（`.txt`），真服务端路径另存 `/tablet/*` 响应汇总（`summary.json`）。
- `summary.json` 里的 `consoleErrors` 会带上文本：探针模式下 `/tablet/join`、`/tablet/role/book`（未认领时）等 404 与取消的 HEAD 预取是预期噪声；只有 `pageErrors` 非空、或 `consoleErrors` 出现新文本才算回归。
- 无法在网页端触发的路径（如双指捏合进开本、真实磁盘配额校验、相机扫码、Apple Pencil）必须明确标为仅限 iPad 真机，不得用假数据替代后宣称真机路径已通过。

## Features（功能索引）

- [连接与选角（含大厅限制）](./connect-and-role-pick.md)：输入局域网地址连上真服务端、选座认领、角色介绍与选角确认；附大厅展示态（选定这本→确认选定、空态、非管理员静候）。
- [离线下载页](./download-cache.md)：真实 Web 内存缓存限制说明，以及 `running / space / done / offline` 四种展示态验证。
- [角色本阅读与桌面摊开书本](./role-book-and-spread.md)：三页壁纸舞台、页码显示与 `BookView` 双页翻动、轻点/滑动翻页、拖拽圆点、「× 合上」退出。
- [线索墙与网格总览](./clue-cards-grid.md)：线索未看/已看计数、分组胶囊、横滑浏览与「网格总览」切换。
- [流程手册与真相复盘](./handbook-and-truth.md)：切换到「手册」页签、核对 `1 / 2` 手册页数及分段切换限制。
- [对话（聊天与按住说话）](./talk-and-voice.md)：消息流、输入框回车发送、麦克风按住说话与「全体」发言占位。
- [平板管理员与设备列表](./admin-devices.md)：大厅「N 台平板」与游戏顶栏「管理员」共用设备气泡、设为管理员/撤销、离线置灰；附探针模式下授权动作不可测的限制。
