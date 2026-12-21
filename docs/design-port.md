# 按设计源码施工与验收

## 开工或换人

1. 在自己的工作树读取 `git status --short`。核对未跟踪文件、设计版本和最近的失败证据。交接摘要不能代替源码核对。禁止重置原有改动。并行任务各用一棵树，共享文件先约定各自负责的区域。
2. 读取 `.local/design/第三版/功能对照.md`、`第三版.html`、`源/电脑.js` 或 `源/平板.js`、`源/屏.css`，以及 `docs/INVARIANTS.md`。先在功能对照里找到自己的屏号和包，只改点名的屏。原件缺失时从主工作树只读引用，禁止用旧稿代替。
3. 多页先选 1–2 个能验证高风险布局或交互的样板。先做样板、独立盲审、贴图等用户批准。用户明确扩大施工范围时记录原话，施工许可与签字部署分开。

在工作树根目录运行，交接记录只保存在本机。首次登记默认以当前 HEAD 为基线，已有提交用 `--since` 明确指定起点。

```powershell
node scripts/design-task.mjs --pages pc/host,pc/send --goal "移植主持与私发" --next "核对最终模板"
node scripts/design-task.mjs --done "已迁移扇形卡墙" --gaps "窄窗待测" --evidence "<本轮目录>" --next "切换多组卡片"
node scripts/design-task.mjs --check
```

扩大范围时用完整的 `--pages` 和 `--approval "<用户原话>"`。更新设计版本前先看差异，再传 `--refresh-design`。完成交接且不再需要本切片范围时用 `--finish` 归档。阶段检查只约束已映射文件，共享文件仍须审查 diff。已有任务时 `check.ps1` 自动调用范围检查，快速提交只看暂存区。CI 可设置 `DESIGN_PAGES` 检查有基线的差异。无本机原稿的 CI 跑工具回归，不上传素材。

## 第三版施工约定（2026-12-21 用户定）

- 用户授权第三版全程由 Claude 出题、验收和代签，原话「全程交给你签字」。盲审仍要由没参与施工的人看同尺寸并排图，施工方不能自批。代签时 `--quote` 用这句原话。
- 电脑：移植后的页面根节点带 `.v3`，构件保留 `源/屏.css` 的类名，样式全部写在 `.v3` 作用域里。检查脚本按同名构件量位置和字号。
- 平板：新界面放 `apps/tablet-rn/src` 下的 `v3/`，局内主导航的 `testID` 是 `v3-rail`。不嵌网页。
- 旧功能以功能对照表为准，逐条点得到才算完成。
- 2026-12-22 用户同意的分工：界面代码由 Claude 写在 `apps/pc-ui/src/v3/` 和 `apps/tablet-rn/src/v3/`，Stitch 只接数据、按钮和旧功能，不改界面文件，缺状态就停下来问。
- 没换完之前新旧界面并存，检查脚本对没换的屏报红是正常的，不登记豁免。

## 施工

- PC 的 Chromium 模板按原层级转 JSX，保留 CSS 层叠、伪元素、渐变、SVG 路径、关键帧、曲线和布局数学。优先复用原代码，仅改作用域、数据绑定、React 生命周期、业务命令、可访问性和必要的窗口适配。禁止嵌入整页原型、在旧壳上叠样式或按截图反推公式。
- 逐屏核对功能对照表里的屏号，含弹层、窄窗和竖屏。
- 平板 React Native 与 WPF 原生失败窗口按平台能力等效实现。没有单独画稿的弹层、错误、空态和窄窗复用邻近已批准设计。用户权限、长按取消、焦点、恢复路径及公开范围由真实业务决定。
- 稿子里没有的整页、标签页或新面板，不算「邻近复用」。施工方要停下来：先在 `.local/design/第三版/源/` 补稿（只用现有组件和 CSS 变量），等用户签字后再写产品代码，不准自行设计。
- 施工方交给代码审查者的每一项包含原稿文件与行号、实现文件与行号、必要差异及理由、对应测试或截图。接手者先检查原有实现是否同源。只读视觉盲审不看这份说明。

## 采集与定位

在最终候选树运行。输出目录默认每次唯一，显式传 `--out` 时用新目录。禁止提交本机剧本、截图、隐私数据或含剧情的日志。

**实本与溯源硬门禁（零静默回退）**：
- **全量覆盖 PC 与平板所有页面**：`scripts/design-evidence.mjs` 与 `scripts/verify-design-oracle.mjs` 对全部 PC（10 页）和平板（10 页）强制要求真实剧本包输入（`--books-root <目录>`，如《请将我深埋》等真实导入包）。
- **零静默回退**：严禁静默回退到 `fixtures/synthetic`、合成种子数据或纯色块/字母圆圈占位图（`.av-fallback`、`.pg-placeholder`、`data-fallback="true"`）。若实本目录、剧本包或必需图片素材缺失，立即非 0 退出并报错。
- **合成/占位黑名单自动扫描**：`scripts/real-book-guard.mjs` 维护显式黑名单（含合成剧本名如 `灯塔回声`/`雨停之前`、合成角色名如 `矢泽理惠`/`神谷修` 及纯色块/字母圆圈占位标记），在采集期（DOM 与包元数据）、`scripts/prepare-blind-review.mjs` 组装盲审包前以及 `scripts/merge-gate.mjs` 均执行硬拦截。
- **溯源水印与缓存穿透文件名**：每张验收截图经 `scripts/provenance.mjs` 写入 PNG `tEXt` 溯源块（记录**真实剧本来源 `bookSource` + 当前 Git HEAD commit SHA + `mode: real-books`**），且文件名自动附带 commit SHA 与批次标识（如 `pc-library-pair-<shortSha>-<runId>.png`）。PR 正文附图必须使用包含当前 commit SHA 的远程 HTTPS 链接，严禁使用 `/tmp/...`、`file://`、相对路径或无版本号同名覆盖图（防止命中 GitHub CDN 缓存），由 `node scripts/merge-gate.mjs --pr-body <文件>` 强制核验。

| 用途 | 命令 | 证明范围 |
|---|---|---|
| PC 实本对照 | `pwsh -NoProfile -File scripts/design-real-books.ps1 -Book 请将我深埋 -Pages pc/library,pc/detail` | 独立编译和启动真实 WebView2，强制校验本机 `packages` 与 `assets`/`public-covers` 非空后隔离复制，支持 `-Pages` 指定任意或全部 PC 页面 |
| PC 宿主逐页实本 | `node scripts/verify-design-oracle.mjs --live --cdp http://127.0.0.1:端口 --books-root <实本目录> --pages pc/host` | 连接真实 WebView2 宿主并校验实本包与素材；缺失实本或检出占位回退立即非 0 退出，不回退模拟桥 |
| 平板实本验收 | `node scripts/verify-design-oracle.mjs --live --rn-only --rn-web-dir <导出目录> --books-root <实本目录>` | 平板端全量页面实本布局与防伪扫描（真机手势与系统权限另验），同样禁止缺实本回退 |
| PR 合并与附图门禁 | `node scripts/merge-gate.mjs --branch <分支> --oracle-dir <目录> --pr-body <PR正文文件>` | 预演 `merge-tree`、清零旧壳、核验实本溯源水印与 PR 远程 HTTPS 版本化截图链接 |

实本入口只使用临时数据副本，需足够容纳素材的临时磁盘空间。逐页宿主采集使用隔离测试实例，启动前设置独立 `LOCALDM_DATA_ROOT`、独立回环端口及 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=端口`。不要对玩家正在使用的实例操作。未授权公开的素材保持原有回退，不得为出图放宽权限。区分无素材、未授权、加载失败和模拟数据。

PC 自动范围为 library、all、detail、wizard、prep、host、send、truth、settings、voice。对照同一剧本、阶段、主题和窗口。启动连接、WPF 失败、公开封面选择、各弹层、窄窗和异常态另附证据，勿用十个场景代替完整交互验收。检查 `verdict.json` 的 `parity`、`books.json`、`realBook` 及原图。关键元素实测值可定位偏差，数值接近不能证明源码同源。先处理结构和行为，再解释内容差异。

## 审查、签字与发布

1. 运行受影响的行为测试。用 `node scripts/prepare-blind-review.mjs --oracle-dir <目录>` 给独立只读审查者生成任务卡；脚本会先强制校验全部截图均来自真实剧本（`mode === 'real-books'`）、带当前 HEAD 实本水印且零黑名单/占位命中，否则非 0 退出并拒绝产出盲审包。盲审者逐张看图并报告偏差；施工者不能自批。用户看图签字前不得合入 main 或打正式 IPA（第三版按上面的授权代签，打 IPA 仍要用户批准）。
2. 完整平台用 `node scripts/verify-design-oracle.mjs --review-packet --platform pc` 列出本轮证据编号和印样。将编号连同印样交盲审，保存原始结论及编号。PC 必须覆盖全部十页实本与宿主记录，RN 校验全部十页实本场景，严禁 `synthetic` 替代。缺页、失败、改图、合成内容或版本变化都会阻止签字。不要代写盲审结论或用户批准。
3. 独立审查通过且用户看图批准后运行 `node scripts/verify-design-oracle.mjs --record-human-signoff --platform pc --review <盲审文件> --quote "<用户原话>"`。报告应单独一行写「盲审结论：通过」并包含证据编号。用 `--check-signoff --platform pc` 复查，平板换成 `rn`。旧签字不迁移。每次新采集只替换相同模式、相同页面的当前证据，历史保留在本树 `.dev-data/design-oracle/records-v2/`。
4. 只在用户另外批准提交后按路径暂存。正式发布沿用现有发布检查和真机清单。
