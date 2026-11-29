# 派活：修大厅与安卓两条分支的审查问题

派给远端 GPT（新对话，自包含），2026-11-29，基于 main `5c2e5de`。原任务见同目录 `2026-11-29-tablet-lobby.md`、`2026-11-29-tablet-rn-android.md`。

```text
仓库：kyrieove/localdm（Windows 单电脑剧本杀 AI 主持软件：.NET 10 + WPF 电脑端，apps/tablet-rn 是 Expo SDK 58 / React Native 平板端）。
你之前在这个仓库写了两条分支，都还没合并：
- feat/tablet-lobby：平板大厅（平板连上电脑后进大厅，管理员选剧本、开局、推进到结束、回大厅；首台平板自动成为管理员；记住电脑地址并在局域网自动查找）。
- feat/tablet-rn-android：用 apps/tablet-rn 同一套代码出安卓 APK，功能和界面向 iPad 版看齐。
这两条分支在 Windows 本机做了构建和全量测试，都没通过。请修好下面的问题，只修这些，不加新功能。

## 要修的问题

feat/tablet-lobby：
1. 提交 74f55dd 在 apps/tablet-rn/package.json 加了 expo-network，但 apps/tablet-rn/package-lock.json 没改，npm ci 报 "Missing: expo-network@58.0.6 from lock file" 直接失败。
   在 package-lock.json 补上对应条目；补不了就去掉这个依赖和用到它的代码，改成别的取本机 IP 的办法，或者在交回说明里写「需要 Claude 补 lock：expo-network@58.0.6」。
2. tests/LocalDm.Tests/TabletActionsAndVoteTests.cs 第 144 行、第 228 行写成了 Assert.Single(集合.Where(…))，触发 xUnit2031。
   仓库开了 TreatWarningsAsErrors，整个 .NET 解决方案因此编译失败，后面的测试一个都没跑。改成 Assert.Single(集合, 条件)。

feat/tablet-rn-android：
3. apps/tablet-rn/src/components/AppIcon.tsx 第 108 行，ANDROID_SF_SYMBOLS 里写了 'none': 'fill'，但 'fill' 不是 IconName 的成员。
   tsc 报 TS2322，你在提交 5b129e9 写的图标对照测试（「每个语义图标及安卓 SF Symbol 对照均有 SVG 图形」）也因此失败。
   修掉这一处，并把对照表的每个值都 rg 核对一遍是否在 IconName 里。

两条分支都先合并最新的 main，再修上面的问题。main 上有后来加的检查护栏和其他修复。

## 不变的规则
- 不合并，不推 main，不开 PR；直接在这两条分支上提交。提交信息用中文，结尾写「未编译」。
- 不删测试、不跳过测试、不放宽断言来让测试通过。
- 不写任何剧本正文、卡面或真相内容，测试用合成数据。
- 不为某一本剧本写专属逻辑。
- iPad 的行为和现有测试不能变；安卓专属的逻辑放进 Platform 分支或 .android.tsx 文件。
- 旧版 Flutter（apps/tablet）不改。

（以下三段同 docs/agent-brief-template.md：环境前提、静态自查清单，其中第 3 条加了「把两条分支新增或改动的所有 .cs 测试文件都按这几条扫一遍」、第 4 条加了「合并 main 时冲突两边涉及的签名也按这条核对」；交回说明要求两条分支各自的 HEAD 和合并的 main SHA。）
```
