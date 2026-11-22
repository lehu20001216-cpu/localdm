---
name: dm-optimize
description: LocalDm 开发与优化工作流：主模型负责查根因、定方案、判协议兼容与最终验收，小改动/脚本/测试派给 T3 Code 的 Gemini 4 Hydrogen，大块清晰功能走 chatgpt-review；配套快速热同步、三档自动防退化门禁、两处批准点与 300k 换会话。用户修 Bug、做新功能、优化性能或输入 /dm-optimize 时使用。不用于准备或导入新剧本（走 /prepare-script）。
---

# LocalDm 开发与优化工作流（/dm-optimize）

按「省主模型 token + 快速验证 + 守住多人开局不翻车」执行每轮开发。背景见 `docs/decisions/0016-dev-workflow-fast-loop.md`。

## 适用边界

- **适用**：修 Bug、加新功能、做性能/稳定性/界面优化、写工具脚本与测试。
- **不适用**：准备、核对或导入新剧本（必须走 `/prepare-script`）。
- **常驻底线仍在 `CLAUDE.md`**：不剧透、不删/跳过测试、不为单本剧本写专属逻辑、角色本逐页翻开且其余材料全开、全程中文沟通。

## 第 1 步：分类与分工路由

接到需求后先判类型，绝不由主模型自己大段写业务代码：

1. **症状型问题（断线、卡顿、加载慢、偶发失败）**
   - 必须由**主模型**先跑压测或查日志定根因，给出修改前后的实测数字。
   - **禁止**直接派单「加自动重试 / 调大超时或横幅阈值」来掩盖症状（`CODING_STANDARDS.md` 第 4 条）。
2. **小改动 / 写脚本 / 补测试**（改动清晰、文件少）
   - **跳过方案审批**，直接通过 T3 Code `delegate_task` 派给 **Gemini 4 Hydrogen**（`providerInstanceId: "antigravity"`, `model: "gemini-4-hydrogen"`）。
   - 主模型只审 diff、修微小缺陷并实测验收。
3. **范围清楚、改动量大、有自动测试门禁的新功能**
   - 走 `chatgpt-review` 网页端写代码，本机脚本拉取并跑测试，主模型只做最终验收。
4. **仅主模型自己执行**
   - 查根因与压测、定架构与接口方案、跨端协议兼容判断、读取含剧情的剧本原件、最终验收把关。

## 第 2 步：两处批准点（其余步骤一口气自动跑完）

只在以下两个节点停下来等用户拍板，中间不反复打断：

1. **批准点 1 · 根因与方案**：查 Bug 根因或涉及多文件改动时，先向用户展示根因与简明方案，拍板后再派单施工。（明确的小改动跳过此步，改完直接交验收。）
2. **批准点 2 · 合并与提交**：ChatGPT 分支等用户明确说「合并」；本机一串改动做完后给用户看汇总，批准后再一次性提交（中文 commit 信息）。

## 第 3 步：三档验证与自动守门（命中红线必须亮灯提醒）

### 第一档：每轮开发必跑（快循环）

- **开发期测试**：只跑与当前改动直接相关的定向测试，不每改一处跑全量。
- **提交前门禁**：由 `.git/hooks/pre-commit` 自动跑 `pwsh -File scripts/check.ps1 -StagedOnly`（始终只跑相关测试类，不再因 >15 个退回全量）。
- **电脑端快速同步**（不出安装包，不碰 `%LOCALAPPDATA%\LocalDm` 数据）：
  ```powershell
  pwsh -File scripts/dev-deploy.ps1 -StopRunning
  # 同时重编平板网页版：加 -BuildWeb；同步后直接启动：加 -Launch
  # 出问题一键回滚：
  pwsh -File scripts/dev-deploy.ps1 -Rollback -StopRunning
  ```
- **平板端快速验证**：
  - vivo pad（Android）无线覆盖安装：
    ```powershell
    pwsh -File scripts/android-install.ps1 -Address <IP:端口>
    # 首次配对加 -Pair <IP:配对端口> -PairCode <6位码>；需重编加 -Build
    ```
  - iPad 仅改 `apps/tablet/lib/` 界面逻辑时，先在电脑 `/app/` 网页版验证，攒一批再打 `.ipa`。

### 第二档：命中红线强制加跑并亮红灯提醒用户

只要本次改动碰到以下任一项，必须在汇报里**显式亮红灯提醒用户**并执行对应检查，禁止跳过：

| 命中改动 | 必须执行的检查 / 红灯提醒 |
|---|---|
| 锁、心跳、目录轮询、卡图加载路径 | 必跑 `scripts/tablet-load/run.sh` 或 `pwsh -File scripts/pregame-check.ps1`，附修改前后 p99 与失败数对比。 |
| 电脑↔平板通信 JSON 字段或协议 | 亮红灯警告：**「协议已变，电脑与全部 6 台平板必须一起换包」**，禁止只热同步电脑上桌。 |
| `apps/tablet/ios/`、Pencil 原生画布、`dart:io`、真机断网重连 | 亮红灯标记：**「涉及真机原生/网络行为，需重打 `.ipa` 并真机验收」**，不可只凭网页版或单测宣称完成。 |

### 第三档：正式出包与开局前必跑（全量兜底）

- **正式出包**（自动先跑全量 `scripts/check.ps1`）：
  ```powershell
  pwsh -File packaging/windows/Publish.ps1
  ```
- **开局前 6 台平板压测**（测已安装版本，要求心跳 0 失败、卡图全成功、p99 ≤ 1000ms）：
  ```powershell
  pwsh -File scripts/pregame-check.ps1
  ```

## 第 4 步：上下文红线与交接（300k）

- 当前会话上下文接近或超过 **300k** 时，主动收尾：更新根目录 `HANDOFF.md`（写清已验证提交、未验证项、下一步），提醒用户开启新会话接力，不在超长上下文里硬扛烧 token。
