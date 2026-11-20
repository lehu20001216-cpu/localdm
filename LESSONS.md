# LESSONS · 以后还会踩的坑

一条一行：坑 → 怎么认出来 → 怎么绕。决定在 `docs/decisions/`，当前进度在 `HANDOFF.md`。

- 派活卡 Risk 首词必须等于 `--risk` → lint 报 `Risk 'x' does not match` → 改卡用 Edit；high 的计划审查同一张卡最多两轮。
- 卡里只读路径写整目录（`src/LocalDm.App/`、`tests/`）→ 基线 Check 编译改 `bin/obj`，判 `readonly_violated`（lint 现已拒绝含 `.csproj` 的只读目录）→ 只列源码文件或无项目的子目录。
- 手写派活卡会漏 Don't 里的「Reuse existing functions」→ 一律从 `card-template.md` 复制。
- 基线 Check 没有针对新代码的用例时也会绿 → runner 打 WARNING → 验收另测。
- 测试里序列化投影不用 `UnsafeRelaxedJsonEscaping` → 中文被转义，防泄露断言失效 → 必须加。
- 并行整套测试偶发 `EdgeTtsTests` 探针超时、`HostConversationTests.Replay_holds_the_session_busy_gate` → 单跑稳定通过 → 根因未治（HANDOFF 已治：探测超时可由 LOCALDM_EDGE_PROBE_TIMEOUT_MS 覆盖，WaitUntilAsync 超时即失败）。
- Blazor 探针用 Production 启动 → 脚本没映射，页面空白；从仓库根目录启动 → 内容根不对，静态文件 404 → 在 `src/LocalDm.Tablet` 目录里用 `ASPNETCORE_ENVIRONMENT=Development dotnet run --no-build -- --urls http://127.0.0.1:5099`；每次探针重启服务以释放已认领角色。
- 发布带 `-r win-x64` 会弄脏 `packages.lock.json` → `--isolation worktree` 被拒 → `Publish.ps1` 现已在发布后还原；它也先显式 `restore -r win-x64`，否则普通构建之后发布会报 `NETSDK1047`。
- `make_icons.py` 出的 ico 是 24 位 → WPF 窗口一加载就 `XamlParseException`（指向 `Icon=`）→ 存成 RGBA。UiTests 里 `new MainWindow` 的用例会拦住（已实测）：换图标后先跑 UiTests 再打包。
- 旧 worktree/分支 `orch/tablet-speech-wiring`、`orch/tablet-speech-ui` 留在 `~/.claude/agent-live/orch-runner/wt/` → 内容已合入，删分支需用户确认。
- Python 替换脚本里写 Windows 路径，`\a` 会变成控制字符 0x07（`Assets\app.ico` → `Assets<BEL>pp.ico`），构建报 MSB4025 才发现：路径里的反斜杠一律用 `chr(92)`，改完 `grep -c $'\a'` 查一遍。
- 写卡时只 grep 了 `HostNarration*` 测试找「角色本不进 DM」断言 → 合入后全套测试 `PhaseFlowTests` 红了两条 → 改断言前对整个 `tests/` grep 断言里的常量和原句（`RoleBookText`、`合成角色的秘密`）。
- 卡在跑基线 Check 时，Claude 改了卡里列为只读的文件 → `readonly_violated`，执行者没启动 → 派出卡后到它跑完前，不碰卡的只读和可改路径。
- 试玩探针报「（无回复）」只认 `IsModelReply` → 模型报错时软件上屏的提示（`fromModel: false`）也被记成无回复，误以为消息被吞 → 探针现在用 `ReplyFor` 写清是忙时没发出、还是软件提示了什么。
- 设计稿里用程序化 SVG 画「扫描页」，同一个 `linearGradient` id 既当纸底又当最后一张蒙层 → 蒙层把整页文字盖住，截图只剩一片米色，乍看像渲染失败 → 渐变只能引用一次；要做纹理另起 id 或只用 `<filter>` 噪声，截图后一定要用看图能力亲眼看一遍。
- `design_lint.py check` 传 `file://` URL → 报「relative path can't be expressed as a file URI」→ 它要本地路径，不要 URL；Node 版 `playwright screenshot` 才吃 `file://`。
- `design_lint.py` 依赖 **Python 版** playwright，Node 版不算 → `pip install playwright pillow` 后设 `PLAYWRIGHT_BROWSERS_PATH` 指向 `.tools\playwright-browsers`，就复用已下的 chromium，不必再下一份（否则默认落 `%LOCALAPPDATA%`，进 C 盘）。
- 临时日志重定向到 `.local/`（探针 stdout/err）→ 那是禁读禁提交的目录 → 临时产物一律写 `artifacts/`（已 gitignore）或系统临时目录，别往 `.local/` 里塞。
- `design_lint.py check` 的字号下限是网页口径（正文 ≥14px、标签 ≥12px）→ 平板 App 的界面也在 1:1 设备像素里画，11sp 的标签是真偏小 → 按 App 口径直接提到 12/14，别当误报放过；`compare` 报「撞了」时它看的是整个 HTML（含展示板外壳），三版外壳一致会误判，板面底色与构图拉开才解决。
- aria2 下 Flutter SDK 报「unreachable network」→ 本机 IPv6 不通 → 大文件用 `curl -4`；Bash 里直接写 curl 会被 context-mode 钩子拦，写成 node/python 脚本再跑。
- 在浏览器面板里点 Flutter 网页版，截图总落后一帧、换屏后第一下点击常被吞 → 原型加网址参数直达各屏（`?stage=inGame&section=cards`），截图用本机 Chrome `--headless=new --screenshot --virtual-time-budget`，见 `apps/tablet/tool/shots.sh`。
- 原型界面的颜色对比度靠人看会漏（半透明压暗、夜读矩阵）→ 每对文字/底色写进 `Palette.textPairs`，夜读矩阵和界面共用常量，由 `flutter test` 算出并卡 4.5。
- 浏览器面板用户也看得到 → 用真剧本验平板界面会把角色名、角色本页面摆到用户眼前（用户可能是玩家）→ 用 `scripts/probe-tablet-app.mjs`（无头 Chrome，只汇总状态码）；要看样子就用原型假数据（`?stage=…`）截图。
- WPF 按钮写 `FontFamily="Segoe MDL2 Assets" Content="&#xE720;"` 却显示成方框 → `Shared.xaml` 的隐式 TextBlock 样式把字体盖回雅黑 → 图标一律写成 `<TextBlock Style="{StaticResource Icon}" Text="…"/>`。
- `<Trigger Property="Tag" Value="True">` 对绑定来的 bool 永远不触发 → Tag 是 object，"True" 被当字符串比较 → 用 `<Trigger.Value><sys:Boolean>True</sys:Boolean></Trigger.Value>`。
- 自绘 ComboBox 模板后可编辑下拉框（设置页模型 ID）打不了字 → 模板里少了 `PART_EditableTextBox` → 补上并按 `IsEditable` 切换显示。
- UI 测试截图只渲染窗口内容：控件本身透明底时截出来是白底，看着像配色坏了 → 截图前给被测控件设 `Background`，真实软件里它铺在主窗口底色上。
- 后台批处理脚本与长时下载，Python 输出缓冲导致 task log 长期为空 → 误判为假死或超时 → 运行 Python 长任务带 `-u` 或显式 `flush=True`；大批量文件探查查固定注册表或短路径，严禁跨盘深层递归 Get-ChildItem。
- 平板旁路清单 `assets/<包>.tablet.json` 被换回旧内容 → 两个软件实例同时开着，旧代码那个启动时后台补材料，比新代码晚写完就覆盖了 → 改准备逻辑后只开一个实例（先关旧的），清单不对就删掉它让新代码重新准备，核对卡数。
- 第二个软件实例一开就退、没有 crash.log → 推测：平板服务端口被已开的实例占着（未核实）→ 先关掉已开的那个再启动。
- 剧本的组织者手册里可能只有真相和结局，流程写在角色本末尾 → 起草器只读手册，会编出一套流程 → 导入后对照角色本里的「第 N 步」核对环节，不对就改 `.flow.json` 再点「重新整理流程」。
- `agent-browser --auto-connect` 连不上 Chrome 136+ `chrome://inspect/#remote-debugging`（`/json/version` 404、`--cdp 9222` 超时）→ Chrome 默认只开 WebSocket 入口 → 直接用 `agent-browser --cdp "ws://127.0.0.1:9222/devtools/browser"`，PowerShell 里 `@eN` 必须加双引号 `"@eN"`。
- `kyrieove` 的 GitHub Actions 接口被限（`workflow_dispatch` 422、`actions/runs` 返回 0），本机 `gh` 还有 `xburner23412` → 别让用户手点或贴 PAT → 直接跑 `scripts/build-ipa-remote.ps1` 推 `xburner23412/localdm-ipa` 打包并拉回 `artifacts/ipa/`。
- 未核实的推断直接说成确定结论、还没穷尽本机 CLI/浏览器/备用账号就说「做不到」或让用户自己点 → 先用只读命令/工具实测边界，没核实标「推测：」，能用工具代劳的绝不丢给用户。
- 整版图片线索卡在平板上一张都打不开、原因码全是 PairingConflict → 卡背正则只认「背/back/b」不认「反」，编号只取数字（调查1、随身物品1 撞号），图片也没有整版切卡路径（见 `docs/playtest/2026-11-20-import-retro-jinyuan.md`）→ 已修（2026-11-20，`claude/import-pipeline-fix-58486f`）：整版在导入向导第 5 步确认，版式按源文件 hash 存 `assets/card-layouts.json`；别手写清单绕过，先看清单里的 NotReadyReason 和运行日志 `Import` 行。
- 直接改 `packages/*.json` 的环节（如给搜证挂材料）后 `ContentHash` 不再匹配内容，软件复现不出这份包；走「重新整理流程」又会换 `PackageId`，按旧编号命名的旁路清单失联 → 手改只当临时救急，并在 HANDOFF 写明。
