// node 拍.mjs "名|页面里执行的表达式" ...（每个状态截一张设备图到 截图/）
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const { chromium } = createRequire('D:/2/dev/dm/apps/pc-ui/package.json')('@playwright/test')
const H = fileURLToPath(new URL('.', import.meta.url)).replace(/\\/g, '/')
let b; try { b = await chromium.launch() } catch { b = await chromium.launch({ channel: 'msedge' }) }
const p = await b.newPage({ viewport: { width: 1420, height: 1200 } }), errs = []
p.on('pageerror', e => errs.push(e.message)); p.on('requestfailed', r => errs.push(decodeURI(r.url()).slice(-60)))
await p.goto('file:///' + encodeURI(H + 'index.html'))
for (const x of process.argv.slice(2)) { const k = x.indexOf('|'); await p.evaluate(x.slice(k + 1) + ';draw()'); await p.waitForTimeout(400); await p.locator('#dev').screenshot({ path: `${H}截图/${x.slice(0, k)}.png` }) }
console.log(errs.length ? errs : '无报错'); await b.close()
