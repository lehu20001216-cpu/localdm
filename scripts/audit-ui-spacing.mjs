// Read-only. Run from any directory; add --json for per-value, source-located results.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const source = join(root, 'design/tokens/paletale.tokens.json')
const unit = JSON.parse(readFileSync(source, 'utf8')).shared['space-1'].$value.value
const v2DesignOracleFiles = new Set([
  'apps/pc-ui/src/styles/v2-boot.css',
  'apps/pc-ui/src/styles/v2-import.css',
  'apps/pc-ui/src/styles/v2-settings.css',
])
const rows = []
function scan(dir, pc) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) { scan(file, pc); continue }
    if (!entry.isFile() || !(pc ? /\.css$/ : /(?<!\.test)\.tsx?$/).test(entry.name)) continue
    const path = relative(root, file).split(sep).join('/')
    // Verbatim v2 design-oracle ports (.local/design/第二版/) follow oracle dimensions verbatim.
    const frozen = /(?:\.generated\.|\/generated\/|\/ported\/)/.test(path)
      || v2DesignOracleFiles.has(path)
      || path.startsWith('apps/tablet-rn/src/v2/')
      || path.startsWith('apps/tablet-rn/src/v2-pages/')
    const raw = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, s=>s.replace(/[^\n]/g, ' '))
    // Ignore formulas, typography, transforms, shadows, radii, strokes and absolute offsets.
    const re = pc
      ? /(?:^|[;{])\s*((?:margin|padding)(?:-(?:top|right|bottom|left|block|inline))?|(?:row-|column-)?gap|(?:min-|max-)?(?:width|height))\s*:\s*([^;}]+)/gm
      : /\b((?:padding|margin)(?:Top|Bottom|Left|Right|Horizontal|Vertical|Start|End)?|(?:rowGap|columnGap|gap)|(?:min|max)(?:Width|Height)|width|height)\s*(?::\s*|=\{\s*)(-?\d+(?:\.\d+)?)(?=\s*[,}])/g
    let line = 1, prev = 0
    for (const m of raw.matchAll(re)) {
      const field = m[1]
      const offset = m.index + m[0].indexOf(field)
      line += raw.slice(prev, offset).split('\n').length - 1
      prev = offset
      const size = /(?:height|width)$/i.test(field)
      const parts = m[2].replace(/\s*!important\s*$/, '').trim().split(/\s+/)
      for (const value of parts) {
        if (pc && !/^-?\d+(?:\.\d+)?px$/.test(value)) continue
        const n = parseFloat(value)
        if (!n) continue
        const tracking = !pc && field === 'paddingLeft' && /letterSpacing:\s*([\d.]+),\s*$/.exec(raw.slice(Math.max(0, offset - 72), offset))
        const compensation = tracking && Number(tracking[1]) === n
        // Explicit JSX layout props count as well; SVG and Skia art use optical view boxes.
        const drawing = !pc && m[0].includes('={') && /<(?:Svg|Rect|Oval|Path|Canvas)\b[^<>]*$/.test(raw.slice(Math.max(0, offset - 512), offset))
        const bucket = frozen ? 'design-source'
          : drawing || compensation || n < unit || (size && n < 24) ? 'optical'
          : size ? 'size' : 'spacing'
        const step = n % unit ? 0 : n % (unit * 2) ? unit : unit * 2
        rows.push({ path, field, line, n, bucket, step })
      }
    }
  }
}
scan(join(root, 'apps/pc-ui/src'), true)
scan(join(root, 'apps/tablet-rn/src'), false)
const summary = {}
for (const { path, bucket, step } of rows) {
  const name = path.split('/')[1] + '/' + bucket
  const group = summary[name] ??= { offGrid: 0, on4: 0, on8: 0 }
  group[step ? 'on' + step : 'offGrid']++
}
if (process.argv.includes('--json')) console.log(JSON.stringify({ unit, summary, issues: rows.filter(r => !r.step) }, null, 2))
else {
  console.table(summary)
  for (const r of rows.filter(r => !r.step && ['spacing', 'size'].includes(r.bucket))) {
    console.log(r.path + ':' + r.line, r.field, r.n)
  }
}
