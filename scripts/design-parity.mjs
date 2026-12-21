// 把设计稿某一屏原尺寸摆出来，再和产品的同名构件比位置、大小、字号。
// 电脑端照稿移植时保留 屏.css 的类名并套在 .v3 下，所以两边用同一个选择器。不比较剧情文字。
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const DESIGN_DIR = '.local/design/第三版'
export const DESIGN_FILES = ['第三版.html', '源/屏.css', '源/电脑.js', '源/平板.js']

export const landmarks = {
  library: { top: '.top', cover: '.cov' },
  all: { top: '.top', cover: '.cov', search: '.inp' },
  detail: { top: '.top', cover: '.cov' },
  wizard: { top: '.top', count: '.seg', next: '.bt' },
  prep: { top: '.top', qr: '.qr', start: '.hold' },
  host: { top: '.top', track: '.trk', say: '.say', bar: '.con', audio: '.con .bx', input: '.con .inp', model: '.mdl', next: '.con .hold' },
  send: { top: '.top', say: '.say', send: '.hold' },
  truth: { top: '.top', bar: '.con', audio: '.con .bx', next: '.con .hold' },
  settings: { top: '.top', row: '.row' },
  voice: { top: '.top', say: '.say', mic: '.mic', wave: '.wv' },
}

export async function openDesign(browser, root, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN', deviceScaleFactor: 1, reducedMotion: 'reduce' })
  await ctx.route(/^https?:/, route => route.abort())
  const page = await ctx.newPage()
  await page.goto(pathToFileURL(path.join(root, DESIGN_DIR, DESIGN_FILES[0])).href, { waitUntil: 'domcontentloaded' })
  return page
}

export async function showDesign(page, id) {
  await page.evaluate(async screen => {
    /* global X */
    if (!X[screen]) throw Error('设计稿没有这一屏 ' + screen)
    document.body.style.cssText = 'display:block;margin:0;overflow:hidden'
    document.body.innerHTML = `<div id="fit" style="position:fixed;inset:0"><div class="scr ${X[screen].cls}" style="position:absolute;left:0;top:0;transform-origin:0 0">${X[screen].h()}</div></div>`
    const el = document.querySelector('.scr')
    const w = el.offsetWidth
    const h = el.offsetHeight
    const scale = Math.min(innerWidth / w, innerHeight / h)
    el.parentElement.style.background = getComputedStyle(el).backgroundColor
    el.style.transform = `translate(${(innerWidth - w * scale) / 2}px,${(innerHeight - h * scale) / 2}px) scale(${scale})`
    await Promise.all([...document.images].map(i => i.decode().catch(() => null)))
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, id)
}

export function compareNodes(expected, actual) {
  const errors = []
  for (const [name, ref] of Object.entries(expected)) {
    if (!ref) { errors.push(name + ' 原稿定位失败'); continue }
    const node = actual[name]
    if (!node) { errors.push(name + ' 缺少对应结构'); continue }
    for (const attr of ['x', 'y', 'width', 'height', 'font', 'radius']) {
      const tolerance = attr === 'font' ? 2 : Math.max(5, ref[attr] * 0.1)
      if (Math.abs(ref[attr] - node[attr]) > tolerance)
        errors.push(name + '.' + attr + ' ' + ref[attr] + ' → ' + node[attr])
    }
  }
  return errors
}

const measure = (page, selectors, root) => page.evaluate(({ selectors, root }) => {
  const round = n => Math.round(n * 10) / 10
  const visible = el => !el.closest('[hidden],[inert]') && el.getBoundingClientRect().width > 0 &&
    getComputedStyle(el).visibility !== 'hidden'
  return Object.fromEntries(Object.entries(selectors).map(([name, sel]) => {
    const el = [...document.querySelectorAll(sel.split(',').map(s => root + ' ' + s).join(','))].find(visible)
    if (!el) return [name, null]
    const box = el.getBoundingClientRect()
    const scale = box.width / el.offsetWidth
    const style = getComputedStyle(el)
    return [name, { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height),
      font: round(parseFloat(style.fontSize) * scale),
      radius: round(Math.min(box.height / 2, parseFloat(style.borderRadius) * scale)) }]
  }))
}, { selectors, root })

export async function inspectParity(reference, product, scene) {
  const [expected, actual] = await Promise.all([
    measure(reference, landmarks[scene], '.scr'), measure(product, landmarks[scene], '.v3')])
  return { expected, actual, differences: compareNodes(expected, actual) }
}
