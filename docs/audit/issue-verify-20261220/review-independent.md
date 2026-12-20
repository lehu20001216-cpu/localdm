# 独立复核报告（8 条抽查）

> 历史快照：2026-12-20 在 HEAD 11652572 上的核查记录，文件行号以当时为准。

- 复核仓库：`D:\2\dev\dm`（只读复核，未修改产品代码，未提交）
- 复核方式：先独立读取源码、跑命令与核对本地剧本包元数据，再打开 `g1–g4` 逐条对比。
- 证据目录：`evidence/review/`

## 一、独立复核结论

| 编号 | 复核条目 | 独立结论 | 关键证据 |
| --- | --- | --- | --- |
| B7 | PC 换头像：>48KB 失败且无提示 | 已证实 | `PcIpcGuard.cs:154` 整包 JSON 长度上限 `65536` 字符（`base64` 膨胀约 4/3，原图大于约 48KB 即超限被拒）；同文件 `PcIpcGuard.cs:284` 的 `dataUrl.Length > 10_000_000` 因前置上限而不可达；`ProductionLibraryScreen.tsx:458-467` 直接 `readAsDataURL` 发送，`ProductionLibraryScreen.tsx:1250` 用 `.catch(() => {})` 静默吞错，界面无提示。 |
| C11 | PC 前端 eslint 有 4 处错误 | 已证实 | 实跑 `pnpm --filter localdm-pc-ui exec eslint src/ProductionShell.tsx e2e/detail-signed-drafts.spec.ts` 退出码 `1`，输出 `4 problems (4 errors, 0 warnings)`：`e2e/detail-signed-drafts.spec.ts:181`（`prefer-const`）、`:343`（`no-empty-pattern`）、`:431`（`local-e2e/no-unasserted-screenshot`）；`src/ProductionShell.tsx:8511`（`local-a11y/no-prohibited-aria-label`）。 |
| D13 | 剧本配置文件非原子写入 | 已证实 | 三处均直接覆盖目标文件，未使用临时文件 + `File.Replace`/`File.Move` 原子替换：`PublicIntroService.cs:132`（`File.WriteAllText`，另 `:614`、`:777` 为 `File.WriteAllBytes`）；`CardSheet.cs:100`（`File.WriteAllText`）；`ScriptImportService.Extract.cs:266,270,384`（`File.WriteAllTextAsync` / `File.WriteAllText`）。 |
| D2 | 专属线索在平板上不显示属于谁 | 已证实 | 剧本包 `pkg-37327a10beae-1.json` 与 `pkg-37327a10beae.tablet.private.json` 共 90 张卡，其中「手机解锁后-1」至「手机解锁后-6」全部带 `RecipientRoleId` 且 `RequiresGrant = True`（分别指向 6 个角色，不含剧情正文）。但服务端下发 DTO `TabletQueries.cs:244-286` 的 `TabletCatalogItem` 没有 `RecipientRoleId` 字段；平板端 `models.ts:21-40` 的 `ClueCard` 无归属字段，且 `apps/tablet-rn/src` 全文搜索 `recipientRoleId`/`RecipientRoleId`/`recipient` 为 0 命中。 |
| E3 | 平板 lint 警告数 | 已证实 | 实跑 `pnpm run tablet:lint` 退出码 `0`，输出 `✖ 102 problems (0 errors, 102 warnings)`。 |
| B1 | 个人黑板写不了字 | 已证实 | **用笔（Apple Pencil）**：能写。`LocalDmBoardCanvasModule.swift:659,787` 在 `nextAllowFingerDrawing = false` 时设 `drawingPolicy = .pencilOnly`，仍允许笔输入。<br>**用手指**：原生 iOS 下**完全不能写**，因为 `BoardScreen.tsx:687-736` 根本没给 `PersonalBoardPanel` 传 `allowFingerDrawing`（也未传 `showToolPicker`）；经 `PersonalBoardPanel.tsx:158` 透传 `undefined`，再到 `PersonalBoardCanvas.tsx:671` 被转为 `Boolean(props.allowFingerDrawing) === false`（对比同一文件 `BoardScreen.tsx:752` 给 `SharedBoardCanvas` 传了 `allowFingerDrawing={toolMode === 'pen'}`）。非原生 JS/Web 回退层则通过工具栏切到 `pen` 写字。<br>**界面是否可找到该条件**：**不能**。`PersonalBoardPanel.tsx:199-203,276-283` 原生模式下底部工具栏仅显示「手写笔直写」与「清空」，无任何手指书写开关。 |
| C6 | 平板竖屏 768×1024 连接页按钮被挤出屏幕 | 不成立 | `平板网页构建产物` 不存在，未起网页端截图，按样式精确计算（`768×1024`，`tall=true`，`s=min(768/834, 1024/1194)=0.8576`，无安全区、无软键盘）：`paddingTop=72` + 取景框列 `389+14+21≈424` + `gap=21` + 输入面板（标题 `58` + 房间码 `24+106+10=140` + 错误行 `24` + 按钮行 `24+96=120`，合计 `342`）+ `paddingBottom=24` = **约 `883 px` < `1024 px`**（含常见 `dt=db=12` 安全区约 `907 px`；IP 模式更矮约 `853 px`）。且 `ConnectScreen.tsx:161-162` 外层已包 `<ScrollView testID="connect-scroll">`，内容超出或键盘弹起时可滚动。 |
| C8 | 共享黑板越权 | 已证实但现象不同 | ① **未认领设备读事件**：`TabletSharedBoardService.cs:155-180` 表面没显式判 `RoleId`，但调用的 `IsTaskIdentityCurrent` → `TabletSpikeState.cs:278` 明确拦截 `identity.RoleId is null`，未认领设备实际会被返回 `409 STALE_SESSION`（读不到事件）。<br>② **跨角色移动/修改元素**：`TabletSharedBoardService.cs:483-517` 的 `MoveElement` 与 `UpdateElement` 仅检查元素存在且未删除，**未核对 `AuthorRoleId`**，不同角色可以移动/修改他人元素（补充：同文件 `TransformStrokes` 亦未核对 `AuthorRoleId`）。 |

## 二、与原结论对比

| 编号 | 原报告结论 | 独立结论 | 是否一致 | 说明 |
| --- | --- | --- | --- | --- |
| B7 | 已证实（g3） | 已证实 | 一致 | 证据与行号完全一致，补充说明 `:284` 的 `10_000_000` 上限被 `:154` 的 `65536` 截断。 |
| C11 | 已证实（g3） | 已证实 | 一致 | 4 处错误文件、行号与规则完全一致。 |
| D13 | 已证实（g3） | 已证实 | 一致 | 三处非原子写入结论一致；当前行号为 `PublicIntroService.cs:132`（另有 `614/777`）、`CardSheet.cs:100`、`ScriptImportService.Extract.cs:266,270,384`（g3 写的 `:126`、`:96` 略有偏移）。 |
| D2 | 已证实（g1） | 已证实 | 一致 | 补充证实服务端 `TabletCatalogItem` DTO 层就未下发 `RecipientRoleId`。 |
| E3 | 已证实（g4） | 已证实 | 一致 | 均实测 `102 warnings, 0 errors`。 |
| B1 | 已证实（g1） | 已证实 | **不一致（归因链路不同）** | 双方都判「已证实」，但 **g1 写错调用链**：g1 称是 `appState.ts:650` 默认 `fingerWriting = false` → `ReaderPort.tsx:477` 传给 `allowFingerDrawing`。实际上 `ReaderPort.tsx:477` 是阅读器路径，**独立复核方更准确**：`BoardScreen.tsx:687-736` 根本没给 `PersonalBoardPanel` 传 `allowFingerDrawing`（也无开关），因此即便用户在阅读器打开 `fingerWriting`，「黑板 → 我的」在原生 iOS 上依然不能用手指写。 |
| C6 | 需要真机（g4） | 不成立 | **不一致（判定等级不同）** | 双方静态计算几乎一致（`882–883 px` < `1024 px`，且外层有 `ScrollView`）。g4 因未起网页端截图保守标「需要真机」，复核方按样式计算与外层可滚动判定原说法「按钮被挤出屏幕」在无键盘 768×1024 下**不成立**（注：仍未拍浏览器实图）。 |
| C8 | 已证实但现象不同（g3） | 已证实但现象不同 | 一致 | 复核中进一步核实 `TabletSpikeState.cs:278` 后确认 g3 正确（未认领读取被 409 拦截，移动/修改确实不查作者）；并补充 `TransformStrokes` 同样不查作者。 |

## 三、对比汇总

- 一致：**6** 条（B7、C11、D13、D2、E3、C8）
- 不一致：**2** 条（B1 归因链路不同；C6 判定等级不同）

D:\2\dev\dm\docs\audit\issue-verify-20261220\review-independent.md｜一致 6 / 不一致 2
