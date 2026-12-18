// Shared 0 / 1 / 50+ boundary fixture builders for PC UI Playwright E2E tests.

export type BoundarySize = 0 | 1 | 54

export const BOUNDARY_SIZES: readonly BoundarySize[] = [0, 1, 54] as const

export interface BoundaryBookItem {
  key: { packageId: string; packageVersion: string; identity: string }
  title: string
  playerCount: number
  lastPlayedAt: number | null
  canStart: boolean
}

export interface BoundaryPhaseItem {
  number: number
  title: string
  isCurrent: boolean
  isPast: boolean
  status: string
}

export interface BoundaryMessageItem {
  id: string
  author: string
  text: string
  speechState: string
  speechNote: string
  canReplay: boolean
}

export function buildBooksBoundary(count: number): BoundaryBookItem[] {
  return Array.from({ length: count }, (_, index) => {
    const seq = String(index + 1).padStart(2, '0')
    return {
      key: {
        packageId: `boundary-book-${seq}`,
        packageVersion: '1.0',
        identity: `boundary-id-${seq}`,
      },
      title: `边界测试剧本 ${seq}`,
      playerCount: 5 + (index % 4),
      lastPlayedAt: index === 0 ? 1000 : null,
      canStart: true,
    }
  })
}

export function buildPhasesBoundary(count: number): BoundaryPhaseItem[] {
  const currentIdx = count > 1 ? 1 : 0
  return Array.from({ length: count }, (_, index) => {
    const isPast = index < currentIdx
    const isCurrent = index === currentIdx
    return {
      number: index + 1,
      title: `边界环节 ${String(index + 1).padStart(2, '0')} · 现场推演`,
      isCurrent,
      isPast,
      status: isPast ? '已完成' : isCurrent ? '进行中' : '未开始',
    }
  })
}

export function buildMessagesBoundary(count: number): BoundaryMessageItem[] {
  return Array.from({ length: count }, (_, index) => {
    const seq = String(index + 1).padStart(2, '0')
    const isDm = index % 2 === 0
    return {
      id: `boundary-msg-${seq}`,
      author: isDm ? 'DM' : `玩家 ${(index % 6) + 1}`,
      text: isDm
        ? `第 ${seq} 条主持播报：请各位核对时间线并确认当前公开材料。`
        : `第 ${seq} 条发言：我方已核对现场记录并整理线索要点。`,
      speechState: 'Done',
      speechNote: '',
      canReplay: isDm,
    }
  })
}
