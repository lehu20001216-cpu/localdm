import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { assertRealBookMetadata, scanForSyntheticContent } from './real-book-guard.mjs'

export function digest(data) {
  return createHash('sha256').update(data).digest('hex')
}

export function evidenceFiles(files) {
  return files.map(file => ({ file: path.resolve(file), sha256: digest(fs.readFileSync(file)) }))
}

function assertRunRealBookIntegrity(run, label = '验收记录') {
  if (!run || typeof run !== 'object') throw Error(`${label} 非法`)
  if (run.mode === 'synthetic') {
    throw Error(`${label} 禁止使用 synthetic 合成模式，必须使用真实剧本包（real-books）`)
  }
  if (run.mode === 'real-books') {
    const bookSource = run.realBook || run.provenance?.bookSource
    assertRealBookMetadata(bookSource, label)
  }
  const scan = scanForSyntheticContent({
    mode: run.mode,
    realBook: run.realBook,
    bookSource: run.provenance?.bookSource,
    books: run.books,
    results: (run.results || []).map(r => ({
      pageId: r.pageId,
      syntheticViolations: r.syntheticViolations,
      fallbackViolations: r.fallbackViolations,
    })),
  })
  if (!scan.ok) {
    throw Error(`${label} 命中合成或占位黑名单：${scan.hits.map(h => h.detail).join('；')}`)
  }
  for (const r of run.results || []) {
    if (Array.isArray(r.syntheticViolations) && r.syntheticViolations.length) {
      throw Error(`${label} 页面 ${r.pageId} 检出合成剧本/角色违规：${r.syntheticViolations.map(v => v.detail || v).join('；')}`)
    }
    if (Array.isArray(r.fallbackViolations) && r.fallbackViolations.length) {
      throw Error(`${label} 页面 ${r.pageId} 检出纯色块/字母圆圈占位回退：${r.fallbackViolations.map(v => v.detail || v).join('；')}`)
    }
  }
}

// One immutable result per run. Retesting a page supersedes only that page in that mode.
export function saveRun(root, verdict, files) {
  assertRunRealBookIntegrity(verdict, `saveRun(${verdict?.mode || 'unknown'})`)
  const dir = path.join(root, verdict.uiHash)
  fs.mkdirSync(dir, { recursive: true })
  const id = Date.now() + '-' + randomUUID()
  const run = { ...verdict, id, files: evidenceFiles(files) }
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(run), { flag: 'wx' })
  return id
}

// 全量 PC 与平板页面均强制要求真实剧本（real-books），彻底移除 synthetic 合成回退项。
export function requiredChecks(platform, pages) {
  if (!['pc', 'rn'].includes(platform)) throw Error(`未知平台：${platform}`)
  return pages.flatMap(page => platform === 'rn'
    ? ['real-books:' + page]
    : ['real-books:' + page, 'webview2:' + page],
  )
}

export function verifiedRuns(root, uiHash, required) {
  if (!required.length) throw Error('验收范围为空')
  if (required.some(key => key.startsWith('synthetic:'))) {
    throw Error('验收硬门禁禁止将 synthetic:* 作为放行条件，必须全部基于真实剧本包（real-books）')
  }
  const dir = path.join(root, uiHash)
  const byPage = new Map()
  for (const name of (fs.existsSync(dir) ? fs.readdirSync(dir) : []).sort()) {
    if (!/^\d+-[a-f0-9-]+\.json$/.test(name)) continue
    const raw = fs.readFileSync(path.join(dir, name))
    const run = JSON.parse(raw)
    if (run.uiHash !== uiHash || name !== run.id + '.json') throw Error('验收记录与版本不匹配')
    if (run.mode === 'synthetic') continue
    for (const result of run.results) {
      const key = run.mode + ':' + result.pageId
      const prior = byPage.get(key)
      if (prior && prior.run.id.split('-')[0] === run.id.split('-')[0]) throw Error('同一页面有并发记录，请重测 ' + key)
      byPage.set(key, { run, result, hash: digest(raw) })
    }
  }
  const missing = required.filter(key => !byPage.has(key))
  const failed = required.filter(key => byPage.has(key) && byPage.get(key).result.passed !== true)
  if (missing.length || failed.length) throw Error('缺少 ' + missing.join(', ') + '；未通过 ' + failed.join(', '))
  const checked = new Set()
  return required.map(key => {
    const { run, hash } = byPage.get(key)
    if (!checked.has(hash)) {
      assertRunRealBookIntegrity(run, `verifiedRuns(${key})`)
      if (!run.files?.length || run.files.some(f => !fs.existsSync(f.file) || digest(fs.readFileSync(f.file)) !== f.sha256))
        throw Error('印样缺失或已改变 ' + key)
      checked.add(hash)
    }
    return { key, id: run.id, hash }
  })
}

export function assertSignoff(record, uiHash, platform, runs) {
  if (!record?.userQuote?.trim() || !record.review?.trim() || record.uiHash !== uiHash ||
      record.platform !== platform || JSON.stringify(record.runs) !== JSON.stringify(runs))
    throw Error('签字与当前范围、审查或证据不匹配，请重新审阅')
}
