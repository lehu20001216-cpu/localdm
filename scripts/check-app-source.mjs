#!/usr/bin/env node
// app 源码与仓库文件的机械规则（提交前 check.ps1 与 CI 都跑）。每条规则报错时写明该怎么改。
//   node scripts/check-app-source.mjs [--root <repo>] [--update-parity]
// 1. 界面不用 ✓ → ← ›：状态和流向用圆点、底色、细线表达（注释不计）。
// 2. parity 字样只准减不准增：比对专用的外观开关不准进 app；夹具入口登记在 parity-flags-allow.json，
//    --update-parity 只在人工确认新增是夹具入口后由总设计师运行。
// 3. 带 #! 的脚本必须是 LF 换行（.gitattributes 全仓库 eol=lf，不准再按扩展名覆盖），否则 CRLF 检出后跑不起来。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const root = path.resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : path.join(here, '..'))
const allowFile = path.join(here, 'parity-flags-allow.json')
const SCAN = ['apps/pc-ui/src', 'apps/tablet-rn/src', 'apps/tablet-rn/App.tsx']
const EXT = /\.(tsx?|jsx?|css)$/
const SKIP = /(__tests__|\.test\.|\.generated\.)/
const BANNED_GLYPHS = /[✓✔→←›]/g

function* walk(p) {
  if (!fs.existsSync(p)) return
  if (fs.statSync(p).isFile()) { yield p; return }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue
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
const parity = {}
for (const base of SCAN) {
  for (const f of walk(path.join(root, base))) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    if (!EXT.test(rel) || SKIP.test(rel)) continue
    const code = stripComments(fs.readFileSync(f, 'utf8'))
    code.split('\n').forEach((line, i) => {
      const hit = line.match(BANNED_GLYPHS)
      if (hit) failures.push(`${rel}:${i + 1} 界面用了 ${[...new Set(hit)].join(' ')}：用户不要对号和箭头，改用圆点「·」、底色或细线。`)
    })
    const n = code.match(/parity/gi)?.length ?? 0
    if (n) parity[rel] = n
  }
}

const allow = fs.existsSync(allowFile) ? JSON.parse(fs.readFileSync(allowFile, 'utf8')) : {}
if (args.includes('--update-parity')) {
  // 合并写：只覆盖本 root 下存在的文件，别的工作区登记的条目保留。
  for (const k of Object.keys(allow)) if (fs.existsSync(path.join(root, k)) && !parity[k]) delete allow[k]
  Object.assign(allow, parity)
  fs.writeFileSync(allowFile, JSON.stringify(Object.fromEntries(Object.entries(allow).sort()), null, 2) + '\n')
  console.log(`已登记 ${Object.keys(allow).length} 个文件`)
  process.exit(0)
}
for (const [f, n] of Object.entries(parity)) {
  if (n > (allow[f] ?? 0)) failures.push(`${f} parity 字样新增（${allow[f] ?? 0} → ${n}）：比对专用的外观开关不准进 app，场景状态只由 apps/tablet-rn/src/data/parityShowcase.ts 注入数据；确属夹具入口交总设计师登记。`)
}

const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 })
let shebang = []
try { shebang = git('grep', '-lI', '-e', '^#!', '--', '.').split('\n').filter(Boolean) } catch { /* git grep 无命中时退出码 1 */ }
if (shebang.length) {
  for (const line of git('check-attr', 'eol', '--', ...shebang).split('\n').filter(Boolean)) {
    const [file, , value] = line.split(': ')
    if (value !== 'lf') failures.push(`${file} 带 #! 但换行不是 LF：.gitattributes 的「* text=auto eol=lf」被覆盖了，删掉覆盖它的那行。`)
  }
}

for (const f of failures) console.log(f)
process.exit(failures.length ? 1 : 0)
