#!/usr/bin/env node
// 生成洁净室独立盲审（Clean-Room IV&V）数据包提示词：
// 物理剔除施工方的自评说明、README 与免责理由，只把「外部设计稿 HTML + 25 条行为不变量 + 真实渲染并排图」喂给只读审查子代理。
//
// 用法：node scripts/prepare-blind-review.mjs --oracle-dir .dev-data/design-oracle/latest [--request "<用户原始要求>"]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertActiveCandidate, verifyArtifactProvenance } from './provenance.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const argv = process.argv.slice(2)
const argValue = (name, fallback = '') => {
  const idx = argv.indexOf(`--${name}`)
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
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
