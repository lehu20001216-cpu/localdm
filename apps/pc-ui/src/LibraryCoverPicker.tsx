import { useCallback, useEffect, useRef, useState } from 'react'
import { CoverPage, type Picture } from './v3/Originals'
import type { PcCoverResult, PcPackageKey, WebView2Adapter } from './webview2-adapter'

export type LibraryCoverPickerProps = {
  adapter: Pick<WebView2Adapter, 'cover'>
  book: PcPackageKey
  hasCover?: boolean
  onChange: (choice: PcCoverResult) => void
  onBack: () => void
}

/**
 * 选封面（p15）的数据与票据封装。
 * 后端 LibraryCoverPicker.cs 的预览票据是单槽一次性有效：
 * 1) 按 CoverPage 的 onNeed(at) 逐张拉取并缓存预览图；
 * 2) 用户点击「用这张」时，先对当前居中索引重新 browse 取回最新 ticket，再紧接着 apply。
 */
export function LibraryCoverPicker({
  adapter,
  book,
  hasCover = false,
  onChange,
  onBack,
}: LibraryCoverPickerProps) {
  const [images, setImages] = useState<Picture[]>([])
  const [at, setAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [error, setError] = useState('')
  const [canReset, setCanReset] = useState(hasCover)

  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const inFlightIndicesRef = useRef(new Set<number>())
  const actionBusyRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      seqRef.current += 1
    }
  }, [book.packageId, book.packageVersion, book.identity])

  const browseWithRetry = useCallback(async (index: number): Promise<PcCoverResult> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await adapter.cover({ package: book, action: 'browse', index, ticket: '' })
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : ''
        if ((message === 'context-changed' || message === 'selection-superseded') && attempt < 2) {
          await new Promise(resolve => window.setTimeout(resolve, 40))
          continue
        }
        throw err
      }
    }
    throw new Error('browse-failed')
  }, [adapter, book])

  // 打开选封面页时先读取第 0 张与总数、外部封面锁定状态
  useEffect(() => {
    const seq = ++seqRef.current
    inFlightIndicesRef.current.clear()
    setImages([])
    setAt(0)
    setLocked(false)
    setError('')
    setCanReset(hasCover)
    setBusy(true)

    void browseWithRetry(0).then(result => {
      if (!mountedRef.current || seqRef.current !== seq) return
      if (result.coverUrl) setCanReset(true)
      if (result.external) {
        setLocked(true)
        setImages([])
        return
      }
      if (result.count > 0) {
        const next: Picture[] = Array.from({ length: result.count }, () => undefined)
        next[0] = result.preview ?? null
        setImages(next)
      } else {
        setImages([])
      }
    }).catch(() => {
      if (!mountedRef.current || seqRef.current !== seq) return
      setError('封面候选读不出来，稍后再试一次')
    }).finally(() => {
      if (mountedRef.current && seqRef.current === seq) setBusy(false)
    })
  }, [browseWithRetry, hasCover])

  const handleNeed = useCallback((index: number) => {
    if (locked || actionBusyRef.current || inFlightIndicesRef.current.has(index)) return
    const seq = seqRef.current
    inFlightIndicesRef.current.add(index)
    void browseWithRetry(index).then(result => {
      if (!mountedRef.current || seqRef.current !== seq) return
      if (result.external) {
        setLocked(true)
        return
      }
      setImages(prev => {
        if (index < 0 || index >= prev.length) return prev
        const next = prev.slice()
        next[index] = result.preview ?? null
        return next
      })
    }).catch(() => {
      if (!mountedRef.current || seqRef.current !== seq) return
      setImages(prev => {
        if (index < 0 || index >= prev.length) return prev
        const next = prev.slice()
        next[index] = null
        return next
      })
    }).finally(() => {
      inFlightIndicesRef.current.delete(index)
    })
  }, [browseWithRetry, locked])

  const handleUse = useCallback(() => {
    if (actionBusyRef.current || locked) return
    const seq = seqRef.current
    actionBusyRef.current = true
    setBusy(true)
    setError('')

    void (async () => {
      try {
        // 先重新 browse 当前居中索引，确保后端单槽 _pending 票据与选中项一致
        const fresh = await browseWithRetry(at)
        if (!mountedRef.current || seqRef.current !== seq) return
        if (fresh.external) {
          setLocked(true)
          return
        }
        if (!fresh.ticket) {
          setError('这张封面暂时用不了，换一张或再试一次')
          return
        }
        const applied = await adapter.cover({
          package: book,
          action: 'apply',
          index: at,
          ticket: fresh.ticket,
        })
        if (!mountedRef.current || seqRef.current !== seq) return
        setCanReset(Boolean(applied.coverUrl))
        onChange(applied)
        onBack()
      } catch {
        if (!mountedRef.current || seqRef.current !== seq) return
        setError('没有换上封面，请再试一次')
      } finally {
        actionBusyRef.current = false
        if (mountedRef.current && seqRef.current === seq) setBusy(false)
      }
    })()
  }, [adapter, at, book, browseWithRetry, locked, onBack, onChange])

  const handleLocal = useCallback(() => {
    if (actionBusyRef.current || locked) return
    const seq = seqRef.current
    actionBusyRef.current = true
    setBusy(true)
    setError('')

    void (async () => {
      try {
        const picked = await adapter.cover({ package: book, action: 'pick', index: 0, ticket: '' })
        if (!mountedRef.current || seqRef.current !== seq) return
        if (picked.external) {
          setLocked(true)
          return
        }
        if (!picked.ticket) {
          // 用户取消了本机文件选择
          return
        }
        const applied = await adapter.cover({
          package: book,
          action: 'apply',
          index: 0,
          ticket: picked.ticket,
        })
        if (!mountedRef.current || seqRef.current !== seq) return
        setCanReset(Boolean(applied.coverUrl))
        onChange(applied)
        onBack()
      } catch {
        if (!mountedRef.current || seqRef.current !== seq) return
        setError('换不了这张图片，请确认是 PNG 或 JPEG 且不超过 8 MB')
      } finally {
        actionBusyRef.current = false
        if (mountedRef.current && seqRef.current === seq) setBusy(false)
      }
    })()
  }, [adapter, book, locked, onBack, onChange])

  const handleNone = useCallback(() => {
    if (actionBusyRef.current || locked) return
    const seq = seqRef.current
    actionBusyRef.current = true
    setBusy(true)
    setError('')

    void (async () => {
      try {
        const resetResult = await adapter.cover({ package: book, action: 'reset', index: 0, ticket: '' })
        if (!mountedRef.current || seqRef.current !== seq) return
        setCanReset(false)
        onChange(resetResult)
        onBack()
      } catch {
        if (!mountedRef.current || seqRef.current !== seq) return
        setError('没有恢复成底色，请再试一次')
      } finally {
        actionBusyRef.current = false
        if (mountedRef.current && seqRef.current === seq) setBusy(false)
      }
    })()
  }, [adapter, book, locked, onBack, onChange])

  return (
    <CoverPage
      images={images}
      at={at}
      onAt={setAt}
      onNeed={handleNeed}
      onUse={handleUse}
      onLocal={handleLocal}
      onNone={canReset ? handleNone : undefined}
      onBack={onBack}
      busy={busy}
      locked={locked}
      error={error || undefined}
    />
  )
}
