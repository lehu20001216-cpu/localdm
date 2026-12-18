#!/usr/bin/env node
// 文档里的本地路径必须指向已入库的文件或目录（不查外网）。
//   node scripts/check-doc-links.mjs [--root <repo>]
// 检查已入库的 .md（跳过 .local/ 和开头标了「> 历史快照」的文档）里的两种引用：
//   Markdown 链接 [x](相对路径)；反引号里以 docs/ scripts/ apps/ src/ tests/ packaging/ .github/ .githooks/ 开头的路径。
// 路径从文档所在目录逐级往上找，任一层命中就算存在（README 里常写相对子项目根的路径）。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const root = path.resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : path.join(import.meta.dirname, '..'))
const tracked = execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
const known = new Set(tracked)
for (const f of tracked) for (let d = path.posix.dirname(f); d !== '.'; d = path.posix.dirname(d)) known.add(d)

const LINK = /\]\(([^)\s]+)\)/g
const TICK = /`((?:docs|scripts|apps|src|tests|packaging|\.github|\.githooks)\/[^`\s]*)`/g
const failures = []
for (const doc of tracked) {
  if (!doc.endsWith('.md') || doc.startsWith('.local/')) continue
  const text = fs.readFileSync(path.join(root, doc), 'utf8')
  if (text.slice(0, 400).includes('> 历史快照')) continue
  const dirs = []
  for (let d = path.posix.dirname(doc); ; d = path.posix.dirname(d)) { dirs.push(d === '.' ? '' : d); if (d === '.') break }
  text.split('\n').forEach((line, i) => {
    for (const m of [...line.matchAll(LINK), ...line.matchAll(TICK)]) {
      let p = m[1].split('#')[0].replace(/:\d+(-\d+)?$/, '').replace(/[),.，。；]+$/, '').replace(/\/$/, '')
      if (!p || /^(https?:|mailto:|[A-Za-z]:|\/|~|\$|<)/.test(p) || /[*{}<>$]/.test(p)) continue
      const hit = dirs.some(d => known.has(path.posix.normalize(path.posix.join(d, decodeURI(p)))))
      if (!hit) failures.push(`${doc}:${i + 1} 引用的 ${p} 不在仓库里：改成现有路径，或删掉这条引用。`)
    }
  })
}
for (const f of failures) console.log(f)
process.exit(failures.length ? 1 : 0)
