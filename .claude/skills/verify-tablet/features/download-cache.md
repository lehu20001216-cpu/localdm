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

- **真服务端尝试说明.** 执行 `drive-e2e` 认领角色后脚本会自动检测是否出现 `先进去看，后台接着下`；若出现则先截图 `03-download.png` 再点击跳过。
- **驱动四态演示.** 运行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase --case download`。依次加载 `running`、`space`、`done`、`offline` 四个查询参数并保存 `download-<mode>.png` 与 `.txt` 到 `.local/verify/evidence/showcase-download/`。

## Gotchas

- 网页端 `Platform.OS === 'web'` 下 `getAvailableDiskSpace()` 固定返回 `null`，`createReaderCacheStorage()` 退化为 `MemoryReaderCacheStorage`（刷新即失，不写磁盘）；且合成探针图片极小，往往在下次轮询窗口内瞬间完成而一闪而过。
- 真实 `ExpoFileReaderCacheStorage` 落盘校验、大剧本包空间不足拦阻与断网后离线阅读，只能在 iPad 真机上验证。
