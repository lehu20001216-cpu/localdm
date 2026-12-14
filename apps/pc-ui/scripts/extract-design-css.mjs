#!/usr/bin/env node
// 从设计稿源码抽出 PC 端 @keyframes 原文与场景规则，生成 src/styles/design.generated.css。
//
//   node scripts/extract-design-css.mjs            # 生成
//   node scripts/extract-design-css.mjs --check    # 只校验生成文件是否与设计稿一致
//
// 设计稿源码位置：主仓库 docs/ui-redesign/_work/all.src.html（worktree 里没有 docs/ui-redesign，
// 用 git 的 common dir 反推主仓库根目录）。场景到 app 选择器的映射写在 scripts/design-scope.json，
// 只映射已经移植过的场景；没映射的场景一条规则都不输出，避免规则在 app 里互相覆盖。
//
// 生成文件里的规则除选择器前缀和由产品令牌接管的壳层颜色外与设计稿一字不差（抽查方式见 src/design-keyframes-guard.test.ts）。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { productColors } from './semantic-roles.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(HERE, '..')
const OUT = path.join(APP, 'src/styles/design.generated.css')
const SCOPE_MAP = path.join(HERE, 'design-scope.json')

export function repoRoot() {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: APP, encoding: 'utf8' }).trim()
  return path.dirname(common)
}

export function designSourcePath() {
  const override = process.env.DESIGN_SRC
  if (override) return override
  return path.join(repoRoot(), 'docs/ui-redesign/_work/all.src.html')
}

/** 设计稿 <style> 里的 CSS 文本（含行号偏移，便于报出处）。 */
export function readDesignCss() {
  const file = designSourcePath()
  const html = fs.readFileSync(file, 'utf8').split('\n')
  const start = html.findIndex(line => line.trim() === '<style>')
  const end = html.findIndex(line => line.trim() === '</style>')
  if (start < 0 || end < 0 || end <= start) throw new Error(`找不到 <style> 块：${file}`)
  // 注释只用于设计稿排版说明，规则文本里不带；先去掉再做结构化解析。
  const text = html.slice(start + 1, end).join('\n').replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
  return { text, firstLine: start + 2, file }
}

/** 平板专用选择器：设计稿里平板场景只用 .stage.t 与其场景 id，PC 抽取时一律跳过。 */
const TABLET_RE = /\.stage\.t(?![a-z])|#s[FGH]\b|#sL\b|#sM\b|#t[0-9]/

/** 无括号依赖的顶层规则解析：返回 {selector, body, raw, kind} 列表。 */
/** 机械改写：外壳根改名 + 主题属性改名。这两处之外的文本一律保持设计稿原文。 */
export function renameSurface(selector) {
  return selector
    .replace(/\.stage(?![a-z])/g, '.dg')
    .replace(/html\[data-scene="day"\]/g, 'html[data-theme="light"]')
}

export function parseRules(css) {
  const rules = []
  let i = 0
  let selectorStart = 0
  let depth = 0
  let blockStart = -1
  while (i < css.length) {
    const ch = css[i]
    if (ch === '{') {
      if (depth === 0) blockStart = i
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        const selector = css.slice(selectorStart, blockStart).replace(/\s+/g, ' ').trim()
        const body = css.slice(blockStart + 1, i)
        rules.push({ selector, body, raw: css.slice(selectorStart, i + 1) })
        selectorStart = i + 1
      }
    } else if (ch === ';' && depth === 0) {
      selectorStart = i + 1
    }
    i++
  }
  return rules
}

const KEYFRAMES_RE = /^@keyframes\s+([A-Za-z0-9_-]+)$/

function keyframesOf(rules) {
  const map = new Map()
  for (const rule of rules) {
    const m = KEYFRAMES_RE.exec(rule.selector)
    if (m) map.set(m[1], rule.raw)
  }
  return map
}

/** 设计稿里被非平板规则引用的 @keyframes 名字。 */
function pcKeyframeNames(rules) {
  const names = new Set()
  const all = [...keyframesOf(rules).keys()]
  for (const rule of rules) {
    if (KEYFRAMES_RE.test(rule.selector)) continue
    if (TABLET_RE.test(rule.selector)) continue
    for (const name of all) {
      if (new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`).test(rule.body)) names.add(name)
    }
  }
  return names
}

/** 外壳规则里主动丢掉的一条：设计稿靠 all:unset 清空原生按钮，app 的按钮基础件会被一起清掉。 */
const SHELL_SKIP_RE = /^\.stage\s+button$/

/** 设计稿外壳规则：只含 .stage（不含平板 .stage.t）的非场景规则。 */
function shellRules(rules) {
  const out = []
  for (const rule of rules) {
    if (rule.selector.startsWith('@')) continue
    if (TABLET_RE.test(rule.selector)) continue
    if (SHELL_SKIP_RE.test(rule.selector)) continue
    if (!/\.stage\b/.test(rule.selector)) continue
    // 场景 id 规则由场景映射负责
    if (/(^|[^\w#])#(s[A-Z]|p[1-5]s\d|b[12]pc)/.test(rule.selector)) continue
    out.push(rule)
  }
  return out
}

/** 把设计稿选择器按场景映射换成 app 选择器；未映射的场景丢弃。
 *  缩放时保留场景 id 前面的前缀（例如 `html[data-scene="day"] `），否则日/夜两套规则会撞成同一个选择器。*/
function rescope(selector, scope) {
  const parts = selector.split(',').map(s => s.trim()).filter(Boolean)
  const out = []
  for (const part of parts) {
    const m = /#((?:s[A-Z])|(?:p[1-5]s\d)|(?:b[12]pc\w*))(.*)$/.exec(part)
    if (!m) continue
    const [, sceneId, rest] = m
    const target = scope[sceneId]
    if (!target) continue
    const prefix = part.slice(0, m.index)
    out.push({ selector: renameSurface(prefix + target + rest), prefix })
  }
  const merged = new Map()
  for (const item of out) {
    const key = item.prefix.replace(/\s+/g, ' ').trim()
    merged.set(key + '|' + item.selector, item.selector)
  }
  return [...merged.values()].join(',')
}

function sceneRules(rules, scope) {
  const out = []
  for (const rule of rules) {
    if (rule.selector.startsWith('@')) continue
    const mapped = rescope(rule.selector, scope)
    if (!mapped) continue
    out.push({ selector: mapped, body: rule.body })
  }
  return out
}

function tidyBody(body) {
  return body.replace(/\n\s*/g, '\n  ').trim()
}

export function generate() {
  const { text } = readDesignCss()
  const rules = parseRules(text)
  const scopeMap = JSON.parse(fs.readFileSync(SCOPE_MAP, 'utf8'))
  const scope = scopeMap.scenes ?? {}

  const pcNames = pcKeyframeNames(rules)
  const keyframes = keyframesOf(rules)

  const lines = []
  lines.push('/* 由 apps/pc-ui/scripts/extract-design-css.mjs 从设计稿源码生成，不要手改。')
  lines.push(` * 设计稿：${'docs/ui-redesign/_work/all.src.html'}（<style> 块）`)
  lines.push(` * 场景映射：apps/pc-ui/scripts/design-scope.json（只有移植过的场景在这里出现）`)
  lines.push(' * 外壳语义色、玻璃与同心圆角接入产品令牌，其余规则保留设计稿结构；守卫测试见 src/design-keyframes-guard.test.ts。')
  lines.push(' *   1) 外壳根 .stage → .dg：设计稿的舞台是固定 1152×720 画布，app 是可缩放窗口，只能用它的局部；')
  lines.push(' *   2) html[data-scene="day"] 改成 html[data-theme="light"]：app 的主题属性名不同。')
  lines.push(' *   3) 设计稿的 `.stage button{all:unset;cursor:pointer;box-sizing:border-box}` 不进外壳块：app 的按钮是')
  lines.push(' *      自研基础件（.ui-button 等），all:unset 会把这些基础件抹掉；按钮外观改用设计稿的 .cta / .ghost /')
  lines.push(' *      .press 等类选择器（按压节奏引用共用变量，并尊重减少动态）。 */')
  lines.push('')
  lines.push('/* ---------- 外壳（设计稿 .stage 规则，原文） ---------- */')
  for (const rule of shellRules(rules)) {
    const selector = renameSurface(rule.selector)
    let body = tidyBody(rule.body)
    // Keep scene declarations verbatim; only the outer shell inherits product colors.
    if (selector === '.dg' || selector === 'html[data-theme="light"] .dg') {
      body = body.replace(/--([\w-]+):[^;}]*;?/g, (declaration, key) =>
        productColors.includes(key) ? '' : declaration)
    }
    // Keep the upstream geometry, but bind nested host radii and glass recipes to product roles.
    if (selector === '.dg .press') {
      body = 'transition:transform var(--dur-280) var(--ease-0d3-1d7-0d5-1),background var(--dur-200),opacity var(--dur-200),box-shadow var(--dur-250)'
    }
    if (selector === '.dg .press:active') {
      lines.push('@media (prefers-reduced-motion:no-preference){.dg .press:active:not(:disabled):not(:where([data-motion=off] *)){transform:scale(.97)}}')
      continue
    }
    if (selector === '.dg .glass') {
      body = body.replace('var(--panel) 74%', 'var(--panel) var(--glass-fill-pct)')
        .replace('var(--ink) 9%', 'var(--ink) var(--glass-border-pct)')
        .replace('rgba(0,0,0,.55)', 'color-mix(in srgb,black var(--glass-shadow-pct),transparent)')
        .replace('var(--ink) 8%', 'var(--glass-glint) var(--glass-highlight-pct)')
    }
    if (selector === '.dg .ctrl') {
      body = body.replace('border-radius:18px', 'border-radius:var(--shape-drawer)').replace('padding:16px', 'padding:var(--shape-inset)')
    }
    if (selector === '.dg .seat') {
      body = body.replace('border-radius:10px', 'border-radius:var(--shape-tile)').replace('var(--ink) 6%', 'var(--ink) var(--glass-faint-pct)')
    }
    lines.push(`${selector}{${body}}`)
  }
  lines.push('')
  if (Object.keys(scope).length > 0) {
    lines.push('/* ---------- 已移植场景规则（原文，仅换选择器前缀） ---------- */')
    const sceneRulesAll = sceneRules(rules, scope)
    const seen = new Map()
    for (const rule of sceneRulesAll) {
      const key = rule.selector
      if (seen.has(key)) {
        // 同一条 app 选择器来自两个场景且文本不同：说明映射不够细，直接失败提醒。
        const prev = seen.get(key)
        if (prev.body !== rule.body) {
          throw new Error(`场景映射冲突：${key} 在设计稿里有两套文本不同的规则。请给对应场景加状态类再映射。`)
        }
        continue
      }
      seen.set(key, rule)
      lines.push(`${rule.selector}{${tidyBody(rule.body)}}`)
    }
    lines.push('')
  }
  lines.push('/* ---------- @keyframes（设计稿原文，PC 用到的全部 78 个里的 PC 子集） ---------- */')
  for (const [name, raw] of keyframes) {
    if (!pcNames.has(name)) continue
    lines.push(raw.trim())
    lines.push('')
  }
  return { css: lines.join('\n').replace(/\n{3,}/g, '\n\n'), pcNames, keyframes: [...keyframes.keys()], scope }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const { css, pcNames, keyframes } = generate()
  const check = process.argv.includes('--check')
  if (check) {
    const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''
    if (current.replace(/\r\n/g, '\n') !== css) {
      console.error('design.generated.css 与设计稿不一致，请运行 node scripts/extract-design-css.mjs')
      process.exit(1)
    }
    console.log(`design.generated.css 与设计稿一致（@keyframes ${pcNames.size} 个，PC 全集 ${keyframes.length} 个）`)
  } else {
    fs.writeFileSync(OUT, css.replace(/\r\n/g, '\n'))
    console.log(`写入 ${path.relative(APP, OUT)}：@keyframes ${pcNames.size} 个（设计稿共 ${keyframes.length} 个）`)
  }
}
