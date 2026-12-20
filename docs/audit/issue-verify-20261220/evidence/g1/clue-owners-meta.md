# 《请将我深埋》剧本包线索归属元数据（g1，不含剧情正文）

> 历史快照：2026-12-20 在 HEAD 11652572 上的核查记录，文件行号以当时为准。

来源：`%LOCALAPPDATA%\LocalDm\packages\pkg-37327a10beae-1.json`

统计：
- 总卡片数：90 张，共 22 个分组
- 含 `RecipientRoleId` 的卡片数：6 张（仅 `手机解锁后` 分组）
- 含 `RequiresGrant=True` 的卡片数：6 张（仅 `手机解锁后` 分组）

## 目标分组明细（仅编号与归属角色）

### 搜索结果
- `搜索结果-1` | SourceOrder=1 | RequiresGrant=False | RecipientRoleId=无
- `搜索结果-2` | SourceOrder=2 | RequiresGrant=False | RecipientRoleId=无
- `搜索结果-3` | SourceOrder=3 | RequiresGrant=False | RecipientRoleId=无
- `搜索结果-4` | SourceOrder=4 | RequiresGrant=False | RecipientRoleId=无
- `搜索结果-5` | SourceOrder=5 | RequiresGrant=False | RecipientRoleId=无
- `搜索结果-6` | SourceOrder=6 | RequiresGrant=False | RecipientRoleId=无

### 手机解锁后
- `手机解锁后-1` | SourceOrder=1 | RequiresGrant=True | RecipientRoleId=小野可可
- `手机解锁后-2` | SourceOrder=2 | RequiresGrant=True | RecipientRoleId=森田木果
- `手机解锁后-3` | SourceOrder=3 | RequiresGrant=True | RecipientRoleId=藤原子蛟
- `手机解锁后-4` | SourceOrder=4 | RequiresGrant=True | RecipientRoleId=酒井艺
- `手机解锁后-5` | SourceOrder=5 | RequiresGrant=True | RecipientRoleId=高木折浩
- `手机解锁后-6` | SourceOrder=6 | RequiresGrant=True | RecipientRoleId=高海敏

### 手机
- `手机-1` ~ `手机-6` | SourceOrder=1~6 | RequiresGrant=False | RecipientRoleId=无

## 平板端代码核查

- `apps/tablet-rn/src/data/models.ts:21-40`：`ClueCard` 接口未定义 `recipientRoleId` 字段。
- `git grep -n "RecipientRoleId" apps/tablet-rn/src/`：0 命中。
