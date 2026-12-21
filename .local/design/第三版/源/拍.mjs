// node 源/拍.mjs <输出目录> [编号,编号]：按原尺寸拍「改进后」，并查出屏、压字、断图、缺图标、死链接
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = createRequire('D:/2/dev/dm/apps/pc-ui/package.json')('@playwright/test')
const H = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = process.argv[2], only = process.argv[3]?.split(',')
mkdirSync(out, { recursive: true })
const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1700, height: 1300 } }), bad = []
p.on('pageerror', e => bad.push('报错 ' + e.message)); p.on('requestfailed', r => bad.push('没加载 ' + decodeURI(r.url()).slice(-50)))
await p.goto(pathToFileURL(path.join(H, '第三版.html')).href)
const ids = only || await p.evaluate('ORD')
for (const id of ids) {
  await p.evaluate(id => { document.body.style.display = 'block'; document.body.innerHTML = `<div class="scr ${X[id].cls}" style="position:fixed;left:0;top:0">${X[id].h()}</div>` }, id)
  await p.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => {}))])); await p.waitForTimeout(60)
  const r = await p.evaluate(() => {
    const s = document.querySelector('.scr').getBoundingClientRect(), o = [], own = e => [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join('')
    const box = e => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect() }
    const T = []
    for (const e of document.querySelectorAll('.scr *')) {
      const t = own(e); if (/undefined|NaN/.test(t)) o.push('undefined'); if (!t) continue
      const q = box(e), m = q.width && document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); if (!m || !(m === e || e.contains(m) || m.contains(e))) continue
      T.push([e, q]); if (e.closest('.sc') || e.closest('[style*="right:-40px"],[style*="left:-90px"]')) continue
      if (q.right > s.right + 1 || q.left < s.left - 1 || q.bottom > s.bottom + 1 || q.top < s.top - 1) o.push('出屏 ' + t.slice(0, 14))
      if (parseFloat(getComputedStyle(e).fontSize) < 13.9 && !e.closest('[style*="1fr);width:196px"]')) o.push('字小 ' + t.slice(0, 10))
    }
    for (const e of document.querySelectorAll('[data-go]')) if (!X[e.dataset.go]) o.push('死链 ' + e.dataset.go)
    for (const e of document.querySelectorAll('svg.i')) if (e.innerHTML.includes('undefined')) o.push('缺图标')
    for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) { const [a, x] = T[i], [c, y] = T[j]; if (a.contains(c) || c.contains(a)) continue; const w = Math.min(x.right, y.right) - Math.max(x.left, y.left), h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top); if (w > 6 && h > 9) o.push(`压字 ${a.textContent.trim().slice(0, 8)}/${c.textContent.trim().slice(0, 8)}`) }
    return [...new Set(o)]
  })
  if (r.length) bad.push(id + '：' + r.slice(0, 6).join('；'))
  await p.locator('.scr').screenshot({ path: path.join(out, id + '.png') })
}
console.log(ids.length, '屏', bad.length ? '\n' + bad.join('\n') : '没有问题'); await b.close()
