# 远端 GPT 派活模板

给不能编译的远端 GPT 派活时，把「环境前提」「静态自查清单」「交回说明」三段原样拼进提示词末尾，任务和需求写在前面。
来由：11-29 `feat/tablet-lobby`、`feat/tablet-rn-android` 交回后，lock 文件没同步、xUnit 分析器报错、图标对照表填了不存在的名字，都是跑一次就能发现、盲写就漏掉的错。

```text
## 环境前提
- 你不能编译、不能跑测试。下面每一处都要做静态自查，做不到的写进交回说明的「没能验证」。
- 从 main 的 <基线 SHA> 拉分支；交回时写明你基于哪个 SHA。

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
6. UI 边界（涉及 `apps/pc-ui` 或 `apps/tablet-rn` 时必填）：
   - 显式列出「禁止改动区」（默认含全局底色/主题令牌、顶栏、右侧场控卡、字幕动态字号、平板主题与非目标页面）；
   - 如确需修改上述视觉风格，必须先向用户申请批准并出前后 UI 对比图，不得先改后报；
   - 交回前运行 `git diff --stat <基线 SHA>..HEAD -- apps/pc-ui apps/tablet-rn`，核对所有改动文件均在授权白名单内。

## 交回说明必须包含
- 分支 HEAD、每个提交的 SHA 和文件
- 静态自查 1–5 的结果
- 没能验证的东西（逐条写，没跑过的不许写成通过）
- 最没把握的 3 处
```

发出去的完整提示词存成 `docs/briefs/<日期>-<主题>.md`（开头写派给谁、时间、基于哪个 main SHA），和派活同一轮提交；审查时对照它核需求。
交回后由 Claude 在本机跑 `pwsh -File scripts/review-branch.ps1 -Ref <分支>`（它用主仓库最新的 `check.ps1`，分支拉得早也会查全）。
