# 按设计源码施工与验收

## 开工或换人

1. 在自己的工作树读取 `.dev-data/design-oracle/task.json` 和 `git status --short`。核对未跟踪文件、设计版本和最近的失败证据。交接摘要不能代替源码核对。禁止重置原有改动。并行任务各用一棵树，共享文件先约定各自负责的区域。
2. 读取 `.local/design/第二版/功能对照.md`、目标平台的「第二版-电脑全部.html」或「第二版-平板全部.html」、`新页/` 中对应的 JS 和 CSS，以及 `docs/INVARIANTS.md`。确认最终运行的定义，后置覆盖优先。旧追溯表缺少晚补的启动、公开封面和窄窗状态。原件缺失时从主工作树只读引用，禁止用旧稿代替。
3. 多页先选 1–2 个能验证高风险布局或交互的样板。先做样板、独立盲审、贴图等用户批准。用户明确扩大施工范围时记录原话，施工许可与签字部署分开。

在工作树根目录运行，交接记录只保存在本机。首次登记默认以当前 HEAD 为基线，已有提交用 `--since` 明确指定起点。

```powershell
node scripts/design-task.mjs --pages pc/host,pc/send --goal "移植主持与私发" --next "核对最终模板"
node scripts/design-task.mjs --done "已迁移扇形卡墙" --gaps "窄窗待测" --evidence "<本轮目录>" --next "切换多组卡片"
node scripts/design-task.mjs --check
```

扩大范围时用完整的 `--pages` 和 `--approval "<用户原话>"`。更新设计版本前先看差异，再传 `--refresh-design`。完成交接且不再需要本切片范围时用 `--finish` 归档。阶段检查只约束已映射文件，共享文件仍须审查 diff。已有任务时 `check.ps1` 自动调用范围检查，快速提交只看暂存区。CI 可设置 `DESIGN_PAGES` 检查有基线的差异。无本机原稿的 CI 跑工具回归，不上传素材。

## 施工

- PC 的 Chromium 模板按原层级转 JSX，保留 CSS 层叠、伪元素、渐变、SVG 路径、关键帧、曲线和布局数学。优先复用原代码，仅改作用域、数据绑定、React 生命周期、业务命令、可访问性和必要的窗口适配。禁止嵌入整页原型、在旧壳上叠样式或按截图反推公式。
- 逐项核对 `bar/lib/detail/covers/set/rec/wave/tint`、导入、入座、`host/give/truth` 和窄窗覆盖。例如卡墙按每张图宽高比求总宽，再分摊重叠量。不能按张数猜间距。
- 平板 React Native 与 WPF 原生失败窗口按平台能力等效实现。没有单独画稿的弹层、错误、空态和窄窗复用邻近已批准设计。用户权限、长按取消、焦点、恢复路径及公开范围由真实业务决定。
- 施工方交给代码审查者的每一项包含原稿文件与行号、实现文件与行号、必要差异及理由、对应测试或截图。接手者先检查原有实现是否同源。只读视觉盲审不看这份说明。

## 采集与定位

在最终候选树运行。输出目录默认每次唯一，显式传 `--out` 时用新目录。禁止提交本机剧本、截图、隐私数据或含剧情的日志。

| 用途 | 命令 | 证明范围 |
|---|---|---|
| 合成回归 | `pnpm --dir apps/pc-ui run build` 后 `node scripts/verify-design-oracle.mjs --live` | Chromium 构建加模拟桥，不能证明宿主行为 |
| 实本对照 | `pwsh -NoProfile -File scripts/design-real-books.ps1` | 独立编译和启动真实 WebView2，复制本机 packages、assets 和已有公开封面。遍历全部剧本详情并对指定同本书架和详情出图，默认优先设计稿同本。按需指定 `-Source` 和 `-Book` |
| 宿主逐页 | `node scripts/verify-design-oracle.mjs --live --cdp http://127.0.0.1:端口 --pages pc/host` | 对已打开的本机测试宿主只读取当前场景，需前端入口匹配。每次一页，失败不回退模拟桥 |
| 平板浏览器 | `node scripts/verify-design-oracle.mjs --live --rn-only --rn-web-dir <导出目录>` | 仅网页布局，真机手势和系统权限另验 |

实本入口只使用临时数据副本，需足够容纳素材的临时磁盘空间。逐页宿主采集使用隔离测试实例，启动前设置独立 `LOCALDM_DATA_ROOT`、独立回环端口及 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=端口`。不要对玩家正在使用的实例操作。未授权公开的素材保持原有回退，不得为出图放宽权限。区分无素材、未授权、加载失败和模拟数据。

PC 自动范围为 library、all、detail、wizard、prep、host、send、truth、settings、voice。对照同一剧本、阶段、主题和窗口。启动连接、WPF 失败、公开封面选择、各弹层、窄窗和异常态另附证据，勿用十个场景代替完整交互验收。检查 `verdict.json` 的 `parity`、`books.json` 及原图。关键元素实测值可定位偏差，数值接近不能证明源码同源。先处理结构和行为，再解释内容差异。

## 审查、签字与发布

1. 运行受影响的行为测试。用 `node scripts/prepare-blind-review.mjs --oracle-dir <目录>` 给独立只读审查者生成任务卡。盲审者逐张看图并报告偏差；施工者不能自批。用户看图签字前不得合入 main、覆盖本机或打正式 IPA。
2. 完整平台用 `node scripts/verify-design-oracle.mjs --review-packet --platform pc` 列出本轮证据编号和印样。将编号连同印样交盲审，保存原始结论及编号。PC 必须覆盖合成、宿主各十页和实本两页，RN 校验十个网页场景。缺页、失败、改图或版本变化都会阻止签字。不要代写盲审结论或用户批准。
3. 独立审查通过且用户看图批准后运行 `node scripts/verify-design-oracle.mjs --record-human-signoff --platform pc --review <盲审文件> --quote "<用户原话>"`。报告应单独一行写「盲审结论：通过」并包含证据编号。用 `--check-signoff --platform pc` 复查，平板换成 `rn`。旧签字不迁移。每次新采集只替换相同模式、相同页面的当前证据，历史保留在本树 `.dev-data/design-oracle/records-v2/`。
4. 只在用户另外批准提交后按路径暂存。正式发布沿用现有发布检查和真机清单。
