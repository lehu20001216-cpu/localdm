#!/usr/bin/env node
// 构建后检查：产物里的字体不能依赖 node_modules 路径（真机 WebView2 里会 404 掉字体）。
// 另外确认 CSS 里引用的每个字体文件都真的发布在 dist 里。
import fs from 'node:fs'
import path from 'node:path'

const dist = path.resolve(process.argv[2] || 'dist')
if (!fs.existsSync(dist)) {
  console.error(`dist 不存在：${dist}`)
  process.exit(1)
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = fs.statSync(file)
    if (info.isDirectory()) { walk(file, out); continue }
    if (name.endsWith('.css')) out.push(file)
  }
  return out
}

const problems = []
for (const file of walk(dist)) {
  const css = fs.readFileSync(file, 'utf8')
  const relative = path.relative(dist, file)
  for (const match of css.matchAll(/url\((['"]?)([^)'"]*node_modules[^)'"]*)\1\)/g)) {
    problems.push(`${relative}: 引用了 node_modules 路径 ${match[2]}`)
  }
  for (const match of css.matchAll(/url\((['"]?)([^)'"]+\.(?:woff2?|ttf|otf))\1\)/g)) {
    const ref = match[2].split('?')[0].split('#')[0]
    if (/^(data:|https?:)/.test(ref)) continue
    const target = path.resolve(path.dirname(file), ref)
    if (!fs.existsSync(target)) problems.push(`${relative}: 字体文件缺失 ${ref}`)
  }
}

if (problems.length) {
  console.error('构建产物字体检查未通过：')
  for (const line of problems) console.error('  - ' + line)
  process.exit(1)
}
console.log(`构建产物字体检查通过：${walk(dist).length} 个 CSS 文件，无 node_modules 路径，引用资源齐全`)
