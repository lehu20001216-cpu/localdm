import type { PcLibraryRow, PcPackageKey } from './webview2-adapter'

const SELECTED_STORAGE_KEY = 'paletale.library.selected.v1'
const LAST_PLAYED_STORAGE_KEY = 'paletale.library.lastPlayed.v1'

export type PersistedShelfSelection = Readonly<{
  key: string
  packageId: string
}>

export function libraryRowKey(key: PcPackageKey): string {
  return JSON.stringify(key)
}

export function readPersistedSelection(): PersistedShelfSelection | null {
  try {
    const raw = window.localStorage.getItem(SELECTED_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedShelfSelection> | null
    if (!parsed || typeof parsed.key !== 'string' || typeof parsed.packageId !== 'string') return null
    return { key: parsed.key, packageId: parsed.packageId }
  } catch {
    return null
  }
}

export function writePersistedSelection(row: PcLibraryRow): void {
  try {
    const payload: PersistedShelfSelection = {
      key: libraryRowKey(row.key),
      packageId: row.key.packageId
    }
    window.localStorage.setItem(SELECTED_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // 隐私模式或存储受限时忽略，不影响界面交互
  }
}

export function readLocalLastPlayed(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(LAST_PLAYED_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        out[k] = v
      }
    }
    return out
  } catch {
    return {}
  }
}

export function recordLocalLastPlayed(packageId: string, timestamp = Date.now()): Record<string, number> {
  const next = { ...readLocalLastPlayed(), [packageId]: timestamp }
  try {
    window.localStorage.setItem(LAST_PLAYED_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 忽略存储写入异常
  }
  return next
}

export function pickPersistedSelection(
  rows: readonly PcLibraryRow[],
  persisted: PersistedShelfSelection | null,
  setupPackageId?: string | null
): PcLibraryRow | null {
  if (rows.length === 0) return null
  if (persisted) {
    const byExactKey = rows.find(r => libraryRowKey(r.key) === persisted.key)
    if (byExactKey) return byExactKey
    const byPackageId = rows.find(r => r.key.packageId === persisted.packageId)
    if (byPackageId) return byPackageId
  }
  if (setupPackageId) {
    const bySetup = rows.find(r => r.key.packageId === setupPackageId)
    if (bySetup) return bySetup
  }
  return rows[0]
}

export function sortShelfRows(
  rows: readonly PcLibraryRow[],
  sortByLastPlayed: boolean,
  localLastPlayed: Readonly<Record<string, number>>
): readonly PcLibraryRow[] {
  if (!sortByLastPlayed || rows.length <= 1) return rows
  return rows
    .map((row, index) => ({
      row,
      index,
      playedAt: Math.max(row.lastPlayedAt ?? 0, localLastPlayed[row.key.packageId] ?? 0)
    }))
    .sort((a, b) => {
      if (b.playedAt !== a.playedAt) return b.playedAt - a.playedAt
      return a.index - b.index
    })
    .map(item => item.row)
}

export type ShelfSlotRect = Readonly<{
  left: number
  top: number
  width: number
  height: number
}>

/**
 * 计算书架自适应网格中的方向键焦点移动目标索引。
 * 当真实 DOM 矩形坐标齐全时按视觉行列位置导航；若在无布局环境（如 jsdom 尺寸全为 0）则退回按列数计算。
 */
export function resolveShelfGridMove(
  rects: readonly ShelfSlotRect[],
  currentIndex: number,
  key: string,
  fallbackColumns = 1
): number {
  const count = rects.length
  if (count === 0) return -1
  const current = Math.max(0, Math.min(count - 1, currentIndex))

  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowRight') return Math.min(count - 1, current + 1)
  if (key === 'ArrowLeft') return Math.max(0, current - 1)
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return current

  const hasMeasuredLayout = rects.some((r, i) => i > 0 && (Math.abs(r.top - rects[0].top) > 1 || Math.abs(r.left - rects[0].left) > 1))
  if (!hasMeasuredLayout) {
    const cols = Math.max(1, fallbackColumns)
    if (key === 'ArrowDown') {
      const next = current + cols
      if (next < count) return next
      const currentRow = Math.floor(current / cols)
      const lastRow = Math.floor((count - 1) / cols)
      return currentRow < lastRow ? count - 1 : current
    }
    const prev = current - cols
    return prev >= 0 ? prev : current
  }

  // 将矩形按视觉行归组（同一行 top 差值不超过半张卡高）
  const tolerance = Math.max(8, (rects[current].height || 120) * 0.35)
  const rows: Array<Array<{ index: number; cx: number; top: number }>> = []
  for (let i = 0; i < count; i++) {
    const r = rects[i]
    const cx = r.left + r.width / 2
    const lastGroup = rows.find(group => Math.abs(group[0].top - r.top) <= tolerance)
    if (lastGroup) {
      lastGroup.push({ index: i, cx, top: r.top })
    } else {
      rows.push([{ index: i, cx, top: r.top }])
    }
  }
  rows.sort((a, b) => a[0].top - b[0].top)

  const rowIdx = rows.findIndex(g => g.some(item => item.index === current))
  if (rowIdx === -1) return current
  const targetRowIdx = key === 'ArrowDown' ? rowIdx + 1 : rowIdx - 1
  if (targetRowIdx < 0 || targetRowIdx >= rows.length) return current

  const currentCx = rects[current].left + rects[current].width / 2
  const candidates = rows[targetRowIdx]
  let best = candidates[0]
  let bestDist = Math.abs(best.cx - currentCx)
  for (let i = 1; i < candidates.length; i++) {
    const dist = Math.abs(candidates[i].cx - currentCx)
    if (dist < bestDist) {
      best = candidates[i]
      bestDist = dist
    }
  }
  return best.index
}

export type VerticalTitleDensity = 'normal' | 'compact' | 'tight'

/**
 * 估算竖排书封标题的视觉字高单位（ASCII/数字在 vertical-rl 中按侧排半宽计，中文按全高计），
 * 用于长书名与中英混排书名的字号/字距退让。
 */
export function getVerticalTitleDensity(title: string): VerticalTitleDensity {
  let units = 0
  for (const ch of title.trim()) {
    units += /[\x20-\x7E]/.test(ch) ? 0.58 : 1
  }
  if (units > 9) return 'tight'
  if (units > 6.5) return 'compact'
  return 'normal'
}

/**
 * 将中英数字混排书名中的连续 ASCII/数字片段（如 `K16-`）拆成不可在连字符处生硬劈断的片段。
 */
export function splitVerticalTitleTokens(title: string): Array<{ text: string; atomic: boolean }> {
  const parts: Array<{ text: string; atomic: boolean }> = []
  const pattern = /([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*-?)/g
  let lastIndex = 0
  for (const match of title.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > lastIndex) {
      parts.push({ text: title.slice(lastIndex, start), atomic: false })
    }
    parts.push({ text: match[0], atomic: true })
    lastIndex = start + match[0].length
  }
  if (lastIndex < title.length) {
    parts.push({ text: title.slice(lastIndex), atomic: false })
  }
  return parts.length ? parts : [{ text: title, atomic: false }]
}
