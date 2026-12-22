# REQ-0611 沙盒验证记录（p01 启动页接入第三版界面）

## 改动摘要
- `apps/pc-ui/src/ProductionBoot.tsx`：移除 `v2-boot.css` 与旧版文案，直接渲染 `apps/pc-ui/src/v3/Library.tsx` 导出的 `Boot` 组件；`tone` 固定 `'lit'`，不传 `progress`（无真实百分比时不编造进度），有宿主 `run` 时将 `onWindow` 接到 `window.minimize` / `window.maximize` / `window.close`。
- `apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/ProductionApp.tsx`：保持向后兼容与宿主 `run` 透传。
- `apps/pc-ui/src/production-boot.test.tsx`：新增 p01 浅色样式、不编造百分比、顶栏窗口按钮回调及无宿主降级单测。
- 未改动 `apps/pc-ui/src/v3/**`、`apps/pc-ui/src/styles/v3.css`、`apps/pc-ui/src/main.tsx`、`apps/pc-ui/src/styles/v2-boot.css`。

## 沙盒检查结果
- `apps/pc-ui`: `npm run typecheck` 通过
- `apps/pc-ui`: `npm run lint`（`eslint . --max-warnings 0`）通过
- `apps/pc-ui`: `npm run test -- src/production-boot.test.tsx src/production-entry.test.tsx src/production-timeout-retry.test.tsx` 通过（3 个测试文件 / 12 条用例）
- `apps/pc-ui`: `npm run build` 及 `postbuild` 字体检查通过
- 无头 Chromium 1600x860 渲染截图复核通过（浅色纸面 `#dfe4dd`、左下图标与「正在把桌子摆好」、细线自然来回走动、右上角窗口按钮齐全）。

## 待真机核查清单（对应 quote：「我的意思是按照你的第三版设计稿全做」）
1. 在真实 Windows 桌面双击启动 LocalDM，在主持服务尚未就绪的瞬间观察 p01 启动页：确认背景为第三版浅色纸面，居中偏左下显示图标、「正在把桌子摆好」与来回流动的细线，无假百分比数字。
2. 拖动顶栏空白区域确认窗口可拖动，点击右上角最小化、最大化/还原、关闭按钮确认响应正常。
3. 与 `.local/design/第三版/后/p01.webp` 同尺寸并排核对布局、字级、颜色与构件一致。
