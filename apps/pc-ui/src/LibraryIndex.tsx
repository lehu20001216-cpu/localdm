import { useState } from 'react'
import { LayoutGrid, Search, X } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './components/primitives/dialog'
import { libraryRowKey, shelfCoverUrl } from './shelf-layout'
import type { PcLibraryRow } from './webview2-adapter'
import './styles/library-index.css'

type LibraryIndexProps = {
  rows: readonly PcLibraryRow[]
  selected: PcLibraryRow | null
  onPick: (row: PcLibraryRow) => void
  tones: readonly (readonly [string, string, string])[]
}

const normalized = (text: string) => text.normalize('NFKC').trim().toLowerCase()

// 搜索只过滤已经拿到的公开书架，无须请求详情、访问原件或隐式开局。
export function LibraryIndex({ rows, selected, onPick, tones }: LibraryIndexProps) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const needle = normalized(query)
  // 退出时保留同一批封面到 Radix 卸载；下次打开再清空，避免闪出空结果。
  const matches = rows.map((row, index) => ({ row, index }))
    .filter(({ row }) => normalized(row.title).includes(needle))
  return <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) setQuery('') }}>
    <DialogTrigger asChild>
      <button type="button" className="ghost press library-index-trigger" aria-label="全部剧本">
        <LayoutGrid aria-hidden="true" size={18} /><span>全部</span>
      </button>
    </DialogTrigger>
    <DialogContent className="library-index" inert={!open} showCloseButton={false}>
      <DialogTitle className="sr-only">全部剧本</DialogTitle>
      <div className="library-index-heading">
        <Search size={22} aria-hidden="true" />
        <input type="search" aria-label="找剧本" placeholder="找剧本" value={query} onChange={event => setQuery(event.target.value)} />
        <DialogDescription aria-live="polite">{matches.length} 本</DialogDescription>
        <DialogClose aria-label="收起全部剧本"><X size={22} aria-hidden="true" /></DialogClose>
      </div>
      {matches.length === 0 ? <p role="status">没找到符合条件的剧本</p> :
        <ul className="library-index-grid" aria-label="剧本列表">
          {matches.map(({ row, index }) => {
            const key = libraryRowKey(row.key)
            const [hi, lo, ink] = tones[index % tones.length]
            const cover = shelfCoverUrl(row.coverUrl)
            return <li key={key}>
              <DialogClose asChild>
                <button type="button" aria-pressed={!!selected && libraryRowKey(selected.key) === key}
                  onClick={() => onPick(row)}>
                  <span className="library-index-cover" aria-hidden="true"
                    style={{ color: ink, backgroundImage: `linear-gradient(145deg, ${hi}, ${lo})` }}>
                    {cover ? <img alt="" src={cover} loading="lazy" /> : <span>{row.title}</span>}
                  </span>
                  <span className="library-index-title" title={row.title}>{row.title}</span>
                  <small>{row.playerCount} 人{row.canStart ? '' : ' · 准备未完成'}</small>
                </button>
              </DialogClose>
            </li>
          })}
        </ul>}
    </DialogContent>
  </Dialog>
}
