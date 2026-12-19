# 绘合 Paletale PC UI

日常只跑相关测试：`npm test -- src/<文件>.test.tsx`。下文的 `npm run check` 是整套检查，只在正式发布时跑。

正式应用通过 WebView2 加载本目录的构建产物，宿主侧在 `src/LocalDm.App/PcUi/`。旧的合成数据原型已移除；直接打开 http://127.0.0.1:4173/ 且未带上调试桥参数时，页面会渲染 `ProductionBoot` 错误提示（「请从桌面端打开，或在地址里带上调试桥参数。」），不会回退到模拟界面。

## 本机启动（PowerShell）

从仓库根目录执行：

```powershell
pnpm install
cd apps/pc-ui
pnpm run dev
```

推荐 Node 22.16.0；npm 需 >=10.9.2（包含 11.6.2），端口被占用时明确报错，不自动改端口。需要连接桌面端开发桥时，在地址里带上调试桥参数。

## 检查

```powershell
pnpm install
pnpm exec playwright install chromium
pnpm run typecheck
pnpm run test
pnpm run build
```

核心生产界面 E2E 可通过 `npm run test:e2e:core` 运行（所有生产用例在 `https://paletale.local/` 下注入隔离模拟桥，不依赖原型分支）。

共享按钮使用 shadcn/ui 的 Slot + CVA 组件模式及 Zinc 语义 Token，原语采用 shadcn/ui New York v4 源码及 Radix 按需包（来源、MIT 许可与依赖锁来源位于 `src/components/primitives/`）。图标使用 `lucide-react`。品牌标志复用仓库 `src/LocalDm.App/Assets/app.ico`。
