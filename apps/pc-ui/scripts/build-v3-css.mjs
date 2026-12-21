// 把第三版设计稿的 屏.css 原样转成电脑端样式：每条规则限定在 .v3 里，平板专用的规则不要。
//   node scripts/build-v3-css.mjs          写入 src/styles/v3.css
//   node scripts/build-v3-css.mjs --check  只比对，不一致就失败
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = path.resolve(here, '../../../.local/design/第三版/源/屏.css')
const target = path.resolve(here, '../src/styles/v3.css')
// 平板外壳、书页、手写字体：平板端用原生组件重写
const TABLET = /^\.(tb|tv|rail|mic|now|sub|main|spread|edge|gut|leaf|face|bkf|shf|shb|hw|scr\.(pc|nar|tb|tv))\b/

const scope = selector => {
  const s = selector.trim()
  if (s === '.scr') return '.v3'
  if (s.startsWith('.scr ')) return '.v3 ' + s.slice(5)
  // 亮灯、熄灯写在根节点上
  if (/^\.(lit|dim)\b/.test(s)) return '.v3' + s
  return '.v3 ' + s
}

export function convert(css) {
  const out = []
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@font-face\{[^}]*\}/g, '')
  for (const [, selectors, rules] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const keep = selectors.split(',').filter(s => !TABLET.test(s.trim()))
    if (!keep.length) continue
    // 稿子靠 !important 压过通用重置；加了作用域后层级已经够，不再需要
    const declarations = rules.replace(/\s*!important/g, '')
      .replace('"Song","Noto Serif SC"', '"Noto Serif SC"').replace('"Hei","Noto Sans SC"', '"Noto Sans SC"').trim()
    out.push(`${keep.map(scope).join(',')}{${declarations}}`)
  }
  return `/* 由 scripts/build-v3-css.mjs 从 .local/design/第三版/源/屏.css 生成，不要手改。 */\n${out.join('\n')}\n`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const css = convert(fs.readFileSync(source, 'utf8'))
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(target, 'utf8') !== css) {
      console.error('v3.css 和设计稿不一致，运行 node scripts/build-v3-css.mjs')
      process.exit(1)
    }
  } else fs.writeFileSync(target, css)
}
