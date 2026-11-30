# 离线下载缓存页

玩家认领角色后在具备 `sessionId` 且本地未启用跳过时进入下载页，把角色本、流程手册、真相复盘与线索卡预先存到平板，支持「先进去看，后台接着下」、空间不足提醒与断线重试。

## Sub-features

- `download-running`：显示总百分比、MB 进度、粗档剩余时间、四类分项与主按钮「先进去看，后台接着下」。
- `download-space`：iPad 剩余空间不足时显示「平板空间不够」及「清理后重新检查」「连着电脑看」。
- `download-done`：全部存好后显示「都存好了」与四类对勾。
- `download-offline`：断连后显示「和电脑断开了」「重试」「先看已存的」。

## How to get to it (user POV)

- 真实设备认领角色并完成第一次 `/tablet/catalog` 与 `/tablet/role/book` 同步后自动进入下载页；可点击「先进去看，后台接着下」立即进入阅读。
- 网页展示态通过 URL 参数 `?stage=inGame&download=running|space|done|offline&theme=dark` 进入。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch` 启动本地静态代理服务。

- **真服务端路径（时序敏感）.** `drive-e2e` 认领后立即用 2.5 秒窗口抢拍 `把剧本存到这台平板` 或 `先进去看，后台接着下`，命中就存 `03-download.png/.txt`；没命中会打印 `verified-unreachable` 提示。网页端内存缓存 + 合成小图几乎瞬间下完，`DownloadScreen.tsx:91-95` 在 `cache.complete` 后还有 1 秒 `skipDownload()` 自动跳走，**不要用固定 `waitForTimeout` 再查可见性**（那就是旧脚本为何几轮都没拍到下载页）。
- **驱动四态演示.** 运行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase --case download`。依次加载 `running`、`space`、`done`、`offline` 四个查询参数并保存 `download-<mode>.png` 与 `.txt` 到 `.local/verify/evidence/showcase-download/`。四态必须用 `waitUntil: 'domcontentloaded'` + 250ms 内截图：`done` 态同样会在 1 秒后自动跳进主壳，用 `networkidle` 拍到的会是 `2 / 15` 的角色本而不是「都存好了」。

## Gotchas

- 网页端 `Platform.OS === 'web'` 下 `getAvailableDiskSpace()` 固定返回 `null`，`createReaderCacheStorage()` 退化为 `MemoryReaderCacheStorage`（刷新即失，不写磁盘）；且合成探针图片极小，往往在下次轮询窗口内瞬间完成而一闪而过。
- 四态证据自查口径：`running` 要有百分比与 `还要不到 X 分钟`；`space` 要有 `这本剧本需要 84 MB，平板只剩 38 MB 可用。`；`done` 要有 `都存好了`（**不是**角色本页码）；`offline` 要有 `和电脑断开了` 与 `连上后自动接着下`。任何一态拍到主壳就说明抢拍晚了，要重跑而不是接受。
- 真实 `ExpoFileReaderCacheStorage` 落盘校验、大剧本包空间不足拦阻与断网后离线阅读，只能在 iPad 真机上验证。
