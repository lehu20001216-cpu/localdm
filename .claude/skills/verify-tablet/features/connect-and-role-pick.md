# 连接、选角与选本大厅

玩家打开平板后在连接页输入电脑局域网地址（网页版填同源代理地址），连接成功进入海报墙选角页并认领座位；若主机未打开剧本且开启管理权限则进入选本大厅。

## Sub-features

- `connect-address`：手动输入地址并点击「连接」，进入等待或选角页。
- `role-pick-claim`：浏览「今晚你坐哪一座」海报墙，点击「就选这一座」→「就是我」认领合成角色。
- `lobby-showcase`：在管理员未开本大厅态下浏览剧本封面拼贴与已连平板气泡（仅展示态）。

## How to get to it (user POV)

- 启动 App 默认进入连接页「连上主持电脑」，右侧输入地址点「连接」。
- 连上处于 `Ready` 状态的 `LocalDm.Tablet` 后自动进入「今晚你坐哪一座」选角页。
- 若由桌面端主持且 `storyState == None`，进入大厅「选本」页；网页端通过 `?stage=waitingStory&lobby=1&admin=1` 直达。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch` 与 `doctor`，`runtime.json` 就绪且服务端角色为 `合成角色 1`..`6`。

- **填写地址并连接.** 定位 `input[placeholder="192.168.1.101:5188"]` 填入 `127.0.0.1:<proxyPort>`，点击 `getByRole('button', { name: '连接' })`。页面切换为「今晚你坐哪一座」且可见 `合成角色 1` 卡片（`02-role-pick.png` / `.txt`）。
- **确认认领座位.** 点击文本 `就选这一座`，在弹窗中点击 `就是我`。页面进入游戏主壳，左上角显示 `1` 与 `合成角色 1`，底部可见 `1 / 3`（`04-reader-role.png` / `.txt`）。
- **端到端命令.** 运行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-e2e --feature connect` 或 `all`。
- **大厅展示态（可选）.** 运行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase --case lobby`，访问 `?stage=waitingStory&lobby=1&admin=1&theme=dark` 并点击 `\d+\s*台平板` 弹出设备气泡，留证于 `.local/verify/evidence/showcase-lobby/`。

## Gotchas

- 网页端直接连 `LocalDm.Tablet` 端口会因服务端未返回 CORS 头而被浏览器拦截（`Access-Control-Allow-Origin` 缺失），必须填同源代理端口 `rt.proxyPort`。
- 独立启动 `LocalDm.Tablet.dll` 不挂载管理接口（`/tablet/packages` 返回 404）且 `storyState` 恒为 `Ready`，因此真实大厅选剧本开局只能在桌面端+真机环境验证，不可用独立服务端替代。
- 每个设备编号会持久化在浏览器存储中；同一会话重复认领同一角色会直接进入角色本，如需重新测选角须新开无痕 `browser.newContext()` 或先释放角色。
