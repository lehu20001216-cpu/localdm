#!/usr/bin/env node
// app 源码与仓库文件的机械规则（全量检查与 CI 执行）。每条规则报错时写明该怎么改。
//   node scripts/check-app-source.mjs [--root <repo>]
// 0. 界面不用 ✓ ✔ → ← ›（apps/pc-ui/src、apps/tablet-rn/src，注释和测试不计）。
// 1. 带 #! 的脚本必须是 LF 换行（.gitattributes 全仓库 eol=lf，不准再按扩展名覆盖），否则 CRLF 检出后跑不起来。
// 2. 禁止在 apps/ 测试中用 toHaveScreenshot 建立自指视觉快照基线；视觉还原一律走外部设计真值 scripts/verify-design-oracle.mjs。
// 3. scripts/design-waivers.json 中的每条豁免必须带真实用户批准日期（YYYY-MM-DD）与用户原话（userQuote），严禁施工方/验收方自填免责。
// 4. 禁止重新引入已淘汰的旧仿写壳文件（如 apps/pc-ui/src/styles/v2-stage.css）。
// 5. 禁止跨端源码读取测试：apps/pc-ui 测试不得读取 apps/tablet-rn，apps/tablet-rn 测试不得读取 apps/pc-ui。
// 6. 禁止测试锁死历史 Git 提交 SHA（如 git merge-base、硬编码 40 位 commit SHA）或禁止删除测试文件的自锁断言（如 Assert.NotEqual("D", ...)）。
// 7. 校验 .chatgpt-review.json：拒绝过期仓库 slug（kyrieove/localdm）、禁止在未启用 blind-diff 模式时开启 post_comment、要求 notes 包含盲审规则，并在存在 GitHub origin 时校验 repo 一致性。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DEFAULT_RETIRED_PATTERNS } from './provenance.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const root = path.resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : path.join(here, '..'))

function* walk(p) {
  if (!fs.existsSync(p)) return
  if (fs.statSync(p).isFile()) { yield p; return }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'bin' || e.name === 'obj' || e.name === 'dist') continue
    yield* walk(path.join(p, e.name))
  }
}

// 去掉注释但保留换行，报错行号仍对得上原文件。
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ''))
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

const failures = []

// 0. 界面不用 ✓ ✔ → ← ›：状态和流向用圆点、底色、细线表达（注释和测试不计）。
for (const base of ['apps/pc-ui/src', 'apps/tablet-rn/src', 'apps/tablet-rn/App.tsx']) {
  for (const f of walk(path.join(root, base))) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    if (!/\.(tsx?|jsx?|css)$/.test(rel) || /(__tests__|\.test\.|\.generated\.)/.test(rel)) continue
    stripComments(fs.readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
      const hit = line.match(/[✓✔→←›]/g)
      if (hit) failures.push(`${rel}:${i + 1} 界面用了 ${[...new Set(hit)].join(' ')}：用户不要对号和箭头，改用圆点「·」、底色或细线。`)
    })
  }
}

// 1. 拦截自指视觉快照（toHaveScreenshot 自己拍自己当基线）
for (const e2eBase of ['apps/pc-ui/e2e', 'apps/tablet-rn']) {
  for (const f of walk(path.join(root, e2eBase))) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    if (rel.includes('.spec.ts-snapshots/') && rel.endsWith('.png')) {
      failures.push(`${rel} 残留自指视觉快照 PNG：禁止用分支自截图建基线，请删除并改用 node scripts/verify-design-oracle.mjs 对照外部设计稿真值。`)
      continue
    }
    if (!/\.(spec|test)\.[jt]sx?$/.test(rel)) continue
    const code = stripComments(fs.readFileSync(f, 'utf8'))
    code.split('\n').forEach((line, i) => {
      if (/\btoHaveScreenshot\s*\(/.test(line)) {
        failures.push(`${rel}:${i + 1} 禁止调用 toHaveScreenshot 建立自指快照：自截图自比会造成旧壳假通过，请改用 node scripts/verify-design-oracle.mjs 对照外部设计稿。`)
      }
    })
  }
}

// 2. 校验设计真值偏离豁免账本（零自批豁免权）
const waiverFile = path.join(root, 'scripts', 'design-waivers.json')
if (!fs.existsSync(waiverFile)) {
  failures.push('缺少 scripts/design-waivers.json：设计偏离豁免账本不可删除。')
} else {
  try {
    const ledger = JSON.parse(fs.readFileSync(waiverFile, 'utf8'))
    if (!Array.isArray(ledger.approvedWaivers)) {
      failures.push('scripts/design-waivers.json 缺少 approvedWaivers 数组。')
    } else {
      const placeholderRe = /^(todo|tbd|none|n\/a|auto|agent|dot|self|暂定|待定|自动|免责)$/i
      ledger.approvedWaivers.forEach((w, idx) => {
        const tag = `scripts/design-waivers.json#${idx + 1}`
        if (!w || typeof w !== 'object') {
          failures.push(`${tag} 格式非法。`)
          return
        }
        if (typeof w.page !== 'string' || !/^(pc|rn)\/[a-z0-9-]+$/.test(w.page)) {
          failures.push(`${tag} page 必须形如 pc/library 或 rn/pick。`)
        }
        if (typeof w.ruleId !== 'string' || w.ruleId.trim().length < 3) {
          failures.push(`${tag} 缺少明确的 ruleId。`)
        }
        if (typeof w.approvedByUserOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.approvedByUserOn)) {
          failures.push(`${tag} 缺少用户批准日期 approvedByUserOn (YYYY-MM-DD)：施工方与验收方无权自批豁免。`)
        }
        if (typeof w.userQuote !== 'string' || w.userQuote.trim().length < 4 || placeholderRe.test(w.userQuote.trim())) {
          failures.push(`${tag} 缺少真实用户批准原话 userQuote：未经用户明确批准严禁写入豁免。`)
        }
      })
    }
  } catch (e) {
    failures.push(`scripts/design-waivers.json JSON 解析失败：${e.message}`)
  }
}

// 3. 拦截已淘汰旧仿写壳（如 v2-stage.css）
for (const retired of DEFAULT_RETIRED_PATTERNS) {
  if (fs.existsSync(path.join(root, retired))) {
    failures.push(`检测到已淘汰的旧仿写壳文件 ${retired}：严禁重新引入或保留已淘汰旧壳。`)
  }
}

// 4. 禁止跨端源码读取测试（apps/pc-ui 测试不得读取 apps/tablet-rn；apps/tablet-rn 测试不得读取 apps/pc-ui）
const CROSS_APP_RULES = [
  {
    dir: 'apps/pc-ui',
    forbidden: /(?:apps[\\/]+tablet(?:-rn)?|\.\.[\\/]+tablet(?:-rn)?)\b|['"`]tablet-rn['"`]|\b(?:path\.)?(?:join|resolve)\s*\([^)]*['"`]tablet['"`]|['"`](?:\.\.|apps)['"`]\s*,\s*['"`]tablet['"`]/i,
    multilineForbidden: /\b(?:path\.)?(?:join|resolve)\s*\([^)]*['"`]tablet['"`]/is,
    label: 'apps/tablet-rn',
  },
  {
    dir: 'apps/tablet-rn',
    forbidden: /(?:apps[\\/]+pc-ui|\.\.[\\/]+pc-ui)\b|['"`]pc-ui['"`]/i,
    label: 'apps/pc-ui',
  },
]
for (const rule of CROSS_APP_RULES) {
  for (const f of walk(path.join(root, rule.dir))) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    const isTestFile = /\.(test|spec)\.[jt]sx?$/.test(rel) || rel.includes('/__tests__/')
    if (!isTestFile) continue
    const code = stripComments(fs.readFileSync(f, 'utf8'))
    let matchedLine = false
    code.split('\n').forEach((line, i) => {
      if (rule.forbidden.test(line)) {
        matchedLine = true
        failures.push(`${rel}:${i + 1} 禁止跨端源码读取测试：${rule.dir} 测试不得引用或读取 ${rule.label} 下的源码。`)
      }
    })
    if (!matchedLine && rule.multilineForbidden) {
      const m = rule.multilineForbidden.exec(code)
      if (m) {
        const lineNo = code.slice(0, m.index).split('\n').length
        failures.push(`${rel}:${lineNo} 禁止跨端源码读取测试：${rule.dir} 测试不得引用或读取 ${rule.label} 下的源码。`)
      }
    }
  }
}

// 5. 禁止测试硬编码历史 Git 提交 SHA、git merge-base 或禁止删除测试文件的自锁门禁
const TEST_FILE_RE = /(\.(test|spec)\.[jt]sx?$|\.(?:cs)$)/
const GIT_MERGE_BASE_RE = /\bgit\s+merge-base\b|["']merge-base["']/i
const DELETE_BAN_RE = /\bAssert\.(?:NotEqual|DoesNotContain)\s*\(\s*"D"\s*,|\bexpect\s*\([^)]*\)\s*\.not\.(?:toBe|toEqual|toStrictEqual|toContain)\s*\(\s*['"`]D['"`]\s*\)|\bassert\.not(?:Strict)?Equal\s*\([^)]*,\s*['"`]D['"`]\s*\)/
const COMMIT_SHA_40_RE = /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/gi
const REPEATED_HEX_RE = /^(.)\1{39}$/i

for (const testRoot of ['tests', 'apps/pc-ui', 'apps/tablet-rn']) {
  for (const f of walk(path.join(root, testRoot))) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    const isTestFile = testRoot === 'tests'
      ? TEST_FILE_RE.test(rel)
      : (/\.(test|spec)\.[jt]sx?$/.test(rel) || rel.includes('/__tests__/'))
    if (!isTestFile) continue
    const code = stripComments(fs.readFileSync(f, 'utf8'))
    code.split('\n').forEach((line, i) => {
      if (GIT_MERGE_BASE_RE.test(line)) {
        failures.push(`${rel}:${i + 1} 禁止在测试中调用 git merge-base 锁死历史提交祖先。`)
      }
      if (DELETE_BAN_RE.test(line)) {
        failures.push(`${rel}:${i + 1} 禁止在测试中写删文件自锁门禁（如 Assert.NotEqual("D", ...)、Assert.DoesNotContain("D", ...) 或 expect(...).not.toBe("D")）。`)
      }
      const shas = line.match(COMMIT_SHA_40_RE)
      if (shas && shas.some(s => !REPEATED_HEX_RE.test(s) && /[a-f]/i.test(s) && /\d/.test(s))) {
        failures.push(`${rel}:${i + 1} 禁止在测试中硬编码 40 位历史 Git commit SHA（${shas[0].slice(0, 12)}…）。`)
      }
    })
  }
}

const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 })

// 6. 校验 .chatgpt-review.json 仓库标识与盲审护栏
const reviewConfigFile = path.join(root, '.chatgpt-review.json')
if (fs.existsSync(reviewConfigFile)) {
  try {
    const cfg = JSON.parse(fs.readFileSync(reviewConfigFile, 'utf8'))
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
      failures.push('.chatgpt-review.json 必须为 JSON 对象。')
    } else {
      const repoSlug = typeof cfg.repo === 'string' ? cfg.repo.trim() : ''
      if (!repoSlug || !/^[^/\s]+\/[^/\s]+$/.test(repoSlug)) {
        failures.push('.chatgpt-review.json 的 repo 必须为有效的 owner/repo 格式。')
      } else {
        if (repoSlug.toLowerCase() === 'kyrieove/localdm') {
          failures.push('.chatgpt-review.json 的 repo 仍为过期仓库 kyrieove/localdm，请改为当前仓库（lehu20001216-cpu/localdm）。')
        }
        try {
          const originUrl = git('remote', 'get-url', 'origin').trim()
          const match = originUrl.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/i)
          if (match && match[1].toLowerCase() !== repoSlug.toLowerCase()) {
            failures.push(`.chatgpt-review.json 的 repo (${repoSlug}) 与 git remote origin (${match[1]}) 不一致。`)
          }
        } catch {
          // 无 origin 远端（如本地测试仓库或分离检出）时跳过 origin 一致性比对
        }
      }

      const hasBlindDiffMode = cfg.blind_diff === true || String(cfg.mode || '').toLowerCase() === 'blind-diff'
      if (cfg.post_comment === true && !hasBlindDiffMode) {
        failures.push('.chatgpt-review.json 禁止在未启用 blind-diff 模式时设置 post_comment: true（请设为 false 或启用 blind-diff）。')
      }

      const notes = Array.isArray(cfg.notes) ? cfg.notes : []
      const hasBlindNote = notes.some(n => typeof n === 'string' && /盲审|blind[\s-]*review|去标识/i.test(n))
      if (!hasBlindNote) {
        failures.push('.chatgpt-review.json 的 notes 缺少匿名盲审（Clean-Room IV&V）规则说明。')
      }
    }
  } catch (e) {
    failures.push(`.chatgpt-review.json JSON 解析失败：${e.message}`)
  }
}
let shebang = []
try { shebang = git('grep', '-lI', '-e', '^#!', '--', '.').split('\n').filter(Boolean) } catch { /* git grep 无命中时退出码 1 */ }
if (shebang.length) {
  for (const line of git('check-attr', 'eol', '--', ...shebang).split('\n').filter(Boolean)) {
    const [file, , value] = line.split(': ')
    if (value !== 'lf') failures.push(`${file} 带 #! 但换行不是 LF：.gitattributes 的「* text=auto eol=lf」被覆盖了，删掉覆盖它的那行。`)
  }
}

for (const line of git('ls-files', '--stage', '--', '.githooks').split('\n').filter(Boolean)) {
  const [meta, file] = line.split('\t')
  const mode = meta.split(' ')[0]
  if (!file || /\.(md|txt|json)$/i.test(file)) continue
  if (mode !== '100755') {
    failures.push(`${file} Git 索引权限为 ${mode}（应为 100755），Linux/macOS 会静默跳过该钩子：请执行 git update-index --chmod=+x ${file}`)
  }
}

// 8. 拦截 scripts/ 中孤立假设子包独立 node_modules/.bin/（未适配 pnpm 单仓提升）
for (const f of walk(path.join(root, 'scripts'))) {
  const rel = path.relative(root, f).split(path.sep).join('/')
  if (rel.startsWith('scripts/archive/') || !/\.(ps1|mjs|cjs|js|sh)$/i.test(rel)) continue
  if (rel === 'scripts/check-app-source.mjs') continue
  const text = fs.readFileSync(f, 'utf8')
  if (/apps[/\\](?:pc-ui|tablet-rn)[/\\]node_modules[/\\]\.bin/i.test(text)) {
    const hasRootFallback = /['"]node_modules[/\\]\.bin/i.test(text)
    if (!hasRootFallback) {
      failures.push(`${rel} 硬编码了子包 node_modules/.bin 路径而缺少仓根 node_modules/.bin 回退（仓库已迁移 pnpm 单仓）。`)
    }
  }
}

// 9. 拦截活跃文档中残留的过期 npm --prefix apps/ 命令（前端单仓已统一为 pnpm）
const docTargets = [path.join(root, 'CLAUDE.md')]
const docsDir = path.join(root, 'docs')
if (fs.existsSync(docsDir)) {
  for (const e of fs.readdirSync(docsDir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.md')) docTargets.push(path.join(docsDir, e.name))
  }
}
for (const f of docTargets) {
  if (!fs.existsSync(f)) continue
  const text = fs.readFileSync(f, 'utf8')
  if (/^>\s*历史快照/m.test(text.slice(0, 400))) continue
  const rel = path.relative(root, f).split(path.sep).join('/')
  text.split('\n').forEach((line, i) => {
    if (/\bnpm\s+--prefix\s+apps[/\\]/i.test(line)) {
      failures.push(`${rel}:${i + 1} 仍残留过期 npm --prefix apps/ 命令：仓库已迁移 pnpm 单仓，请改用 pnpm --filter <pkg> run ...。`)
    }
  })
}

for (const f of failures) console.log(f)
process.exit(failures.length ? 1 : 0)
