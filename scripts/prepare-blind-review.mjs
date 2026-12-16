#!/usr/bin/env node
// 生成洁净室独立盲审（Clean-Room IV&V）数据包提示词：
// 物理剔除施工方的自评说明、README 与免责理由，只把「外部设计稿 HTML + 25 条行为不变量 + 真实渲染并排图」喂给只读审查子代理。
//
// 用法：
//   视觉盲审：node scripts/prepare-blind-review.mjs --oracle-dir .dev-data/design-oracle/latest [--request "<用户原始要求>"]
//   代码盲审：node scripts/prepare-blind-review.mjs --code [--base main] [--head HEAD] [--request "<用户原始要求>"] [--out-dir <path>]

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  collectCommitIdentities,
  redactMetadataText,
  sanitizeUnifiedDiff,
  scanForMetadataLeaks,
} from './blind-review-lib.mjs'
import { assertActiveCandidate, verifyArtifactProvenance } from './provenance.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const argValue = (name, fallback = '') => {
  const idx = argv.indexOf(`--${name}`)
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
}
const repoRoot = path.resolve(argValue('repo-root', path.resolve(here, '..')))

if (argv.includes('--code')) {
  const baseRef = argValue('base', 'main')
  const headRef = argValue('head', 'HEAD')
  const git = args => spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 << 20 })

  const baseShaRes = git(['rev-parse', '--verify', `${baseRef}^{commit}`])
  if (baseShaRes.status !== 0) {
    console.error(`无法解析基线引用：${baseRef}`)
    process.exit(2)
  }
  const headShaRes = git(['rev-parse', '--verify', `${headRef}^{commit}`])
  if (headShaRes.status !== 0) {
    console.error(`无法解析目标引用：${headRef}`)
    process.exit(2)
  }
  const baseSha = baseShaRes.stdout.trim()
  const headSha = headShaRes.stdout.trim()

  const diffRes = git(['diff', '--no-ext-diff', '--binary', `${baseSha}...${headSha}`])
  if (diffRes.status !== 0) {
    console.error(`生成代码 diff 失败：${diffRes.stderr || diffRes.stdout}`)
    process.exit(2)
  }
  const filesRes = git(['diff', '--name-status', `${baseSha}...${headSha}`])
  const changedFiles = (filesRes.stdout || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)

  const branchRes = git(['rev-parse', '--abbrev-ref', headRef])
  const rawHeadBranch = branchRes.status === 0 ? branchRes.stdout.trim() : ''
  const identities = collectCommitIdentities(repoRoot, baseSha, headSha)
  const worktreePaths = [repoRoot]

  const sanitizedDiff = sanitizeUnifiedDiff(diffRes.stdout || '', { worktreePaths })
  const reviewToken = `code-${crypto.randomBytes(4).toString('hex')}`
  const outDir = path.resolve(
    argValue('out-dir', path.join(repoRoot, '.dev-data', 'blind-review-code', reviewToken)),
  )
  fs.mkdirSync(outDir, { recursive: true })

  const patchPath = path.join(outDir, 'diff.patch')
  fs.writeFileSync(patchPath, sanitizedDiff, 'utf8')

  const rawRequest =
    argValue('request', '') ||
    '按用户需求与仓库工程规范完成改动，保持行为不变量与既有测试完整通过。'
  const safeRequest = redactMetadataText(rawRequest, {
    names: identities.names,
    emails: identities.emails,
    headBranch: rawHeadBranch,
    worktreePaths,
  })

  const codePacket = [
    '# Clean-Room IV&V 代码盲审任务卡（只读对抗审查）',
    '',
    '你是独立代码盲审员（Clean-Room IV&V Reviewer）。你没有改过任何代码，严禁读取施工方自评总结、交接文档或推测作者/工具身份，只依据用户原始指令、行为不变量、编码规范与脱敏 diff 做出判断。',
    '',
    '## 1. 用户原始指令',
    safeRequest,
    '',
    '## 2. 唯一准许读取的客观证据（严禁读施工方自评或免责说明）',
    '- 行为安全不变量：`docs/INVARIANTS.md`',
    '- 编码与审查规范：`CODING_STANDARDS.md`',
    '- 盲审与审计边界政策：`docs/BLIND_REVIEW_POLICY.md`',
    `- 脱敏代码补丁（已剥离作者、邮箱、分支名与工作树路径）：\`diff.patch\`（共 ${changedFiles.length} 个文件变更）`,
    '',
    '### 变更文件清单',
    ...(changedFiles.length ? changedFiles.map(f => `- \`${f}\``) : ['- （无文件变更）']),
    '',
    '## 3. 你的审查职责（零豁免权）',
    '1. 逐行审阅 `diff.patch`，核查逻辑正确性、边界条件、并发/安全隐患与回归风险。',
    '2. 对照 `docs/INVARIANTS.md` 与 `CODING_STANDARDS.md` 核验行为底线、隐私边界与工程红线，确认未削弱或跳过既有测试与门禁。',
    '3. 不得采信任何施工方自评话术；凡存在未解决缺陷或违规项，一律列为阻塞项。',
    '4. 输出结构：首行直接给出 `盲审结论：通过 / 驳回（阻塞项 N 条）`，随后逐条列出文件、行号与技术依据。',
  ].join('\n')

  const diffLeaks = scanForMetadataLeaks(sanitizedDiff, {
    kind: 'diff',
    emails: identities.emails,
    headBranch: rawHeadBranch,
    worktreePaths,
  })
  const packetLeaks = scanForMetadataLeaks(codePacket, {
    kind: 'packet',
    names: identities.names,
    emails: identities.emails,
    headBranch: rawHeadBranch,
    worktreePaths,
  })
  if (diffLeaks.length || packetLeaks.length) {
    console.error('代码盲审包检测到元数据泄漏，已中止输出：')
    for (const l of [...diffLeaks.map(x => ({ f: 'diff.patch', ...x })), ...packetLeaks.map(x => ({ f: 'packet.md', ...x }))]) {
      console.error(`  - ${l.f}:${l.line} [${l.rule}] ${l.detail}`)
    }
    process.exit(1)
  }

  fs.writeFileSync(path.join(outDir, 'packet.md'), codePacket + '\n', 'utf8')
  console.log(codePacket)
  console.log(`\n[blind-review] 脱敏补丁已写入：${patchPath}`)
  process.exit(0)
}

if (!argValue('oracle-dir')) throw Error('请明确指定本次印样目录 --oracle-dir')
if (!argv.includes('--skip-ssot')) {
  assertActiveCandidate(repoRoot, {
    allowDirty: argv.includes('--allow-dirty') ? true : undefined,
    requireSsot: argv.includes('--require-ssot'),
  })
}
const oracleDir = path.resolve(argValue('oracle-dir'))
const verdictPath = path.join(oracleDir, 'verdict.json')
if (!fs.existsSync(verdictPath)) {
  console.error(`找不到机器真值核验输出：${verdictPath}（请先运行 node scripts/verify-design-oracle.mjs --live）`)
  process.exit(2)
}
verifyArtifactProvenance(repoRoot, oracleDir, { allowDirty: argv.includes('--allow-dirty') })

const verdict = JSON.parse(fs.readFileSync(verdictPath, 'utf8'))
const pairImages = fs
  .readdirSync(oracleDir)
  .filter(f => f.endsWith('-pair.png') || f.startsWith('proof-sheet-'))
  .sort()
  .map(f => path.join(oracleDir, f))

const userRequest =
  argValue('request', '') ||
  '按第二版设计稿还原界面布局架构、交互构件、主按钮圆印/拨盘形态、字体层级与动效，同时完整保留 docs/INVARIANTS.md 的行为底线。'

const packet = [
  '# Clean-Room IV&V 独立盲审任务卡（只读对抗审查）',
  '',
  '你是独立验收盲审员（Clean-Room IV&V Reviewer）。你没有改过任何代码，也严禁读取施工方编写的任何自评总结、交接文档或「不能按稿硬套」解释。',
  '',
  '## 1. 用户原始指令',
  userRequest,
  `采集方式 ${verdict.mode}，范围 ${verdict.results.map(r => r.pageId).join("、")}。synthetic 使用模拟数据，rn-web 是浏览器；只认真实宿主记录证明 WebView2。`,
  '',
  '## 2. 唯一准许读取的客观证据（严禁读施工方 README / 解释文档）',
  `- 电脑端设计真值原件：\`${path.join(repoRoot, '.local/design/第二版/第二版-电脑全部.html')}\` 及 \`新页/电脑.js\``,
  `- 平板端设计真值原件：\`${path.join(repoRoot, '.local/design/第二版/第二版-平板全部.html')}\` 及 \`新页/平板.js\``,
  `- 行为安全不变量：\`${path.join(repoRoot, 'docs/INVARIANTS.md')}\``,
  `- 已批准偏离豁免账本（仅有用户日期与原话的才算数）：\`${path.join(repoRoot, 'scripts/design-waivers.json')}\`（当前生效 ${verdict.activeWaivers?.length ?? 0} 条）`,
  '- 机器生成的「左：第二版设计稿｜右：当前构建画面」并排实拍印样（逐张用 read_file 看图比对）：',
  ...pairImages.map(img => `  - \`${img}\``),
  '',
  '## 3. 你的审查职责（零豁免权）',
  '1. 逐张打开上面的 `*-pair.png` 与 `proof-sheet-*.png`，直接用肉眼对比左栏设计稿与右栏当前构建画面：布局骨架、字号比重、留白位置、主按钮形态（圆印/拨盘 vs 旧药丸）、控件形态（声波画廊/封面轮播 vs 旧下拉框/多行小色块）是否真正同源。',
  '2. 对照 `docs/INVARIANTS.md` 检查相关页面的核心入口、手势与隐私/公开边界有无遗漏。',
  '3. 你拥有 **零偏离豁免权**：凡右栏与左栏存在未经 `scripts/design-waivers.json` 登记的结构、构件或明显视觉层级差异，一律列为「未获批偏离项（阻塞放行）」，严禁替施工方找借口放行。',
  '4. 输出结构：首行直接给出 `盲审结论：通过 / 驳回（未获批偏离 N 项）`，随后按页面逐条列出肉眼可见差异与是否建议呈交用户签字。',
].join('\n')

console.log(packet)
