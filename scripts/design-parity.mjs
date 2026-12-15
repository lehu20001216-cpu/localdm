// Compare the rendered final template, including overrides in 新页/电脑.js.
// Selectors are reference -> equivalent production structure. Never compare story text.
const landmarks = {
  library: { reel: ['.reel', '.reel'], start: ['.go1 .cta, .cta', '[data-testid="shelf-detail-cta"]'] },
  all: { grid: ['.all', '.all'] },
  detail: { roles: ['.six', '.six'], body: ['.bd1', '.bd1'] },
  wizard: { folder: ['.fdr', '.fdr,.v2-fdr'] },
  prep: { seats: ['.arc .st0 .f', '.arc .st0 .f,.v2-arc .v2-st0 .v2-f'], qr: ['.qr', '.qr,.v2-qr'] },
  host: { input: ['.ask', '.ask,.v2-ask'], dial: ['.dial', '.dial,.v2-dial'], audio: ['.ctl .bars', '.ctl .bars,.v2-ctl .v2-bars,[data-testid="host-speech-wave"]'] },
  send: { groups: ['.grp', '.grp,.v2-grp'], fan: ['.fan', '.fan,.v2-fan'], recipients: ['.to', '.to,.v2-to'] },
  truth: { title: ['.tru h1', '.tru h1,.v2-tru h1'], text: ['.ln0', '.ln0,.v2-ln0'] },
  settings: { voices: ['.voices', '.voices'], mic: ['.vo.me .w', '.vo.me .w'] },
  voice: { read: ['.rec .read', '.rec .read'], actions: ['.rb', '.rb'], wave: ['canvas.wave', 'canvas.wave'] },
}

export function fanOverlap(ratios, narrow) {
  const width = ratios.reduce((w, r) => w + r * 290, 0)
  return Math.min(-14, -(width - (narrow ? 860 : 1380)) / Math.max(1, ratios.length - 1) / 2)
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
    for (const attr of ['paths', 'motion', 'children']) {
      if (ref[attr]?.length && JSON.stringify(ref[attr]) !== JSON.stringify(node[attr]))
        errors.push(name + '.' + attr + ' 与原稿不同')
    }
    if (name === 'fan' && node.ratios?.length) {
      const overlap = fanOverlap(node.ratios, node.narrow)
      if (!Number.isFinite(node.overlap) || Math.abs(node.overlap - overlap) > 1)
        errors.push('fan.overlap 未按真实卡宽和可用空间计算')
    }
  }
  return errors
}

export async function inspectParity(reference, product, scene, refIdx) {
  const selectors = { top: ['#top', '[data-testid="topbar"],[data-testid="wizard-topbar"]'], ...landmarks[scene] }
  const snapshots = await Promise.all([reference, product].map((page, side) =>
    page.evaluate(({ selectors, side, refIdx }) => {
      const round = n => Math.round(n * 10) / 10
      const scale = side ? 1 : document.querySelector('#s').getBoundingClientRect().width / document.querySelector('#s').offsetWidth
      // Reduced motion suppresses live animations. Read authored rules without changing the host.
      const flatten = list => Array.from(list).flatMap(r => {
        if (r.type === CSSRule.MEDIA_RULE) {
          if (/prefers-reduced-motion/i.test(r.conditionText) || !window.matchMedia(r.conditionText).matches) return []
          return flatten(r.cssRules)
        }
        return [r]
      })
      const rules = Array.from(document.styleSheets).flatMap(sheet => {
        try { return flatten(sheet.cssRules) } catch { return [] }
      })
      const frames = new Map(rules.filter(r => r.type === CSSRule.KEYFRAMES_RULE).map(r =>
        [r.name, [...r.cssRules].map(f => [f.keyText, f.style.cssText.replaceAll('--v2-', '--')])]))
      const animated = rules.filter(r => r.selectorText && r.style.animationName && r.style.animationName !== 'none')
      const visible = el => !el.closest('[hidden],[inert]') && el.getBoundingClientRect().width > 0 &&
        getComputedStyle(el).visibility !== 'hidden'
      return Object.fromEntries(Object.entries(selectors).map(([name, pair]) => {
        const scope = !side && name !== 'top' ? document.querySelector('#c' + refIdx) : document
        const el = Array.from(scope?.querySelectorAll(pair[side]) ?? []).find(visible)
        if (!el) return [name, null]
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const node = { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height),
          font: round(parseFloat(style.fontSize) * scale), radius: round(Math.min(box.height / 2, parseFloat(style.borderRadius) * scale)) }
        if (name === 'mic' || name === 'dial')
          node.paths = Array.from(el.querySelectorAll('svg path'), p => p.getAttribute('d')?.replace(/\s+/g,' ').trim())
        const target = name === 'fan' ? el.querySelector('.cd,.v2-cd') : el
        node.motion = target ? animated.filter(rule => target.matches(rule.selectorText)).map(({ style: css }) => ({
          duration: css.animationDuration, easing: css.animationTimingFunction,
          frames: frames.get(css.animationName) ?? [],
        })) : []
        if (['mic','dial','actions'].includes(name)) node.children = Array.from(el.children, c => c.tagName)
        if (name === 'fan') {
          node.narrow = innerWidth <= 1100
          node.ratios = [...el.querySelectorAll('.cd,.v2-cd')].map(card => {
            const css = getComputedStyle(card)
            return parseFloat(css.getPropertyValue('--r') || css.getPropertyValue('--v2-r')) || card.offsetWidth / card.offsetHeight
          })
          node.overlap = parseFloat(style.getPropertyValue('--ov') || style.getPropertyValue('--v2-ov'))
        }
        return [name, node]
      }))
    }, { selectors, side, refIdx })))
  const [expected, actual] = snapshots
  const differences = compareNodes(expected, actual)
  return { expected, actual, differences }
}
