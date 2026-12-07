#!/usr/bin/env node
// 拦截「只在比对模式下生效」的外观开关：app 源码里出现 parity 字样的位置只准减不准增。
// 正当的比对夹具入口（平板 parityShowcase / parityDeepLink 等）登记在 parity-flags-allow.json；
// 新文件出现 parity、或已登记文件的出现次数变多，就报红。注释不计。
//   node scripts/check-parity-flags.mjs [--root <repo>] [--update]
// --update 只在人工确认新增是夹具入口后由总设计师运行。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const root = path.resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const allowFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'parity-flags-allow.json')
const SCAN = ['apps/pc-ui/src', 'apps/tablet-rn/src', 'apps/tablet-rn/App.tsx']
const EXT = /\.(tsx?|jsx?|css)$/
const SKIP = /(__tests__|\.test\.|\.generated\.)/

function* walk(p) {
  if (!fs.existsSync(p)) return
  if (fs.statSync(p).isFile()) { yield p; return }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue
    yield* walk(path.join(p, e.name))
  }
}

export function countParity(text) {
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  return (code.match(/parity/gi) || []).length
}

const counts = {}
for (const base of SCAN) {
  for (const f of walk(path.join(root, base))) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    if (!EXT.test(rel) || SKIP.test(rel)) continue
    const n = countParity(fs.readFileSync(f, 'utf8'))
    if (n) counts[rel] = n
  }
}

const allow = fs.existsSync(allowFile) ? JSON.parse(fs.readFileSync(allowFile, 'utf8')) : {}
if (args.includes('--update')) {
  // 合并写：只覆盖本 root 下存在的文件，别的工作区登记的条目保留。
  for (const k of Object.keys(allow)) if (fs.existsSync(path.join(root, k)) && !counts[k]) delete allow[k]
  Object.assign(allow, counts)
  fs.writeFileSync(allowFile, JSON.stringify(Object.fromEntries(Object.entries(allow).sort()), null, 2) + '\n')
  console.log(`已登记 ${Object.keys(allow).length} 个文件`)
  process.exit(0)
}

const bad = Object.entries(counts).filter(([f, n]) => n > (allow[f] ?? 0))
for (const [f, n] of bad) console.log(`parity 字样新增：${f}（${allow[f] ?? 0} → ${n}）。比对专用的外观开关不准进 app；确属夹具入口请交总设计师登记。`)
process.exit(bad.length ? 1 : 0)
