# REQ-0612 沙盒验证记录（p02 打不开页与 WPF 原生兜底窗口接入第三版界面）

## 改动摘要
- `apps/pc-ui/src/ProductionBoot.tsx`：失败态传入第三版 `Boot` 的 `error` 对象（标题固定「主持服务没起来」、展示真实原因并保留已存进度不受影响说明、不编造端口或占用进程名）；接入「重试」「打开日志文件夹」「复制错误信息」三个按钮；剪贴板不可用或写入报错时向上抛错，保证复制失败不改按钮文字；`<Boot>` 上加随状态和重试次数变化的 `key`，确保重试后再次失败按钮文字复位为「复制错误信息」。
- `apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/ProductionApp.tsx`：不再将连接失败异常吞为单一固定文案，整理真实错误详情传给 `ProductionBoot`。
- `apps/pc-ui/src/pc-shell-contract.ts`、`src/LocalDm.App/PcUi/PcIpcGuard.cs`、`src/LocalDm.App/PcUi/PcShellCommandRouter.cs`：新增零参数指令 `settings.open-logs-folder`，强制空负载 `{}`（携带任何路径或多余字段均被拒绝）；路由不要求 `IsSetupActive`，固定打开 `RunLog.Folder`（为空时回退程序数据目录下 `logs`），使用 `explorer.exe` + `ArgumentList`（`UseShellExecute = false`）。
- `src/LocalDm.App/PcUi/PcWebViewWindow.cs`：翻新 `CreateFailureView` 与 `_fallbackChrome` 为第三版 p02 浅色纸面配色（`#dfe4dd` / `#17201c` / `#4a5751`）、左下对齐、标题「主持服务没起来」、真实失败原因说明及「重试」「打开日志文件夹」「复制错误信息」三按钮，移除旧暗色背景、「无法启动 PC 界面」与 `--legacy-wpf` 提示。
- `apps/pc-ui/src/production-boot.test.tsx`、`tests/LocalDm.Tests/PcBootAndLogsFolderTests.cs`：补充前后端单测。

## 沙盒检查结果
- `apps/pc-ui`: `npm run typecheck`、`npm run lint`、`npm run build` 及 `production-boot.test.tsx` 全部通过。
- 无头 Chromium 1600x860 渲染 p02 失败态截图复核通过。
- Linux 沙盒无 Windows .NET 10 SDK，C# 变更与 `tests/LocalDm.Tests/PcBootAndLogsFolderTests.cs` 将由 Windows CI 执行编译与测试。

## 已知风险与待同步事项
1. 真机截图复核盲区：Linux 沙盒无法运行真实 Windows WebView2 与 WPF 窗口，需在真实 Windows 机器上同时验证网页 p02 与 WPF 原生兜底窗口并与 `.local/design/第三版/后/p02.webp` 并排比对。
2. 旧桌面 UI 测试待同步：`tests/LocalDm.UiTests/PcFailureViewLayoutTests.cs` 不在 REQ-0612 允许改动路径（`allowed_paths`）内，本 PR 未越界修改；该测试仍断言旧版「无法启动 PC 界面」「`--legacy-wpf`」「重试启动」，需由维护者在放行或后续单独同步。

## 待真机核查清单（对应 quote：「我的意思是按照你的第三版设计稿全做」）
1. 网页内触发主持服务连接失败，确认呈现第三版浅色 p02 失败页、标题「主持服务没起来」、真实错误原因说明与「重试」「打开日志文件夹」「复制错误信息」三个按钮。
2. 点击「打开日志文件夹」确认直接打开程序日志目录；点击「复制错误信息」确认写入剪贴板后按钮变为「复制好了」，点击「重试」后复位。
3. 模拟缺失前端构建资源触发 WPF 原生兜底窗口，确认同样为第三版浅色左下排版、标题「主持服务没起来」、真实错误原因与三个按钮，不再出现暗色背景或 `--legacy-wpf` 提示。
4. 与 `.local/design/第三版/后/p02.webp` 同尺寸并排核对布局、字级、颜色与构件一致。
