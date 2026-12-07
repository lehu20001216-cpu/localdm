#!/usr/bin/env node
// 把产物 CSS 里指向 node_modules（本工作区是 junction → 主检出绝对路径）的字体引用，
// 换成随产物发布的文件。真机 WebView2 只认产物目录里的东西，这类路径在真机上必 404。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const dist = path.resolve(process.argv[2] || 'dist')
const fontDir = path.join(dist, 'assets', 'fonts')

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = fs.statSync(file)
    if (info.isDirectory()) { walk(file, out); continue }
    if (name.endsWith('.css')) out.push(file)
  }
  return out
}

if (!fs.existsSync(dist)) {
  console.error(`dist 不存在：${dist}`)
  process.exit(1)
}

let copied = 0
let rewritten = 0
for (const file of walk(dist)) {
  const css = fs.readFileSync(file, 'utf8')
  const next = css.replace(/url\((['"]?)([^)'"]*node_modules[^)'"]*)\1\)/g, (whole, _quote, ref) => {
    const withoutQuery = ref.split('?')[0].split('#')[0]
    // vite 写出来的是「一串 ../ + 主检出盘符绝对路径」，win32.resolve 不会把中段的 D: 当根，
    // 所以先剥掉 ../ 前缀再判盘符。
    const stripped = withoutQuery.replace(/^(\.\.[\\/])+/, '')
    const source = /^[A-Za-z]:[\\/]/.test(stripped) ? stripped : path.resolve(path.dirname(file), withoutQuery)
    if (!fs.existsSync(source)) {
      console.error(`引用指向不存在的文件：${ref}`)
      process.exit(1)
    }
    const ext = path.extname(source)
    const name = `${path.basename(source, ext)}-${createHash('sha1').update(fs.readFileSync(source)).digest('hex').slice(0, 8)}${ext}`
    fs.mkdirSync(fontDir, { recursive: true })
    const target = path.join(fontDir, name)
    if (!fs.existsSync(target)) { fs.copyFileSync(source, target); copied++ }
    rewritten++
    return `url(./fonts/${name})`
  })
  if (next !== css) fs.writeFileSync(file, next)
}

console.log(`字体引用重写 ${rewritten} 条，复制 ${copied} 个文件到 ${path.relative(process.cwd(), fontDir)}`)
