import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PcCoverInput, PcCoverResult, PcPackageKey, WebView2Adapter } from './webview2-adapter'

/** 仅在剧本详情由用户展开，浏览候选不会更改本机或向平板发布。 */
export type CoverPickerState = {
  adapter: Pick<WebView2Adapter, 'cover'>
  book: PcPackageKey
  onChange: (choice: PcCoverResult) => void
  /** 传了 host 就把面板挂到详情体里，触发器仍留在书名下方。 */
  host?: HTMLElement | null
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

type Phase = '' | 'reading' | 'picked' | 'applied' | 'reset' | 'failed'

type Picker = {
  open: boolean
  toggle: () => void
  close: () => void
  choice: PcCoverResult | null
  phase: Phase
  pending: boolean
  busyLabel: string
  notice: string
  request: (action: PcCoverInput['action'], index?: number) => Promise<void>
}

/** 触发器与面板共用同一份状态，面板由详情体托管时也只有一个来源。 */
export function useCoverPicker({ adapter, book, onChange, open: controlledOpen, onOpenChange }: CoverPickerState): Picker {
  const [choice, setChoice] = useState<PcCoverResult | null>(null)
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : uncontrolledOpen
  const setOpen = useCallback((next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }, [isControlled, onOpenChange])
  const [phase, setPhase] = useState<Phase>('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  // 浏览返回的票据留到用户点「确认」时使用，不能被这次请求自身清掉。
  const ticketRef = useRef('')
  const choiceRef = useRef<PcCoverResult | null>(null)
  const mountedRef = useRef(true)
  const requestSeqRef = useRef(0)

  const updateChoice = useCallback((updater: PcCoverResult | null | ((previous: PcCoverResult | null) => PcCoverResult | null)) => {
    setChoice(previous => {
      const next = typeof updater === 'function' ? updater(previous) : updater
      choiceRef.current = next
      return next
    })
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestSeqRef.current += 1
    }
  }, [book.packageId, book.packageVersion, book.identity])

  const request = useCallback(async (action: PcCoverInput['action'], index = 0) => {
    if (pending) return
    const seq = ++requestSeqRef.current
    setPending(true)
    if (action === 'browse') setPhase('reading')
    setNotice('')
    try {
      let result: PcCoverResult | undefined
      const maxAttempts = action === 'browse' ? 3 : 1
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          result = await adapter.cover({
            package: book,
            action,
            index,
            ticket: action === 'apply' ? ticketRef.current : '',
          })
          break
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : ''
          if (action === 'browse' && (message === 'context-changed' || message === 'selection-superseded') && attempt + 1 < maxAttempts) {
            await new Promise(resolve => window.setTimeout(resolve, 40))
            if (!mountedRef.current || requestSeqRef.current !== seq) return
            continue
          }
          throw err
        }
      }
      if (!result || !mountedRef.current || requestSeqRef.current !== seq) return
      ticketRef.current = result.ticket ?? ''
      updateChoice(previous => {
        if (action !== 'apply' && action !== 'reset') return result
        // 应用后宿主只回封面地址；保留刚才浏览的那张预览与页码，别让面板退化成本机图片。
        return {
          ...result,
          preview: result.preview ?? previous?.preview ?? null,
          count: result.count || previous?.count || 0,
          index: result.count ? result.index : (previous?.index ?? 0),
        }
      })
      if (action === 'apply' || action === 'reset') {
        onChange(result)
        setNotice(action === 'reset' ? '已恢复默认底色' : '封面已选用，可在主持台调整背景浓淡')
        setPhase(action === 'apply' ? 'applied' : 'reset')
      } else if (action === 'pick') {
        setPhase(result.preview ? 'picked' : '')
      } else {
        setPhase('')
      }
    } catch {
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      setNotice(LABEL.failed)
      if (!choiceRef.current?.preview) setPhase('failed')
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) setPending(false)
    }
  }, [adapter, book, onChange, pending, updateChoice])

  return {
    open,
    toggle: () => {
      if (open) { setOpen(false); return }
      updateChoice(null)
      setNotice('')
      setPhase('')
      ticketRef.current = ''
      setOpen(true)
      void request('browse')
    },
    close: () => setOpen(false),
    choice,
    phase,
    pending,
    busyLabel: pending || phase === 'reading' ? '正在读取' : '',
    notice,
    request,
  }
}

const LABEL: Record<string, string> = {
  '': '',
  reading: '正在读取',
  picked: '',
  applied: '封面已选用，可在主持台调整背景浓淡',
  reset: '已恢复默认底色',
  failed: '没有更改封面。请核对图片或重新打开详情再试。',
}

export function CoverPickerTrigger({ picker }: { picker: Picker }) {
  return <button
    type="button"
    className="tx press"
    aria-expanded={picker.open}
    disabled={picker.pending}
    onClick={picker.toggle}
  >选用公开封面</button>
}

/** 面板按第二版补稿排在右侧详情体：左预览、右说明，确认块贴右下。 */
export function CoverPickerPanel({ picker }: { picker: Picker }) {
  const confirmId = useId()
  const { choice, phase, pending, notice } = picker
  const external = Boolean(choice?.external)
  const failed = phase === 'failed'
  const local = phase === 'picked'
  const showFigure = Boolean(choice?.preview) && !external && !failed
  const browsing = phase === '' || phase === 'picked'
  const showConfirm = !external && !failed && !pending && browsing && Boolean(choice?.ticket)
  const message = pending ? LABEL.reading : failed ? LABEL.failed : notice || LABEL[phase]
  const wide = !showFigure
  return <div className="cvp" role="region" aria-label="公开封面" aria-busy={pending}>
    {showFigure && <figure>
      <img alt="待确认封面" src={choice?.preview ?? ''} style={pending ? { opacity: .35 } : undefined} />
      <figcaption>
        {local ? '本机图片' : <>
          <button type="button" className="ib" aria-label="上一张" title="上一张" disabled={pending || !choice || choice.index === 0}
            onClick={() => void picker.request('browse', (choice?.index ?? 0) - 1)}>
            <svg className="i li" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          </button>
          <span>{choice && choice.count ? `包内已审公开页 · ${choice.index + 1} / ${choice.count}` : '本机图片'}</span>
          <button type="button" className="ib" aria-label="下一张" title="下一张" disabled={pending || !choice || choice.index + 1 >= choice.count}
            onClick={() => void picker.request('browse', (choice?.index ?? 0) + 1)}>
            <svg className="i li" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
          </button>
        </>}
      </figcaption>
    </figure>}
    <div className={'r' + (wide ? ' w' : '')}>
      {message && <p className="nt0" role="status">{message}</p>}
      {external ? <p>本机已配置外部封面，优先使用外部审核结果。</p> : <>
        <p>仅选用可向全桌展示的图片。支持不透明 PNG 或 JPEG，最大 8 MB、600 万像素。</p>
        <div className="ac">
          <button type="button" className="tx press" disabled={pending} onClick={() => void picker.request('pick')}>选择本机海报</button>
          {(local || failed) && <button type="button" className="tx press" disabled={pending} onClick={() => void picker.request('browse', 0)}>查看包内公开页</button>}
          {choice?.coverUrl && <button type="button" className="tx press" disabled={pending} onClick={() => void picker.request('reset')}>恢复默认底色</button>}
        </div>
      </>}
    </div>
    {showConfirm && <div className="yes">
      <p id={confirmId}>确认有权公开，选作封面</p>
      <button type="button" className="cta press" aria-describedby={confirmId} onClick={() => void picker.request('apply')}>选用</button>
    </div>}
  </div>
}

/** 独立使用（含自带触发器与内联面板）的兼容形态；给了 host 则把面板送到详情体。 */
export function LibraryCoverPicker({ adapter, book, onChange, host, open, onOpenChange }: CoverPickerState) {
  const picker = useCoverPicker({ adapter, book, onChange, open, onOpenChange })
  const panel = picker.open ? <CoverPickerPanel picker={picker} /> : null
  return <section className="ov-sec" aria-label="公开封面">
    <CoverPickerTrigger picker={picker} />
    {host ? panel && createPortal(panel, host) : panel}
  </section>
}
