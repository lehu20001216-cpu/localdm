# 派活单（P0-1 极简版）：流式任意位置控制标签剥离与 TTS 兜底清洗

- **派给**：ChatGPT（远端开发）
- **日期**：2026-12-01
- **基线分支与 SHA**：`main` · `725f73b`（`725f73b799b0a8f218960baa9003c12992463f6f`）
- **目标分支**：`feat/dm-p0-airgap-spoiler-guard`

---

## 一、任务目标与核心问题

用户明确决策：**彻底取消输出侧防剧透门禁与输入侧物理隔离，相信 AI 主持人自身对剧本的把握能力**；本批只解决一个实打实的确定性 Bug：
- `StreamingSentenceSplitter` 当前仅拦截**句首** `〔...〕`，而 `HostNarration` 指令要求模型把 `〔提议：...〕` 写在**回复最后单独一行**，导致句中、句尾或独立尾行的 `〔...〕` 控制标签（及后续 `〔cue:...〕` 标签）直接漏进 TTS 被念出。

---

## 二、改动范围白名单与禁区

### 允许修改的文件
- `src/LocalDm.Core/Hosting/StreamingSentenceSplitter.cs`
- `src/LocalDm.Infrastructure/Voice/TtsSpokenText.cs`
- `tests/LocalDm.Tests/StreamingSentenceSplitterTests.cs`
- `tests/LocalDm.Tests/TtsSpokenTextTests.cs`

### 只读 / 严禁修改
- `stories/`、`.appdata/`、`.local/`（严禁读取、引用或提交任何剧本正文、卡面或真相）
- `.chatgpt-review.json`、`.github/workflows/`、`.githooks/`（触碰即 P1 打回）
- `apps/`、`src/LocalDm.Core/Game/GameEngine.cs`、`HostNarration.cs`、`HostDirector.cs`、`DmMemoCheck.cs`、`HostViewModel.cs`
- 所有既有提示词测试（`HostNarrationFullContextTests.cs`、`HostNarrationSecretTests.cs`、`HostUncertaintyTests.cs`）

---

## 三、核心设计与不可破坏不变量

### 1. 流式字符状态机剥离任意位置标签（`StreamingSentenceSplitter.cs`）
- 将现有的 `_leadingTagPending` 升级为 `Normal` / `InTag` 字符状态机：
  - 无论 `〔...〕` 出现在**句首、句中、句尾还是独立尾行**，均扣留并剥离，绝不输出到可朗读正文；标签前后的正常正文必须保持原有顺序。
  - **跨 chunk 状态保持**：`Normal` / `InTag` 状态必须跨 `Push(delta)` 持续保持，单 chunk、逐字符 chunk、标签起止符跨 chunk 切分，最终输出必须完全一致。
  - **96 字符硬熔断上限**：进入 `InTag` 后最多扣留 96 个内部字符（闭合符 `〕` 不计入）；第 96 个内部字符后收到 `〕` 仍正常剥离；若收到第 97 个非闭合字符，触发熔断，将已缓冲内容按普通正文放行并恢复 `Normal` 状态，防止未闭合括号卡死流式输出。
  - **Flush 处理**：`Flush()` 不得将尚未达到熔断上限的未闭合 `〔...` 标签直接释放进 TTS。
  - **保留首句切分优化**：继续保留 `FirstSentenceCommaMinChars = 12` 的首句逗号切分优化；仅计算实际可朗读正文字符长度，标签内部字符与标点不得触发切分或计入首句长度。

### 2. 兜底正则清洗（`TtsSpokenText.cs`）
- 在 `TtsSpokenText.Normalize(string? text)` 中增加兜底正则，清除任何残留的 `〔(?:提议：|cue:)[^〕]{0,120}〕`（包括句中、连续标签及独立尾行），不得误删标签之外的正常正文，且不影响现有时间、年份、序数词、编号与区间规整规则。

---

## 四、可观察验收标准

1. `StreamingSentenceSplitterTests.cs` 新增并覆盖：
   - 句首、句中、句尾、独立尾行及连续 `〔提议：...〕` / `〔cue:...〕` 标签剥离；
   - 逐字符与不同 chunk 切分一致性；
   - 96 字符闭合剥离、第 97 字符熔断放行并恢复正常切分、`Flush()` 丢弃未闭合短标签；
   - 首句 12 字逗号切分优化不被标签内部标点或字符干扰。
2. `TtsSpokenTextTests.cs` 新增并覆盖：
   - 残留 `〔提议：...〕` 与 `〔cue:...〕` 兜底清除且不误删周围正常正文。
3. **既有红线全部遵守**：
   - `.chatgpt-review.json` 全部 checks（`dotnet build`、`LocalDm.Tests`、`LocalDm.UiTests`、Flutter 检查）一次全绿；
   - 不得删除或跳过任何既有测试；提交信息使用中文。

---

## 环境前提
- 你不能编译、不能跑测试。下面每一处都要做静态自查，做不到的写进交回说明的「没能验证」。
- 从 main 的 725f73b 拉分支；交回时写明你基于哪个 SHA。

## 静态自查清单（交回前逐条做，在说明里逐条打勾或写「没做到」）
1. 依赖：改了 apps/*/package.json，必须同时改 package-lock.json 里对应条目（版本、resolved、integrity）。
   改不了就不要加依赖，在说明里写「需要 Claude 补 lock：包名@版本」。
2. 联合类型和对照表：新增或引用 IconName、事件名之类的字面量时，rg 出类型定义和所有 Record<…> 对照表，
   确认表里每个值都在类型里、类型里每个成员都在表里。
3. .NET：仓库开了 TreatWarningsAsErrors，xUnit 分析器的警告就是编译错误。常见几条：
   Assert.Single(集合, 条件) 不要写成 Assert.Single(集合.Where(…))（xUnit2031）；
   集合判空用 Assert.Empty / Assert.NotEmpty；不在测试里 .Result / .Wait()。
4. 签名：用到的每个已有类型、方法、组件，先 rg 出定义核对参数；改了签名，rg 出全部调用方（含 tests/）一起改。
5. 自己写的测试，逐条核对它断言的值在代码里是否真的成立。

## 交回说明必须包含
- 分支 HEAD、每个提交的 SHA 和文件
- 静态自查 1–5 的结果
- 没能验证的东西（逐条写，没跑过的不许写成通过）
- 最没把握的 3 处
