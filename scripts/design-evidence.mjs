import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export function digest(data) {
  return createHash('sha256').update(data).digest('hex')
}

export function evidenceFiles(files) {
  return files.map(file => ({ file: path.resolve(file), sha256: digest(fs.readFileSync(file)) }))
}

// One immutable result per run. Retesting a page supersedes only that page in that mode.
export function saveRun(root, verdict, files) {
  const dir = path.join(root, verdict.uiHash)
  fs.mkdirSync(dir, { recursive: true })
  const id = Date.now() + '-' + randomUUID()
  const run = { ...verdict, id, files: evidenceFiles(files) }
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(run), { flag: 'wx' })
  return id
}

export function requiredChecks(platform, pages) {
  return pages.flatMap(page => platform === 'rn' ? ['rn-web:' + page] : [
    'synthetic:' + page, 'webview2:' + page,
    ...(['pc/library', 'pc/detail'].includes(page) ? ['real-books:' + page] : []),
  ])
}

export function verifiedRuns(root, uiHash, required) {
  if (!required.length) throw Error('验收范围为空')
  const dir = path.join(root, uiHash)
  const byPage = new Map()
  for (const name of (fs.existsSync(dir) ? fs.readdirSync(dir) : []).sort()) {
    if (!/^\d+-[a-f0-9-]+\.json$/.test(name)) continue
    const raw = fs.readFileSync(path.join(dir, name))
    const run = JSON.parse(raw)
    if (run.uiHash !== uiHash || name !== run.id + '.json') throw Error('验收记录与版本不匹配')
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
