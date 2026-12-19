import { useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from './components/primitives/dialog'
import type { PcBgmSummary, PcErrataDocument, PcImportInventory, PcInventoryEntry } from './webview2-adapter'

const cnDigits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function cnNumber(value: number): string {
  if (value <= 10) return cnDigits[value] ?? String(value)
  if (value < 20) return '十' + (cnDigits[value - 10] ?? '')
  return (cnDigits[Math.floor(value / 10)] ?? '') + '十' + (value % 10 ? (cnDigits[value % 10] ?? '') : '')
}

export const INVENTORY_GROUP_ORDER = [
  'Pending',
  'Unused',
  'Excluded',
  'CoverCandidate',
  'RolePoster',
  'Errata',
  'BgmTracklist',
  'BgmUsage',
  'ReferenceLink',
  'Audio',
  'Handbook',
  'Role',
  'ClueCard',
] as const

export const INVENTORY_GROUP_LABELS: Record<string, string> = {
  Pending: '待定用途',
  Unused: '未用到',
  Excluded: '被排除',
  CoverCandidate: '封面候选',
  RolePoster: '角色海报',
  Errata: '勘误',
  BgmTracklist: '歌单',
  BgmUsage: '歌单用法',
  ReferenceLink: '参考链接',
  Audio: '音频',
  Handbook: '手册',
  Role: '角色本',
  ClueCard: '线索卡',
}

const ICON_X = '<path d="M18 6 6 18" /><path d="m6 6 12 12" />'

function CloseSvg() {
  return (
    <svg className="i li" viewBox="0 0 24 24" aria-hidden="true">
      <g dangerouslySetInnerHTML={{ __html: ICON_X }} />
    </svg>
  )
}

/** 照第二版稿 bgm0 移植：每首有没有音频、用在哪些环节，路径悬停才出现。 */
export function BgmTracklistTab({ bgmSummary }: { bgmSummary?: PcBgmSummary | null }) {
  if (!bgmSummary || bgmSummary.tracks.length === 0) {
    return (
      <p className="emp" data-testid="bgm-empty">
        未登记官方歌单
      </p>
    )
  }

  return (
    <ol className="bg1" data-testid="bgm-track-list">
      {bgmSummary.tracks.map(track => {
        const miss = !track.matchedAudioPath
        const idle = !miss && (track.isUnused || track.usedInPhases.length === 0)
        const rightText = miss
          ? '没有音频'
          : idle
            ? '没用上'
            : track.usedInPhases.join('、')
        const tooltip = miss
          ? '没有匹配到音频文件'
          : track.matchedAudioPath ?? undefined

        return (
          <li
            key={track.order}
            className={miss ? 'x' : undefined}
            title={tooltip}
            data-testid={`bgm-track-${track.order}`}
          >
            <em>{cnNumber(track.order)}</em>
            <b>{track.title}</b>
            <span>{track.artist ?? ''}</span>
            <i className={miss ? 'w' : idle ? 'u' : undefined}>{rightText}</i>
          </li>
        )
      })}
    </ol>
  )
}

/** 照第二版稿 inv0 移植：左列去向，右列该组文件。待定用途排第一带圆点，原因只在待定组出现，副本悬停看来源。 */
export function ImportInventoryTab({ importInventory }: { importInventory?: PcImportInventory | null }) {
  const groups = useMemo(() => {
    if (!importInventory) return []
    const byDisposition = new Map<string, PcInventoryEntry[]>()
    for (const entry of importInventory.entries) {
      const key = entry.isUnused ? 'Unused' : entry.disposition
      const bucket = byDisposition.get(key)
      if (bucket) bucket.push(entry)
      else byDisposition.set(key, [entry])
    }
    const orderedKeys = [
      ...INVENTORY_GROUP_ORDER.filter(k => byDisposition.has(k)),
      ...[...byDisposition.keys()].filter(k => !(INVENTORY_GROUP_ORDER as readonly string[]).includes(k)),
    ]
    return orderedKeys.map(disposition => {
      const items = byDisposition.get(disposition) ?? []
      const label = INVENTORY_GROUP_LABELS[disposition] ?? items[0]?.dispositionLabel ?? disposition
      return { disposition, label, items }
    })
  }, [importInventory])

  const [selectedIndex, setSelectedIndex] = useState(0)

  if (!importInventory) {
    return (
      <p className="emp" data-testid="inventory-legacy-empty">
        旧版导入，无清单
      </p>
    )
  }

  const safeIndex = selectedIndex < groups.length ? selectedIndex : 0
  const currentGroup = groups[safeIndex] ?? null

  return (
    <div className="fl1 iv">
      <ol className="sb" role="listbox" aria-label="导入清单分类">
        {groups.map((group, idx) => {
          const isSelected = idx === safeIndex
          const isPending = group.disposition === 'Pending'
          return (
            <li
              key={group.disposition}
              className={`${isSelected ? 'n' : ''} ${isPending ? 'w' : ''}`.trim()}
              data-testid={`inventory-group-${group.disposition}`}
            >
              <button
                type="button"
                role="option"
                aria-selected={isSelected}
                data-testid="inventory-group-title"
                onClick={() => setSelectedIndex(idx)}
              >
                {group.label}
              </button>
            </li>
          )
        })}
      </ol>
      <div className="iv1 sb" data-testid="inventory-entries">
        {currentGroup ? (
          currentGroup.items.map(entry => {
            const showDir = entry.relativePath && entry.relativePath !== entry.fileName
            const hasDuplicates = Boolean(entry.duplicateSources && entry.duplicateSources.length > 0)
            const showReason = currentGroup.disposition === 'Pending' && Boolean(entry.reason)
            return (
              <div key={entry.relativePath} className="f0" data-testid="inventory-entry">
                <b>{entry.fileName}</b>
                {showDir && <small>{entry.relativePath}</small>}
                {entry.assignedRoleId && <small>{entry.assignedRoleId}</small>}
                {hasDuplicates && (
                  <em title={entry.duplicateSources!.join('、')}>另有副本</em>
                )}
                {showReason && <p>{entry.reason}</p>}
              </div>
            )
          })
        ) : (
          <p className="emp">清单为空</p>
        )}
      </div>
    </div>
  )
}

/** 照第二版稿 er0 移植：概览里的官方勘误全屏阅读层。 */
export function ErrataOverlay({
  open,
  onOpenChange,
  documents,
  container,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  documents: readonly PcErrataDocument[]
  container: HTMLElement | null
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent
          unstyled
          hideOverlay
          showCloseButton={false}
          container={container}
          className="lb-backdrop"
          aria-label="官方勘误"
          aria-describedby={undefined}
          onClick={event => { if (event.target === event.currentTarget) onOpenChange(false) }}
        >
          <DialogTitle className="sr-only">官方勘误</DialogTitle>
          <div className="v2-pc-stage">
            <div className="lb er0" data-testid="errata-section">
              <div className="sb">
                <h2>官方勘误</h2>
                <p className="s0">与手册冲突时，以勘误为准</p>
                {documents.map(doc => (
                  <article key={doc.relativePath} data-testid="errata-doc">
                    <h3>{doc.title}</h3>
                    <p>{doc.plainText}</p>
                  </article>
                ))}
              </div>
              <button
                type="button"
                className="ib"
                aria-label="关闭勘误"
                onClick={() => onOpenChange(false)}
              >
                <CloseSvg />
              </button>
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}
