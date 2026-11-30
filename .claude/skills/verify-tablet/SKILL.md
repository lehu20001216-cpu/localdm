---
name: verify-tablet
description: "驱动并验证 LocalDm iPad 平板端（apps/tablet-rn Web 导出版 + 独立平板服务端 LocalDm.Tablet），在 1180x820 横屏口径下走连接、选角、下载、角色本/开本、线索网格、手册流程并留存截图与无障碍快照证据。修改平板 UI、取图缓存、状态同步或对比参考图时使用。"
---

# 验证平板端（verify-tablet）

用真实无头浏览器（1180×820 iPad 横屏）驱动 `apps/tablet-rn` 网页导出版，配合独立启动的 `LocalDm.Tablet` 合成探针服务端与同源反向代理，采集操作前后截图与无障碍文本证据到 `.local/verify/evidence/`。

> **安全红线**：严禁设置 `LOCALDM_TABLET_PACKAGE` 加载真实剧本，严禁打印或截图 `%LOCALAPPDATA%\LocalDm\packages`、`stories/`、`.appdata/` 下的任何剧本原文、卡面或真相。所有验证只走合成探针角色（`合成角色 1`..`6`）或 `App.tsx` 的展示假数据（`?stage=...`）。

## Launch（启动）

从空白运行目录启动（若缺失则自动编译 `LocalDm.Tablet.dll` 并执行 `npx expo export -p web` 到 `.local/verify/tablet-web`）：

```powershell
node .claude/skills/verify-tablet/scripts/verify-tablet.mjs launch
```

- 加 `--rebuild` 可在改过平板前端或服务端后强制重编导出。
- 服务端默认不传 `LOCALDM_TABLET_PACKAGE`（`Program.cs` 自动进入 `SpikeTabletContent` 合成探针模式，每次新建临时内存/临时目录，不依赖既有数据目录）。
- **就绪判据**：`GET http://127.0.0.1:<tabletPort>/tablet/identify` 返回 `{"app":"localdm",...}` 且同源代理 `GET http://127.0.0.1:<proxyPort>/` 返回 HTTP 200；状态与 PID 写入 `.local/verify/runtime.json`。
- 启动时只开一个验证实例；已有实例未清理时会拒绝双开。

## Doctor（体检）

驱动前或发现异常时先跑只读体检：

```powershell
node .claude/skills/verify-tablet/scripts/verify-tablet.mjs doctor
```

核验内容：
1. `.local/verify/runtime.json` 记录的 `tabletPid` 与 `proxyPid` 均存活。
2. `/tablet/identify` 返回 `app: "localdm"`。
3. `/tablet/catalog` 返回 `storyState: "Ready"` 且角色名以 `合成角色` 开头（确认未误连真实剧本）。
4. 静态代理根路径 HTTP 200 可达。

## Drive（驱动）

统一走辅助脚本（使用仓库真实文本与无障碍名称，不用坐标盲点）：

```powershell
node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-e2e --feature all
node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase --case book
node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase --case admin
```

- `drive-e2e --feature` 可选 `all | connect | cards | manual | talk`；`drive-showcase --case` 可选 `lobby | download | book | admin`。
- 常用真实句柄：
  - 连接页地址框：`input[placeholder="192.168.1.101:5188"]`，按钮：`getByRole('button', { name: '连接' })`
  - 选角页：`今晚你坐哪一座`、`就选这一座`、`就是我`、`人物介绍 ›`（默认已选中第一个空闲角色，不必先点海报）
  - 大厅：`选定这本，开始选角` → 确认弹窗 `确认选定` / `取消`；右上 `getByText(/\d+\s*台平板/)`；空态 `电脑上还没有导入剧本`；非管理员 `等管理员选剧本`
  - 下载页：`先进去看，后台接着下`、`清理后重新检查`、`连着电脑看`、`都存好了`、`和电脑断开了`
  - 底栏导航：`角色本`、`线索`、`手册`、`对话`
  - 线索工具栏：`getByRole('button', { name: '网格总览' })`、`getByRole('button', { name: '横滑浏览' })`、`getByRole('button', { name: '搜索' })`
  - 对话输入框：`getByPlaceholder('对大家说…')`，回车发送（发送键/麦克风是无 aria 名称的图标按钮）
  - 管理员设备气泡：`getByLabel('管理平板权限')`（游戏顶栏）、`getByLabel('关闭平板列表')`、条目 `设为管理员` / `撤销`
  - 桌面摊开书本：`× 合上`（`accessibilityLabel="合上书本"`）
- **`getByLabel` vs `getByRole`**：RN Web 有些入口只渲染 `aria-label`、不带 `role="button"`（`管理平板权限`、`关闭平板列表`），用 `getByRole('button', { name })` 一定超时。
- 详见 [`features/README.md`](./features/README.md) 及各功能文档。

## Evidence（证据）

- 证据固定保存于 `.local/verify/evidence/`（已被 `.gitignore` 忽略，禁止提交 PNG/WEBM/MP4）：
  - `e2e/`：真实服务端路径的动作前/后 `.png` 截图 + `.txt`（`innerText` 与 `ariaSnapshot`）+ `summary.json`（`/tablet/*` 请求状态码统计与 `pageErrors`）。
  - `showcase-<case>/`：演示态页面的 `.png` 与 `.txt`。
- 证明标准：每条路径必须同时记录动作触发与结果状态，不可只截静态终态；所有真实服务端断言需核对无 `pageErrors`。`summary.json` 的 `consoleErrors` 已保留文本：探针模式下 `/tablet/join`、`/tablet/role/book`（未认领时）的 404 与取消的 HEAD 预取属预期噪声，不算回归。

## Cleanup（收尾）

只杀 `.local/verify/runtime.json` 中由本次 `launch` 启动的 `tabletPid` 和 `proxyPid`（禁止按进程名 `taskkill /IM`），并**保留 `.local/verify/evidence/`**：

```powershell
node .claude/skills/verify-tablet/scripts/verify-tablet.mjs cleanup
```

## Helpers（辅助脚本）

- [verify-tablet.mjs](./scripts/verify-tablet.mjs)：封装 `launch`、`doctor`、`drive-e2e`、`drive-showcase`、`cleanup`。依赖 `apps/pc-ui` 的 `@playwright/test` 与 `D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe`。
- 可复用已有比对脚本：[`scripts/compare-1130.mjs`](../../../scripts/compare-1130.mjs) 与 [`scripts/compare-stitch.py`](../../../scripts/compare-stitch.py)（用于与参考图并排拼图，同样在 1180×820 下截图录屏）。

## Limitations & iPad-only paths（限制与仅真机路径）

1. **跨域与代理限制**：`LocalDm.Tablet` 服务端未开启 CORS（无 `Access-Control-Allow-Origin`），且内置静态 `/app/` 挂载的是旧 Flutter 版而非 `tablet-rn`。直接从独立静态端口连接会被浏览器拦截 preflight 请求，因此本技能通过同源 HTTP 反向代理 `/tablet/*` 到 `LocalDm.Tablet` 来跑通真实接口；生产环境原生 iPad App 无跨域限制。
2. **选本大厅（`LobbyScreen`）与授权动作不可连独立服务端**：独立启动 `LocalDm.Tablet.dll` 时 `administration` 为 `null`（`TabletWebHost.cs:602` 只在 `administration != null` 时映射），`/tablet/packages`、`/tablet/join`、`/tablet/administration` 返回 404，且 `storyState` 恒为 `Ready`，不会停留在 `waitingStory`。电脑上只能通过 `?stage=waitingStory&lobby=1&admin=1` 假数据驱动大厅、「选定这本→确认选定」弹层与设备气泡；真实选本切局、多管理员授权/撤销需配合桌面端 `LocalDm.App` 或在 iPad 上验证（授权状态机另有 `verify-tablet-admins` 的 TLA+ 检查）。
3. **离线下载缓存（`DownloadScreen`）Web 退化与一跳即过**：网页端 `Platform.OS === 'web'` 时 `getAvailableDiskSpace()` 固定返回 `null`、`createReaderCacheStorage()` 使用 `MemoryReaderCacheStorage`（不落盘），且合成探针图极小（瞬间完成）；`cache.complete` 后 `DownloadScreen.tsx:91-95` 还有 1 秒自动跳过。所以真实路径要抢拍（脚本已用 2.5 秒窗口），四态展示页也要在 250ms 内截，别用 `networkidle` 后固定等待。真实磁盘配额校验、断点续传与断网持久化只能在 iPad 真机验证。
4. **桌面摊开书本（`BookView`）入口**：`ReaderScreen` 进入 `BookView` 仅绑定双指捏合手势（`Gesture.Pinch` `scale < 0.85`），无鼠标点击按钮，且合成角色本共 3 页（默认已拆封 0 页时不可直接翻跨）。桌面端用 `?stage=inGame&section=book&book=1&opened=5&page=4` 或 `__tabletBookDebug.enter()` 测翻页/合上；真实捏合进出、圆点拖动震动反馈只在 iPad 真机验证。
5. **仅 iPad 真机可验证的能力**：相机扫二维码、Apple Pencil `PKCanvasView` 与工具盘、`T3NativeImageViewer` 渐进解码全屏看图、iOS 26 原生液态玻璃 `GlassView`、按住说话麦克风真实录音上传、Expo 导出角色本 PDF 分享。
