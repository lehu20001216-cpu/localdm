# 体检结论复核报告（g3-host-pc）

> 历史快照：2026-12-20 在 HEAD 11652572 上的核查记录，文件行号以当时为准。

- **当前 HEAD**：`11652572`（任务说明中提及 `24b8edff`，工作区当前实际 HEAD 为 `11652572`，所有行号按当前工作区实测定位；未修改任何产品代码、未提交、未碰已有未跟踪目录）。
- **测试约定**：`tests/LocalDm.Tests/IssueVerify1220/HostAndBoardVerifyTests.cs` 均采用「断言当前存在问题/差异行为会通过」的写法。

| 编号 | 体检说法 | 结论 | 证据 | 当前行号 | 说明 |
| --- | --- | --- | --- | --- | --- |
| B7 | PC 换头像：大于 48KB 的图片失败且无提示；`PcIpcGuard.cs` 限 64KB，前端直发原图 base64 并吞掉报错。 | 已证实 | `dotnet-verify-tests.txt`（`B7_PcIpcGuard_Rejects_49KB_Image_Base64_Envelope` 通过）；`code-evidence.txt` | `src/LocalDm.App/PcUi/PcIpcGuard.cs:154`；`apps/pc-ui/src/ProductionLibraryScreen.tsx:460-467, 1250` | 49KB 随机字节转 base64 后 envelope 超过 65,536 字符，被 `TryAccept` 以 `invalid-envelope` 拒绝；对照 40KB 被放行。前端直接 `readAsDataURL` 发送，并在 1250 行 `.catch(() => {})` 吞掉错误无提示。 |
| C7 | 共享黑板每写一笔都从第 0 条重读整局事件；3000 笔时每笔 91ms。 | 已证实但现象不同 | `dotnet-verify-tests.txt`（`C7_SharedBoard_AppendEvent_Reads_From_Seq0_And_Slows_At_3000` 通过：`Early(1..20) avg=24.71ms/write, Late(2981..3000) avg=43.47ms/write, Ratio=1.8x`；首轮为 `31.44ms` vs `46.33ms`） | `src/LocalDm.Tablet/TabletSharedBoardService.cs:227-228` | 代码确实每次写入都从 seq=0 全量重读并重建索引。但本机实测 3000 笔时均值约 **43.47ms/笔**（较前 20 笔 24.71ms 慢 1.8 倍），并非体检所称 91ms（推测与机器/磁盘差异有关）。 |
| C8 | 共享黑板越权：读取接口不校验已认领角色；修改/移动接口不核对作者。 | 已证实但现象不同 | `dotnet-verify-tests.txt`（`C8_SharedBoard_Allows_Unclaimed_Read_And_CrossRole_Move_Update` 通过：`unclaimed ReadEventsAsync=409 (events=0); role-b MoveElement=200; role-b UpdateElement=200`） | `src/LocalDm.Tablet/TabletSharedBoardService.cs:155-180, 483-517`；`src/LocalDm.Tablet/TabletSpikeState.cs:278` | **读取接口并未放行越权**：`ReadEventsAsync` 表面没判 `RoleId`，但其调用的 `IsTaskIdentityCurrentLocked` 第 278 行明确拦截 `identity.RoleId is null`，实际返回 `409 STALE_SESSION`。**移动/修改接口确实不核对作者**（`role-b` 对 `role-a` 的元素均返回 200）；注：既有测试 `tests/LocalDm.Core.Tests/TabletSharedBoardTests.cs:81` 注释写明 `anyone can move`，需产品确认是否为预期协作语义。 |
| C10 | 平板 30 秒内 30 次 409、2 次 404，前端不退避。 | 已证实但现象不同 | `code-evidence.txt` | `apps/tablet-rn/src/data/appState.ts:587-588, 2867, 2966-2998`；`apps/tablet-rn/src/components/SecretSubmissionCard.tsx:109-149`；`src/LocalDm.Tablet/TabletSubmissionService.cs:68,76,130,161,176,357,360`；`src/LocalDm.Tablet/TabletWhisperService.cs:291,298,303,305` | 源码证实两端轮询均无失败退避（`refreshWhispers` 非 ok 或异常静默返回，`SecretSubmissionCard` 每 2s 轮询非 200 静默返回）；服务端 409/404 触发条件均存在。但本次未跑平板真机 30 秒抓包/日志，未复现“30 次 409、2 次 404”的具体计数。 |
| C11 | PC 前端 eslint 4 处错误（`ProductionShell.tsx` 约 8511 行、`detail-signed-drafts.spec.ts` 181/343/431 行）。 | 已证实 | `c11-eslint.txt`（退出码 1，共 4 error） | `apps/pc-ui/src/ProductionShell.tsx:8511:27`；`apps/pc-ui/e2e/detail-signed-drafts.spec.ts:181:9, 343:20, 431:11` | 4 处报错位置与规则全部吻合：`local-a11y/no-prohibited-aria-label`、`prefer-const`、`no-empty-pattern`、`local-e2e/no-unasserted-screenshot`。 |
| D11 | PC 设置→诊断「全部检查」按钮文字折成两行、底边被裁（1440×820）。 | 需要实机 | `code-evidence.txt`（无本机浏览器截图） | `apps/pc-ui/src/P5Settings.tsx:2142-2152`；`apps/pc-ui/src/generated/v2-pc.css:40`；`apps/pc-ui/src/styles/v2-settings.css:177` | CSS 静态证据强烈指向该现象：全局 `#dm-v2 .cta` 是 `104px×104px` 圆形且字号 `25px`，而 `.p5-diag-cta-row` 未对 `.cta` 做任何尺寸/字号覆盖，4 个字极易折行。但本机 `apps/pc-ui` 未安装 Playwright，未起 1440×820 实机截图确认底边是否被裁。 |
| D12 | PC 倒计时运行时主持台每 0.5 秒整体重绘。 | 需要实机 | `code-evidence.txt`（无 React Profiler 实测记录） | `apps/pc-ui/src/ProductionShell.tsx:5078, 5167-5173` | 代码确实在顶层组件 `ProductionHost` 内用 `window.setInterval(..., 500)` 调用 `setCountdownNowMs(Date.now())`，会在倒计时运行且有 `targetUtc` 时触发 `ProductionHost` 每 0.5s 重渲染。但本轮未采 React Profiler 验证子树实际重绘范围与耗时。 |
| D13 | 剧本配置文件非原子写入：`PublicIntroService.cs`、`CardSheet.cs`、`ScriptImportService.Extract.cs`。 | 已证实 | `dotnet-verify-tests.txt`（`D13_CardSheet_And_PublicIntro_Write_Target_Directly_Without_Temp_Rename` 通过） | `src/LocalDm.Infrastructure/Import/PublicIntroService.cs:126`；`src/LocalDm.Infrastructure/Import/CardSheet.cs:96`；`src/LocalDm.Infrastructure/Import/ScriptImportService.Extract.cs:266,270,384` | 三处文件均直接调用 `File.WriteAllText` / `File.WriteAllTextAsync`，均未使用临时文件 + `File.Replace` / `File.Move` 原子替换。 |
| E1 | 超过 30 字的剧本名在书脊上缩到看不清，没有最小字号。 | 需要实机 | `code-evidence.txt`（无本机浏览器截图） | `apps/pc-ui/src/ProductionLibraryScreen.tsx:684`；`apps/pc-ui/src/generated/v2-pc.css:71` | 代码证实公式为 `Math.min(30, 112 / chars)cqw`，仅设上限 30cqw 无最小字号下限（30 字时约 `3.73cqw`）。因本机未起浏览器实拍，按严格证据口径标「需要实机」。 |
| E2 | PC 主持台「读取更早记录」按钮被顶栏切掉一半。 | 需要实机 | `code-evidence.txt`（无本机浏览器截图） | `apps/pc-ui/src/ProductionShell.tsx:3341, 3781, 3906`；`apps/pc-ui/src/generated/v2-pc.css:29, 130`；`apps/pc-ui/src/styles/live-house.css:775` | 顶栏 `.top` 高 72px（`z-index:20`），`.hist` 基线 `top:84px`，但 `live-house.css` 覆写了滚动流与内边距。本机无 Playwright，未能截图核实是否实际发生遮挡/裁切。 |
| E4 | 根目录 `global.json` 锁死 .NET 小版本。 | 已证实但现象不同 | `code-evidence.txt`（`dotnet --info` 实测 `10.0.405` 可正常构建运行测试） | `global.json:1-10` | `global.json` 配置 `"version": "10.0.402"` 且 `"rollForward": "latestPatch"`。实测本机 `10.0.405` 可正常向前滚动使用，**patch 小版本并未锁死**；实际锁定的是 feature band（`10.0.4xx`），跨 feature band（如 `10.0.500`）仍会被拦截。 |

## 汇总统计

- **已证实**：3 条（B7、C11、D13）
- **已证实但现象不同**：4 条（C7、C8、C10、E4）
- **需要实机**：4 条（D11、D12、E1、E2）
- **不成立**：0 条
- **已修复**：0 条

## 证据文件

- `dotnet-build.txt`
- `dotnet-verify-tests.txt`
- `c11-eslint.txt`
- `code-evidence.txt`
