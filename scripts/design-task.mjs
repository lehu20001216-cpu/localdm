import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { digest } from './design-evidence.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = path.join(root, '.dev-data/design-oracle')
const file = path.join(dir, 'task.json')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const args = process.argv.slice(2)
const option = key => args.includes(key) ? args[args.indexOf(key) + 1] : undefined
const pages = option('--pages') || process.env.DESIGN_PAGES
const prior = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
const selected = pages || prior?.pages
if (!selected) {
  if (args.includes('--if-active')) process.exit(0)
  throw Error('请先指定 --pages pc/library,pc/detail')
}
const since = option('--since') || prior?.base || 'HEAD'
const base = git('rev-parse', '--verify', since + '^{commit}')
const design = path.join(root, '.local/design/第二版/第二版-电脑全部.html')
const designHash = fs.existsSync(design) ? digest(fs.readFileSync(design)) : null
const gate = ['scripts/verify-design-oracle.mjs', '--stage-gate', '--allow-pages', selected, '--since', base]
if (args.includes('--staged')) gate.push('--staged')
execFileSync(process.execPath, gate, { cwd: root, stdio: 'inherit' })
if (args.includes('--finish')) {
  if (!prior) throw Error('没有进行中的任务')
  fs.renameSync(file, path.join(dir, 'task-' + Date.now() + '.json'))
} else if (!args.includes('--check')) {
  const update = { ...prior, pages: selected, base, designHash }
  for (const key of ['goal', 'done', 'next', 'evidence', 'gaps', 'approval']) {
    const value = option('--' + key)
    if (value) update[key] = value
  }
  if (!prior || args.includes('--pages')) {
    if (selected.split(',').length > 2 && !option('--approval')) throw Error('超过两页请记录用户扩大施工范围的原话 --approval')
  }
  if (prior?.designHash && prior.designHash !== designHash && !args.includes('--refresh-design'))
    throw Error('设计原件已更新。先核对差异，再使用 --refresh-design 更新交接')
  update.updatedAt = new Date().toISOString()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(update, null, 2) + '\n')
  console.log(file, update)
} else if (prior?.designHash && prior.designHash !== designHash) {
  throw Error('本工作树记录的设计版本与当前原件不符，请重新核对')
}
