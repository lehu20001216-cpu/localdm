import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { designSourcePath, generate, readDesignCss } from '../scripts/extract-design-css.mjs'

// 动效守卫（ROUND7 杠杆 3）：
// 1) 生成文件 src/styles/design.generated.css 与设计稿同步（改了设计稿没重跑抽取就失败）；
// 2) 设计稿里有的同名 @keyframes，app 里出现的文本必须与设计稿原文一致（只允许空白差异）；
// 3) app 自己发明的 @keyframes 只允许存量清单里的名字（逐步删，见 PARITY.md 第七轮）；
// 4) app 里 animation 引用的每个名字都能在生成文件里找到。
// 设计稿源码只在主仓库里有（worktree 没有 docs/ui-redesign），拿不到时跳过而不是假装通过。

const GENERATED = 'src/styles/design.generated.css'

// 存量债务：这些关键帧是前几轮自己发明的（近似替代设计稿），移植到该场景时删掉并从清单移除。
// 只准删不准加；新增的关键帧必须是设计稿原文（进 design.generated.css，不写在这里）。
const LEGACY_ALLOW = new Set([
  'fyAudioPillSweep', 'fyClueFlash', 'fyDrawerIn', 'fyEmptyGhostPulse', 'fyExtractScan',
  'fyFlowNodePulse', 'fyInk', 'fyLibraryPreviewIn', 'fyLibraryPreviewOut', 'fyNarrationBar',
  'fyPairRing', 'fyPairScan', 'fyPreviewCardFlash',
  'fyReadingWave', 'fySeatPlus', 'fyShelfBookIn',
  'fySourcePopMove', 'fySourcePopOpacity', 'fySubExit', 'fyTruthEndIn',
  'fyTruthShine', 'fyVoteDrop', 'fyVotePop', 'fyVoteRimGlow', 'fyVoteRipple',
  'p2Pulse', 'p3-book-enter', 'p3-current-pulse', 'p3-directory-open', 'p3-dot-draw',
  'p3-flow-pulse', 'p3-jump-in', 'p3-log-in', 'p3-model-open', 'p3-more-open', 'p3-ready-enter',
  'p3-rim-glow', 'p3-title-sweep', 'p4DictationToken',
  'p4ReplayBeam', 'p4ReplayWave', 'p4RestoreExposure',
  'p4RestoreExposureLight'
])

function designAvailable(): boolean {
  try {
    return statSync(designSourcePath()).isFile()
  } catch {
    return false
  }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = statSync(file)
    if (info.isDirectory()) {
      if (name === 'node_modules') continue
      walk(file, out)
      continue
    }
    if (/\.(css|ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(file)
  }
  return out
}

const normalize = (text: string) => text
  .replace(/\s+/g, ' ')
  .replace(/\s*([{};:,])\s*/g, '$1')
  .replace(/;}/g, '}')
  .trim()

/** 从文本里取出所有 @keyframes 块：名字 + 归一化文本。 */
function blocksOf(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of text.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)\s*\{/g)) {
    const open = m.index! + m[0].length - 1
    let depth = 0
    let end = open
    for (; end < text.length; end++) {
      if (text[end] === '{') depth++
      else if (text[end] === '}') {
        depth--
        if (depth === 0) { end++; break }
      }
    }
    out.set(m[1], normalize(text.slice(m.index!, end)))
  }
  return out
}

const styleFiles = walk('src').filter(file => {
  const base = path.basename(file)
  if (base.startsWith('designSpec.generated.') || base === 'design.generated.css') return false
  if (/\.test\.(ts|tsx)$/.test(base)) return false
  return true
})

const appDeclared = new Map<string, string[]>()
const appReferenced = new Map<string, string[]>()
for (const file of styleFiles) {
  const text = readFileSync(file, 'utf8')
  for (const name of blocksOf(text).keys()) {
    if (!appDeclared.has(name)) appDeclared.set(name, [])
    appDeclared.get(name)!.push(file)
  }
  for (const m of text.matchAll(/animation-name\s*:\s*([A-Za-z0-9_-]+)/g)) {
    if (m[1] === 'none') continue
    if (!appReferenced.has(m[1])) appReferenced.set(m[1], [])
    appReferenced.get(m[1])!.push(file)
  }
  for (const m of text.matchAll(/animation\s*:\s*([A-Za-z0-9_-]+)/g)) {
    if (m[1] === 'none' || m[1] === 'var') continue
    if (!appReferenced.has(m[1])) appReferenced.set(m[1], [])
    appReferenced.get(m[1])!.push(file)
  }
  for (const m of text.matchAll(/animationName\s*[:=]\s*['"]([A-Za-z0-9_-]+)['"]/g)) {
    if (!appReferenced.has(m[1])) appReferenced.set(m[1], [])
    appReferenced.get(m[1])!.push(file)
  }
}

describe.skipIf(!designAvailable())('设计稿 @keyframes 守卫', () => {
  const generated = readFileSync(GENERATED, 'utf8')
  const designBlocks = blocksOf(readDesignCss().text)

  it('design.generated.css 与设计稿同步（改了设计稿要重跑 scripts/extract-design-css.mjs）', () => {
    expect(generated.replace(/\r\n/g, '\n')).toBe(generate().css)
  })

  it('与设计稿同名的 @keyframes，app 里的文本必须与原文一致', () => {
    const generatedBlocks = blocksOf(generated)
    const problems: string[] = []
    for (const [name, files] of appDeclared) {
      const design = designBlocks.get(name)
      if (!design) continue
      const ours = blocksOf(readFileSync(files[0], 'utf8')).get(name) ?? ''
      if (ours !== design) problems.push(`${name}（${files[0]}）与设计稿原文不一致`)
      const produced = generatedBlocks.get(name)
      if (!produced) problems.push(`${name} 没有进 design.generated.css`)
    }
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('app 自己新增的 @keyframes 必须在存量清单里（只准删不准加）', () => {
    const invented = [...appDeclared.keys()].filter(name => !designBlocks.has(name) && !LEGACY_ALLOW.has(name))
    expect(invented, `这些关键帧不是设计稿的，也不是存量：${invented.join('、')}`).toEqual([])
  })

  it('animation 引用的名字都能解析（生成文件或本地 @keyframes）', () => {
    const generatedNames = new Set(blocksOf(generated).keys())
    const missing = [...appReferenced.entries()]
      .filter(([name]) => !generatedNames.has(name) && !appDeclared.has(name))
      .map(([name, files]) => `${name}（${[...new Set(files)].join('、')}）`)
    expect(missing, `这些 animation 名字既不在生成文件里也没有本地定义：${missing.join('、')}`).toEqual([])
  })
})
