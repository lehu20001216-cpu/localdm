# 给 ChatGPT dot 的提示词（草稿，用户还没批准）

用之前，用户先做一次：在这台电脑的 ChatGPT 桌面版里给 dot 打开「本机访问」（默认关），电脑保持在线。
原因：dot 默认跑在自己的云电脑上。设计稿在 git 忽略的目录里，本地 `main` 还比 GitHub 多 20 个提交，走云端两样都拿不到。

```text
在我这台 Windows 电脑上干活，仓库是 D:\2\dev\dm。不要用云端环境，不要把文件上传到别处。

目标：把第二版设计稿落到真产品里。这是在现有代码上换外观（reskin），不是重写。稿子决定长什么样，docs/INVARIANTS.md 决定怎么用。

先读（按顺序）
1. CLAUDE.md、CODING_STANDARDS.md、docs/INVARIANTS.md
2. D:\2\dev\dm\.local\design\第二版\功能对照.md：每页对应的组件，以及代码里还没有的 7 处
3. 同目录的 第二版-平板全部.html、第二版-电脑全部.html：用浏览器打开，第一行切页面，第二行切状态
稿子目录被 git 忽略，新开的 worktree 里没有它，一律用上面的绝对路径。里面有剧本内容，不提交、不上传、不写进汇报。

规则
- 状态、协议、手势、权限的逻辑不动，只换呈现层。要动逻辑才能做出来的，先停下来告诉我。
- 稿子和 INVARIANTS 冲突时，不要自己选一边。列出编号、稿子怎么画、现在怎么做、你的建议，等我定。
- INVARIANTS 可以改。我同意后，在同一个提交里改条目（保留编号，写日期和我的原话）、改对应的测试、改代码。不许为了让测试变绿，自己删断言或放宽断言。
- 稿子上没画、但产品里有的按钮、手势和状态，一律保留，并告诉我放在了哪里。
- R5 今天刚更新：笔随时能写；手指默认翻页和缩放，打开「手指书写」后也能写。
- 稿子里的内容是样本。要用真实数据，能承受 0、1、很多项，以及很长的中文。
- 颜色、字号、圆角走 design/tokens/paletale.tokens.json 的生成流程，不在组件里手抄数字。
- 功能对照.md 里那 7 处新功能也要做，放在换外观之后，一处一个提交。每处先说清要动哪些逻辑和编号，我同意再做。

做法
第 0 步，只读不改：列一张表，每行是「页面｜组件｜涉及哪些 INVARIANTS 编号｜守它的测试｜和稿子有没有冲突」。没有测试守着的编号单独标出来。交给我，等我确认再动手。
第 1 步：给这些没人守的编号先补测试，在现有代码上跑绿。
第 2 步：从 main 开一个 worktree，只做一页平板「对话」（TalkScreen.tsx），做完停下给我看：真实剧本的横屏夜、竖屏日截图，加上改了什么、涉及编号的测试结果。
第 3 步：我点头后，一页一个提交往下做。先平板，后电脑。

验证
- 只跑和改动直接相关的测试，命令见 CLAUDE.md，不跑全量。
- 手势、手写、毛玻璃、动效，单测过了不算数，写「真机未验证」，列给我在 iPad 上试。
- 我没说之前，不 commit、不 push、不打 ipa、不重启正在开的 LocalDm。

每次汇报用中文，第一行写做完没有、卡在哪。
```

## reframe 已核实的资料（neon 写正式回复时用）

最可能的问题：**保持行为不变的换肤**（behavior-preserving reskin）。另两种可能：功能对等重写（feature parity）、设计系统迁移（换 tokens）。

| 词 | 已打开并确认的链接 |
|---|---|
| Characterization test（先把现状钉住） | https://en.wikipedia.org/wiki/Characterization_test |
| Feature parity trap | https://martinfowler.com/articles/patterns-legacy-displacement/feature-parity.html |
| Strangler fig（一页一页换） | https://martinfowler.com/bliki/StranglerFigApplication.html |
| Branch by abstraction | https://martinfowler.com/bliki/BranchByAbstraction.html |
| Headless component（逻辑和外观分开） | https://martinfowler.com/articles/headless-component.html |
| Design tokens | https://www.designtokens.org/tr/drafts/format/ |
| Mutation testing（改坏了测试会不会红） | https://stryker-mutator.io/docs/ |
| Visual comparison | https://playwright.dev/docs/test-snapshots |
| Aria snapshot（按钮有没有少） | https://playwright.dev/docs/aria-snapshots |
| Bidirectional traceability（编号、代码、测试互相对得上） | https://swehb.nasa.gov/display/SWEHBVD/SWE-052+-+Bidirectional+Traceability |
| Safety property（坏事不发生） | https://www.hillelwayne.com/post/safety-and-liveness/ |
| Testing implementation details | https://kentcdodds.com/blog/testing-implementation-details |

相邻领域可用：数据库和接口迁移的 expand/contract（https://martinfowler.com/bliki/ParallelChange.html）；航天软件的需求追溯（上面 NASA 那条）。
不能引用：OSHA 1910.119 打不开（403），c2 的 TracerBullets 页面没有正文。

dot 的官方说明：
- https://help.openai.com/en/articles/20001530-getting-started-with-your-dot ：默认云电脑；本机访问可选、默认关，要用桌面版打开；能建 Codex 任务。
- https://openai.com/index/introducing-dots/
- 没查到 dot 会不会自动读 AGENTS.md，所以提示词里点名让它读。
