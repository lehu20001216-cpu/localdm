# 平板管理员与设备列表（DevicesPopover）

管理员在平板端能看到本局所有已连平板，并把管理员权限授予或撤销给别的平板（多管理员并存）。同一个气泡有两个入口：选本大厅右上角的「N 台平板」和游戏顶栏的「管理员」按钮。

## Sub-features

- `devices-popover-lobby`：大厅右上「N 台平板」气泡，显示设备名、角色名或「还没选角色」、在线/离线、「本机 · 管理员」标记。
- `devices-popover-shell`：游戏内顶栏「管理员」按钮打开同一个气泡（位置在大厅左上/游戏左上，`anchor` 不同）。
- `devices-admin-grant`：管理员点某台平板的「设为管理员」授予权限，已是管理员的显示「撤销」。
- `devices-offline-grayed`：离线设备置灰、显示「离线」，不显示授权按钮。

## How to get to it (user POV)

- 选本大厅：右上「N 台平板」→ 气泡。
- 游戏内：顶上「管理员」胶囊按钮（仅 `isAdmin` 时出现）→ 同一个气泡。
- 只有管理员看得到授权按钮；非管理员看到的是「仅管理员可调整」。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch` 与 `doctor`（展示态不需要服务端，但需要静态代理端口）。

- **大厅气泡.** `drive-showcase --case lobby`：访问 `?stage=waitingStory&lobby=1&admin=1&theme=dark`，点 `getByText(/\d+\s*台平板/).first()`，留证 `lobby-devices.png/.txt`。证据里应同时出现 `可协同控场`、`设为管理员`、`撤销`、`离线`。
- **游戏内气泡.** `drive-showcase --case admin`：访问 `?stage=inGame&section=cards&admin=1&theme=dark`，点 `getByLabel('管理平板权限')`，留证 `shell-admin-devices.png/.txt`。
- **关掉气泡.** 点 `getByLabel('关闭平板列表')`（遮罩层），或再点一次入口按钮。

## Gotchas

- RN Web 把 `accessibilityLabel` 渲染成 `aria-label` 但**不给 `role="button"`**：`getByRole('button', { name: '管理平板权限' })` 一定超时，必须用 `getByLabel(...)`。大厅那处同理，所以用可见文本 `N 台平板` 点击。
- 独立启动的合成探针服务端 `administration == null`，`/tablet/join`、`/tablet/packages`、`/tablet/administration` 全部 404（`TabletWebHost.cs:602` 只在 `administration != null` 时挂管理接口）。因此**真实的授权/撤销动作（`grant-admin` / `revoke-admin`）在探针模式下不可验证**，只能用 `?admin=1` 展示态核对界面与按钮，动作结果要么靠 `App.tsx` 的假 `api.post`（返回「演示操作已执行」），要么在桌面端 + 真机验证。
- 同一份地图里的授权状态机有形式化检查技能 `verify-tablet-admins`（TLA+），改授权逻辑时两处一起跑。
