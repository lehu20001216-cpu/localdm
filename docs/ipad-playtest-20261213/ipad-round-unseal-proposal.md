# 按回合拆封：数据方案（已确认，实施说明见文末）

## 能不能直接做

不能安全地直接开放。只读核对本机 6 个已安装包、5 份流程文件：32 个角色的 637 个角色文本段中，带有发布阶段标识的为 0 个。这里数的是文本段，不把它当作页数。未读取剧情做语义判断，未改动任何剧本或进度。

- `src/LocalDm.Core/Import/RealScriptPackageBuilder.cs` 将角色本的来源按顺序记录在 `RoleIndex.SourceSpanIds`，但生成的 `CanonicalSegment.ReleasePhaseId` 为 null。
- `src/LocalDm.Core/Domain/ScriptFlow.cs` 的步骤有来源依据、公开材料和组织者手册分层，不是各角色的回合终点。现有包中流程来源、材料来源均未与角色来源重合。
- `scripts/story-query.py` 中的 `first_stop` 只找首个停读措辞，无法证明这就是第一回合结束，更不是完整回合表。不能据此自动拆封。

## 建议新增一份按版本审核的映射

在剧本准备时，为每个角色录入第一、第二回合结束的**最后一张可读原页**，由人对照原稿复核。回合不等于流程环节，不按环节次序推导。可选清单与现有包分开保存，不重写已安装包：

| 字段 | 约束 |
| --- | --- |
| packageId、version、contentHash | 必须同时匹配当前剧本，不跨版本套用 |
| roleId、roundId | 每个角色、每个回合唯一一条，不能借用另一角色的页码 |
| endFileId、endSourcePageNumber | 原始文件和一基页号，含末页；不能填屏幕页、跨页下标或总页数比例 |
| reviewed | 已逐角色核对；未经核对不得启用 |

按 `src/LocalDm.Tablet/PackageTabletContent.cs` 的 `BuildRoleSourcePages` 规则，将每个角色的原页标识解析为逻辑页序号（按角色来源顺序排除真相页、合并同文件同原页的段落，按首次出现顺序编号），检查归属、唯一性、范围和递增关系。若相邻回合共用同一原页且会泄露下一回合内容，必须先人工拆分源页或不提供该回合快捷操作。映射缺失、歧义、越界、未审核或换版时，只保留原来的逐页长按，不自动读取关键词补齐。

## 实现约束

1. 电脑端按当前设备绑定角色下发已审核的可选回合；平板只显示“拆到第一回合末”“拆到第二回合末”，保留逐页长按及原有跨页手势。普通翻页、自动推进环节不拆封。
2. 玩家明确点击后，电脑端按有效会话、角色、设备和包版本重新核验，以回合标识解析终点，不采信客户端任意目标页。为回合操作单独定义按回合标识的请求；`TabletWebHost.cs` 的 `/tablet/role/open/{page}` 与平板 `appState.ts` 的逐页检查均保留。使用同一角色锁、接管代次校验和 `SetRoleBookPageProgressAsync` 写入路径，单次原子推进到当前已拆页与目标页的较大值，不用循环逐页调用，不回退、不重复写。只改已拆封页数，不改阅读位置和笔迹。
3. 验证不同角色页数、同页号跨文件、换版、重复点击、断线重试、接管后旧设备被拒、翻页与跨页手势共存。没有映射的旧包行为不变。

## 已落地的本机接口（2026-12-13）

审核文件是和冻结包同目录的独立 UTF-8 JSON 文件，在包完整文件名后加 `.rounds`。例如 `book.json` 对应 `book.json.rounds`，不会被当成另一个剧本包。电脑加载或重新准备包时读一次，改完审核文件须重新载入。下例全为合成标识，不能直接套用到真实剧本。

```json
[
  { "packageId": "demo", "version": "1", "contentHash": "demo-only", "roleId": "role-a", "roundId": "round-1", "endFileId": "volume-a", "endSourcePageNumber": 3, "reviewed": true },
  { "packageId": "demo", "version": "1", "contentHash": "demo-only", "roleId": "role-a", "roundId": "round-2", "endFileId": "volume-b", "endSourcePageNumber": 3, "reviewed": true }
]
```

- 同一份清单只对应一个包版本，必须有内容指纹，不借用旧包的清单指纹。只支持从 `round-1` 开始的连续一到两项。缺文件、解析错误、包身份不匹配或未知角色时，不启用快捷操作；本角色任一条未审核、重复、越界、跨角色、指向真相页或不递增时，本角色整组不启用。
- 仅在本机设备认领角色后的 `GET /tablet/role/book` 返回该角色的 `roundUnseal`，内含身份、设备绑定和已审核的回合标识与逻辑终页。不下发其他角色和原文件标识。身份与最新目录一致、在线且确有未拆回合时，角色本的页码跳页窗才显示相应按钮。
- 仅明确点按时调用 `POST /tablet/role/open-round/{roundId}`，请求体为角色本返回的 `{ identity, binding }`，终点只由电脑解析。认领/局次/映射不符返回 409；账本写入失败返回 503，不提前解锁；同一请求重试不重复写入。旧的逐页长按、跳页、跨页、阅读位置、笔迹均独立保留。
- 未给真实包录入任何终页。集成用例用合成来源和本机环回服务验证协议；真机触感、跨平板换座和已人工复核的真实映射另验。
