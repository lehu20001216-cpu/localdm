import { useState } from 'react'
import type { PcCoverInput, PcCoverResult, PcPackageKey, WebView2Adapter } from './webview2-adapter'

/** 仅在剧本详情由用户展开，浏览候选不会更改本机或向平板发布。 */
export function LibraryCoverPicker({ adapter, book, onChange }: {
  adapter: Pick<WebView2Adapter, 'cover'>
  book: PcPackageKey
  onChange: (choice: PcCoverResult) => void
}) {
  const [choice, setChoice] = useState<PcCoverResult | null>(null)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState(false)

  async function request(action: PcCoverInput['action'], index = 0) {
    if (pending) return
    setPending(true)
    setNotice('')
    try {
      const result = await adapter.cover({ package: book, action, index, ticket: action === 'apply' ? choice?.ticket ?? '' : '' })
      setChoice(result)
      if (action === 'apply' || action === 'reset') {
        onChange(result)
        setNotice(action === 'reset' ? '已恢复默认底色' : '封面已选用，可在主持台调整背景浓淡')
      }
    } catch {
      setChoice(null)
      setNotice('没有更改封面。请核对图片或重新打开详情再试。')
    } finally { setPending(false) }
  }

  return <section className="ov-sec" aria-label="公开封面" aria-busy={pending}>
    <button type="button" className="ghost press" aria-expanded={open} disabled={pending} onClick={() => {
      if (!open) { setChoice(null); void request('browse') }
      setOpen(!open)
    }}>选用公开封面</button>
    {open && <>
      {choice?.external ? <p>本机已配置外部封面，优先使用外部审核结果。</p> : <>
        {choice?.preview && <figure>
          <img alt="待确认封面" src={choice.preview} />
          <figcaption>{choice.count ? `包内已审公开页 · ${choice.index + 1} / ${choice.count}` : '本机图片'}</figcaption>
        </figure>}
        {choice && choice.count > 1 && <>
          <button type="button" className="ghost press" disabled={pending || choice.index === 0} onClick={() => void request('browse', choice.index - 1)}>上一张</button>
          <button type="button" className="ghost press" disabled={pending || choice.index + 1 >= choice.count} onClick={() => void request('browse', choice.index + 1)}>下一张</button>
        </>}
        {choice?.ticket && <button type="button" className="cta press" disabled={pending} onClick={() => void request('apply')}>确认有权公开，选作封面</button>}
        <p>仅选用可向全桌展示的图片。支持不透明 PNG 或 JPEG，最大 8 MB、600 万像素。</p>
        <button type="button" className="ghost press" disabled={pending} onClick={() => void request('pick')}>选择本机海报</button>
        {!choice?.count && <button type="button" className="ghost press" disabled={pending} onClick={() => void request('browse')}>查看包内公开页</button>}
        {choice?.coverUrl && <button type="button" className="ghost press" disabled={pending} onClick={() => void request('reset')}>恢复默认底色</button>}
      </>}
      <p role="status">{pending ? '正在读取' : notice || (!choice?.external && !choice?.preview ? '未选用新图，原设置不变。' : '')}</p>
    </>}
  </section>
}
