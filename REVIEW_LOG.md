# LocalDM 体验审计日志

> 历史快照：内容停在 2026-12-14，不再更新，文中的路径、文件名和状态可能已过时。

2026-12-13，独立树 feat/ux-audit-1213，基于本地 main 155c2c8a，未提交。按模块 4、1、2、3 顺序，只有针对性合成测试、静态守卫和本地隔离测量。未连接真机、未运行完整游戏、未打包签署或部署。手势按既有手指书写开关及手势表，不照搬早期的仅笔描述。

## 复核记录

- 4：先补入口红例，再连内存环、节流落盘、五类检测、设备桥和本地分享。双预设初步 146/146，通过设置实际触发两个导出按钮，模拟系统分享，5/5 事件，次数依次 5、4、3、2、1，单个演练用例 1.474 秒和 1.107 秒（含渲染、断言和清理，不是系统分享速度）。后续发现乱序恢复会覆盖最新请求、换页误计、滑动时间窗漏计，新增红例后打上请求序号与仅内存的目标序号，过滤已成功的 409 确认，按滚动窗口聚合。
- 1：离开阅读时笔盒状态残留，两个预设均复现。统一复位临时状态，不清阅读位置/笔迹。最小 15 行覆盖 75/75 个参数对，另遍历 120 组乘两套识别器，未定义落点 0。阶段定向 132/132。服务端以真实本地 HTTP、合成内容和测试时钟验证 45 秒前/正好/刚过、认证重连、播音中延迟轮询与重复翻页、断线混沌，共 3/3。不改已有 403、409、503 或 SSE 鉴权。
- 2：PC 旧版轻滚 24 像素看不到回到底部，平板旧模态缺实色衬底，均先失败后修。阶段 PC 37/37、平板 76/76；外点、Esc 归焦、触控热区、底部安全区守卫通过。
- 3：焦点看图取消后仍关图在两端复现，先修通用看图仍未通过，沿真实入口查到卡片舞台，修复后阶段 72/72。另补 UI 帧聚合与正式包拒收门禁。iOS、Android 本地模块解析各找到 1 个 LocalDmMetrics，并非原生编译或安装结果。正式包模板全部待测，模拟门禁 4/4。
- 最终定向复核：双预设共 38 套 308/308，类型检查、源码守卫均退出 0。上述轮次彼此重叠，不累加。PC、后端和 Python 复用已过的相同输入及代码结果。

## PC 隔离基线

正式构建配置 Release，程序版本 0.1.0-alpha.0.551+155c2c8a，非旧发布目录版本，测于 PC 吸底阈值改动前。隐藏独立副本、临时数据目录、禁用遮挡降速，1601×860。两段各 15 秒，空闲 2423 间隔，P50/95/99 5.6/5.7/5.7 ms，最大 683.3 ms，长任务 0；模拟字幕与波形 2700 间隔，5.6/5.6/5.7 ms，最大 6.5 ms，长任务 0。空闲前 8 个间隔内有 105.5、488.9、22、261、683.3 ms 启动长帧，另有 16.7 ms；记录保留不去除，不据此判断原因或真实播音性能。隔离进程和其 WebView2 子进程复核剩余 0。原始数据在工作树同级 .localdm-state/cache/artifacts/dm-ux-audit-1213/perf-155c2c8a/webview2-perf.json，仅本机。

## 定向复验命令（仓库根）

```powershell
pnpm --filter localdm-tablet exec jest --selectProjects ios android --runInBand --runTestsByPath __tests__/friction.test.tsx __tests__/pollAndResilience.test.ts __tests__/roleReaderAllModesInk.test.tsx __tests__/fallbackInkTransactions.test.tsx __tests__/talkMentionBar.test.tsx __tests__/whisperUi.test.tsx __tests__/readerLifecycle.test.ts __tests__/readerDecision.test.ts __tests__/readerCoverAndUnseal.test.tsx __tests__/readerDrag.test.ts __tests__/bookLayout.test.ts __tests__/modalOrientations.test.ts __tests__/readerJump.test.tsx __tests__/experienceGuard.test.ts __tests__/glassSurfaceAndModal.test.tsx __tests__/uiUxA11yAndSafeArea.test.tsx __tests__/cardsScreenRegression.test.tsx __tests__/appRouterReady.test.tsx __tests__/experienceSampler.test.tsx --silent
pnpm --filter localdm-tablet run typecheck
pnpm --dir apps/pc-ui exec vitest run src/production-p3-controls.test.tsx src/production-host-v5.test.tsx src/production-perf-isolation.test.tsx --maxWorkers=1 --silent
node scripts/check-app-source.mjs
python -B scripts/test-tablet-experience-gate.py
. .\scripts\workspace-env.ps1
dotnet build tests/LocalDm.Tests -v:q
dotnet test --project tests/LocalDm.Tests --no-build --filter-class LocalDm.Tests.SeatTakeoverTests LocalDm.Tests.DeterministicLanChaosSimTests
```

样本生成：dotnet publish src/LocalDm.App -c Release -p:SkipPcUiBuild=true --no-restore -o <独立采样目录> （先构建对应前端）；pwsh -File scripts/perf-webview2-isolated.ps1 -PublishedRoot <独立采样目录> -OutputRoot <独立输出目录>。请与其他 GPU 任务错开。

## 待下局真机顺手验证

安装同一正式构建后再按 apps/tablet-rn/README.md 与 docs/ipad-playtest-20261213/RITE-10min.md 复验。重点是实际帧间隔、自采样开销、触笔取消和旋转、离线接管、颜色跳变、系统菜单、暗光透字、真实导出时间和新增崩溃。没有样本不判频次，估算不等同系统 Hitch Rate。
