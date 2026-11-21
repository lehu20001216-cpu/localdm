---
name: prepare-script
description: 准备一本新剧本再导入 LocalDm：起草分类、流程、卡图版式和卡数，交独立检查者核对，分歧给用户拍板，定稿后用 --import-script 导进真实数据目录。用户说「准备剧本」「导入新剧本」「重建某本剧本」或给出 stories\<名字> 加人数时使用。
---

# 准备剧本

剧本在导入软件之前由两个 AI 准备好、核对好，用户只对分歧拍板。软件只负责导入和开局。背景见 `docs/prepare/script-preparation-workflow.md`。

## 输入

- 剧本文件夹 `stories\<名字>`，玩家人数 N。
- 剧本名 `<剧本名>`：同一本重建时，用剧本库里已有的 Title（grep `packages/*.json` 的 `"Title"`，值是 `\u` 转义的），否则替换不到旧包。

## 守则（每一步都适用）

- **汇报只写页码、通过或不通过、数字。** 用户可能是这局的玩家：给用户看的文字、提交信息、仓库文档里不出现剧情、角色秘密、卡面文字、真相。
- **工作文件全放 `artifacts/prepare/<剧本名>/`**（已 gitignore）。含原文句子的文件只在这里。
- **规则对任何剧本通用。** 这本特殊的地方写进这本的流程声明，不改软件代码、不写专属提示词。
- **页码只用一种写法：「平板第 N 页（印刷 M 页）」。** 平板页序 = 该分组文件按文件名自然排序（`2.jpg` 在 `10.jpg` 前）后的序号，PDF 按页序；印刷页码是纸面上印的数字，没印写「无」。
- **对着原图读。** 识别缓存（`%LOCALAPPDATA%\LocalDm\ocr-cache\<文件 sha256>.json`）只用来定位，句子和数字以图片为准：图片用 Read 看，PDF 用 Read 的 `pages`。

## 第 1 步：识别（只在缓存里缺文件时做）

`--import-script` 只读识别缓存，不跑 OCR。新剧本先跑一次识别，结果放临时数据目录，再把缓存并进真实目录：

```powershell
dotnet run --project tools/LocalDm.Probe -- --build-package --story "stories\<名字>" --players N --data artifacts\prepare\<剧本名>\ocr-data --out artifacts\prepare\<剧本名>\ocr-data --blank-ok
Copy-Item artifacts\prepare\<剧本名>\ocr-data\ocr-cache\*.json "$env:LOCALAPPDATA\LocalDm\ocr-cache\"
```

提示「多个分组像是组织者手册」时加 `--organizer <任一个>`，识别结果不受影响。

**完成标准**：第 4 步试导入不再报「识别缓存里没有这些文件」。

## 第 2 步：起草

读全部原件：手册、真相、每个角色本的每一页、每张线索卡的两面。交出四样，都放 `artifacts/prepare/<剧本名>/`：

1. **分类** `classification.md`：剧本文件夹下每个分组（叶子目录）归哪类——`Role` 角色本 / `Organizer` 组织者手册 / `Truth` 真相 / `Material` 线索卡 / `Ignore` 不入包；专属卡逐张写归哪个角色（角色 = 角色本分组名）和依据页码。
2. **流程** `<剧本名>.flow.json` 和 `flow-evidence.md`。
   - `flow.json` 结构照抄 `%LOCALAPPDATA%\LocalDm\packages\` 下任一 `*.flow.json`。`Layering.GroupKinds` 必须列全第 1 项的每个分组，命令遇到没列的分组会停。
   - 环节 `Kind` 取 `Read`、`Intro`、`Search`、`Talk`、`Vote`、`Reveal`、`Review`。`SourceRef` 只写出处和页码，例如「角色本·<角色> 平板第 12 页（印刷 11 页）」。
   - `Hint` 写这一步玩家做什么、怎么玩，用自己的话写。
   - `Conditions` 只写什么时候可以进入下一步。
   - `flow-evidence.md` 按环节逐条列：原文句子、出处（手册还是哪个角色本）、页码。规则写在角色本末尾的剧本也要找全，别只读手册。
3. **卡图和版式** `layouts.json`：格式同 `%LOCALAPPDATA%\LocalDm\assets\card-layouts.json`，即 `{ "<列表面文件 sha256>": [整版, ...] }`。
   - 一张卡一个文件的不用写。
   - 整版图要写 `Rows`、`Columns`，以及原图像素坐标下的 `BackRegion`、`FaceRegion`；PDF 按 192dpi。
   - 卡面在另一张图时写 `FaceFileHash`；正反左右对调时写 `FaceMirrored`。
   - 专属卡写 `RequiresGrant: true`，`Recipients` 写成 `{"r<行>c<列>": "<角色本分组名>"}`。
   - 不进平板的物理标记写 `ExcludeFromTablet`。
4. **卡数清单** `counts.md`：每组按原件数出应有几张、其中专属几张，并写怎么数的（哪几个文件、每版几格）。

识别没出字的文件（第 1 步报告里「没有识别出文字」那一行）逐个看图，确认是插图、纯图卡或空白页，写进 `classification.md`；有这种文件时第 3、6 步命令加 `--blank-ok`。

**完成标准**：每个分组都有类别；每个环节都在 `flow-evidence.md` 里有原文句子和页码；`counts.md` 每组有数字。

## 第 3 步：试导入（不碰真实数据）

```powershell
$t = "artifacts\prepare\<剧本名>\dryrun"
New-Item -ItemType Directory -Force "$t\assets" | Out-Null
Copy-Item "$env:LOCALAPPDATA\LocalDm\assets\card-layouts.json" "$t\assets\" -ErrorAction SilentlyContinue
Copy-Item -Recurse "$env:LOCALAPPDATA\LocalDm\ocr-cache" $t
dotnet run --project tools/LocalDm.Probe -- --import-script --story "stories\<名字>" --flow artifacts\prepare\<剧本名>\<剧本名>.flow.json --title <剧本名> --players N --layouts artifacts\prepare\<剧本名>\layouts.json --data $t | Tee-Object artifacts\prepare\<剧本名>\dryrun-report.txt
```

- 报告存在 `dryrun-report.txt`，第 4 步要交给检查者。
- 报告给出：环节数，每组卡数、可用数、专属数。和 `counts.md` 逐组对。
- 切好的卡图在 `$t\assets\<指纹目录>\cards\`，清单是 `$t\assets\<包号>.tablet*.json`：每张卡的 `FrontAssetId`、`BackAssetId` 指向 `Assets[...]` 的 `RelativePath`。随机抽查每组的正反面配对，专属卡全部查。
- 命令报「和手册/真相原文连续重合 7 字以上」时，改写那几步的 `Hint` 或 `Conditions` 后重跑。软件会把照抄当剧透藏掉。

- 手册按页分层：规则页放 `PublicPageRefs`（AI 主持人中途能读），真相页放 `TruthPageRefs`（揭晓后才读），只给主持人的页放 `HostOnlyPageRefs`。平板上手册永远全开，分层只管 AI 主持人什么时候能读到哪页。
- 公共页要确认过才生效，否则报「能开局：否：PUBLIC_LAYER_REVIEW_REQUIRED」。试导入先不带 `--confirm-public`；第 4 步检查者核过分页（没有真相页混进公共页）之后，第 3、6 步命令加 `--confirm-public`。

**完成标准**：命令退出码 0；报告「能开局：是」（第 4 步之前可以是 PUBLIC_LAYER_REVIEW_REQUIRED）；每组卡数等于 `counts.md`；可用数等于卡数；专属数等于第 2 步分类里的专属张数。

## 第 4 步：核对（独立检查者）

另起一个检查者：子代理，或另一个会话。只给它：

- 原件路径 `stories\<名字>`；
- 成品：`classification.md`、`<剧本名>.flow.json`、`flow-evidence.md`、`counts.md`、`dryrun-report.txt` 和 `dryrun` 目录。

**不给**起草时的理由、笔记和对话。

让它把审查意见写进 `review.md`，分三项，每条意见带页码和原图路径：

1. **查漏**：从原文出发，逐页读手册和每个角色本的流程、规则部分。原文写了、流程没写的环节或规则都列出来。
2. **查依据**：逐条看 `flow-evidence.md`。句子是不是真在标的那一页？`Hint`、`Conditions` 的意思有没有偏离原文？推进条件里是不是混进了玩法规则？
3. **查数量**：对着原件重数每组卡数和专属卡归属，与 `counts.md` 和试导入报告对。每组线索卡是否在原文说的那一步发放（环节的 `MaterialIds`），有没有哪组哪一步都没发。
4. **查分层**：手册每页的分层对不对，公共页里有没有真相。

**完成标准**：三项都写了结论（通过，或问题列表）；每条问题能定位到页码和图片。

## 第 5 步：分歧交用户拍板

起草者逐条回应 `review.md`：认同的直接改，改完回第 3 步重跑；不认同的列进 `disputes.md`。

给用户的每条分歧只写四样，不写剧情：

- 平板第 N 页（印刷 M 页）；
- 原图绝对路径；
- 起草方的说法；
- 检查方的说法。

两边的说法用结构描述，例如「第 3 步是否应拆成两步」「这组应有 12 张还是 13 张」「这张专属卡归哪个角色本」。没有分歧就跳过这一步。

## 第 6 步：定稿导入

按拍板改完、第 3 步重跑通过后，导进真实数据目录。不带 `--data` 就是 `%LOCALAPPDATA%\LocalDm`：

```powershell
dotnet run --project tools/LocalDm.Probe -- --import-script --story "stories\<名字>" --flow artifacts\prepare\<剧本名>\<剧本名>.flow.json --title <剧本名> --players N --layouts artifacts\prepare\<剧本名>\layouts.json
```

- 同名旧包、它的平板清单和绑它的局会挪进 `%LOCALAPPDATA%\LocalDm\backup-replaced-<时间>\`，存档库整库留底，可以恢复。
- 导入前关掉软件：软件开着时可能用旧代码补写平板清单。
- 汇报只写：新包号、环节数、各组卡数/可用数/专属数、替换掉的旧包号、备份目录。
- 请用户在 PC 剧本库打开这本的详情页，确认能不能玩、东西齐不齐。

## 验收标准

- 流程每一步都有原文句子和页码，检查者逐条核对过。
- 从原文出发反查，没有漏掉的规则或环节。
- 页码统一写成「平板第 N 页（印刷 M 页）」，不能混用两套编号。
- 每组卡数等于原件卡数，平板上全部能打开，专属卡归属正确。
- 包里每个环节的提示、条件都不和手册原文连续重合 7 个字以上（`FlowSpoilerCheck` 会把这种照抄当成剧透藏掉；`--import-script` 遇到会停）。
- 推进条件只写「什么时候可以进入下一步」，玩法规则写进环节说明。
- 剧本库里同一本剧本只有一份。

**流程对不对以检查者对着原文的核对为准。** 校验器和导入命令不报错，只说明格式对。

## 禁止

- 为某一本剧本写专属规则、专属提示词或改软件代码。
- 在汇报、提交、仓库文档里出现剧情。
- 只凭「校验器没报错」就说流程正确。
