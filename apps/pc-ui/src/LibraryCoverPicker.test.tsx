import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LibraryCoverPicker } from './LibraryCoverPicker'
import { WebView2Adapter } from './webview2-adapter'
import type { PcCoverInput, PcCoverResult, PcTransport } from './webview2-adapter'

const book = { packageId: 'fixture', packageVersion: '1', identity: 'a'.repeat(64) }
const jpeg = 'data:image/jpeg;base64,YQ=='
const ticket = 'e'.repeat(32)
const blank: PcCoverResult = { key: book, external: false, coverUrl: null, accentColor: null, preview: null, ticket: null, index: 0, count: 0 }
const preview = { ...blank, preview: jpeg, ticket, count: 1 }

afterEach(cleanup)

describe('详情页公开封面（p15 选封面）', () => {
  it('浏览不发布，确认后先取新票据再选用，恢复底色调用 reset', async () => {
    const onChange = vi.fn()
    const onBack = vi.fn()
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      if (input.action === 'apply' && input.ticket === ticket) return { ...blank, coverUrl: jpeg }
      return input.action === 'browse' ? preview : blank
    })
    render(<LibraryCoverPicker book={book} hasCover adapter={{ cover }} onChange={onChange} onBack={onBack} />)
    expect(await screen.findByRole('option', { name: '第 1 张，一共 1 张' })).toBeVisible()
    await waitFor(() => expect(document.querySelector(`img[src="${jpeg}"]`)).not.toBeNull())
    expect(onChange).not.toHaveBeenCalled()

    const applyButton = screen.getByRole('button', { name: '用这张，平板上也会显示' })
    fireEvent.click(applyButton)
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ ...blank, coverUrl: jpeg }))
    expect(onBack).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '不用封面' }))
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(blank))
    expect(onBack).toHaveBeenCalledTimes(2)
  })

  it('无已审图仍能选本机图片，取消不变，外部覆盖不可篡改', async () => {
    const onChange = vi.fn()
    const onBack = vi.fn()
    const cover = vi.fn(async () => blank)
    const { rerender } = render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} onBack={onBack} />)

    expect(await screen.findByText('包里没有能当封面的图，可以用本机的')).toBeVisible()
    const localBtn = screen.getByRole('button', { name: '用本机图片' })
    fireEvent.click(localBtn)
    await waitFor(() => expect(localBtn).toBeEnabled())
    expect(onChange).not.toHaveBeenCalled()
    expect(document.querySelector('img')).toBeNull()

    cover.mockResolvedValueOnce({ ...blank, external: true })
    rerender(
      <LibraryCoverPicker
        book={{ ...book, packageVersion: '2' }}
        adapter={{ cover }}
        onChange={onChange}
        onBack={onBack}
      />,
    )
    expect(await screen.findByText('这台电脑另外配过封面，先用那一张')).toBeVisible()
    expect(screen.queryByRole('button', { name: '用本机图片' })).not.toBeInTheDocument()
  })

  it('拒绝回传任意路径或错包的预览票据', async () => {
    let receive: (data: unknown) => void = () => {}
    let data: unknown = preview
    const transport: PcTransport = {
      send: ({ version, epoch, revision, requestId }) => receive({ version, epoch, revision, requestId, data, ok: true }),
      subscribe: listener => { receive = listener; return () => {} }
    }
    const adapter = new WebView2Adapter(transport, { epoch: crypto.randomUUID(), revision: 1 })
    const browse = () => adapter.cover({ package: book, action: 'browse', index: 0, ticket: '' })
    await expect(browse()).resolves.toEqual(preview)
    for (const invalid of [{ path: 'image.png' }, { preview: 'file:///local' }, { key: { ...book, packageVersion: '2' } }, { ticket: null }]) {
      data = { ...preview, ...invalid }
      await expect(browse()).rejects.toThrow('invalid-response')
    }
    adapter.dispose()
  })

  it('多张包内候选可按需加载并切换居中项，用本机图片通过 pick + apply 完成', async () => {
    const onChange = vi.fn()
    const onBack = vi.fn()
    const localJpeg = 'data:image/jpeg;base64,TE9DQUw='
    const localTicket = 'f'.repeat(32)
    const secondJpeg = 'data:image/jpeg;base64,U0VDT05E'
    const secondTicket = 'b'.repeat(32)
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      if (input.action === 'pick') return { ...blank, preview: localJpeg, ticket: localTicket, count: 0, index: 0 }
      if (input.action === 'apply') return { ...blank, coverUrl: input.ticket === localTicket ? localJpeg : secondJpeg }
      return input.index === 1
        ? { ...blank, preview: secondJpeg, ticket: secondTicket, count: 2, index: 1 }
        : { ...preview, count: 2, index: 0 }
    })
    render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} onBack={onBack} />)

    const opt1 = await screen.findByRole('option', { name: '第 1 张，一共 2 张' })
    const opt2 = await screen.findByRole('option', { name: '第 2 张，一共 2 张' })
    expect(opt1).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(opt2)
    expect(opt2).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(screen.getByRole('button', { name: '用本机图片' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ ...blank, coverUrl: localJpeg }))
    expect(cover).toHaveBeenCalledWith({ package: book, action: 'pick', index: 0, ticket: '' })
    expect(cover).toHaveBeenCalledWith({ package: book, action: 'apply', index: 0, ticket: localTicket })
  })

  it('apply 与 reset 请求在途时不提前回调成功，完成后才更新状态', async () => {
    const onChange = vi.fn()
    const onBack = vi.fn()
    let resolveApply!: (value: PcCoverResult) => void
    let resolveReset!: (value: PcCoverResult) => void
    const cover = vi.fn((input: PcCoverInput): Promise<PcCoverResult> => {
      if (input.action === 'browse') return Promise.resolve(preview)
      if (input.action === 'apply') return new Promise<PcCoverResult>(r => { resolveApply = r })
      if (input.action === 'reset') return new Promise<PcCoverResult>(r => { resolveReset = r })
      return Promise.resolve(blank)
    })
    render(<LibraryCoverPicker book={book} hasCover adapter={{ cover }} onChange={onChange} onBack={onBack} />)
    const applyBtn = await screen.findByRole('button', { name: '用这张，平板上也会显示' })
    await waitFor(() => expect(applyBtn).toBeEnabled())

    fireEvent.click(applyBtn)
    await waitFor(() => expect(screen.getByRole('button', { name: '正在换' })).toBeDisabled())
    expect(onChange).not.toHaveBeenCalled()

    resolveApply({ ...blank, coverUrl: jpeg })
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))

    const resetBtn = screen.getByRole('button', { name: '不用封面' })
    fireEvent.click(resetBtn)
    expect(resetBtn).toBeDisabled()
    expect(onChange).toHaveBeenCalledTimes(1)

    resolveReset(blank)
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
  })

  it('请求失败时保留当前有效封面预览并提示错误，不触发 onChange', async () => {
    const onChange = vi.fn()
    const onBack = vi.fn()
    let mode: 'fail-browse' | 'browse-ok' | 'fail-apply' = 'fail-browse'
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      if (mode === 'fail-browse') throw new Error('host-rejected')
      if (input.action === 'apply' && mode === 'fail-apply') throw new Error('host-rejected')
      return preview
    })
    const { rerender } = render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} onBack={onBack} />)

    // 首次 browse 失败：显示错误提示，不显示候选图，保留返回按钮
    expect(await screen.findByRole('alert')).toHaveTextContent('封面候选读不出来')
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: '返回' })).toBeVisible()

    // 切包重新 browse 成功后，apply 失败时保留当前预览图而不清空
    mode = 'browse-ok'
    rerender(
      <LibraryCoverPicker
        book={{ ...book, packageVersion: '2' }}
        adapter={{ cover }}
        onChange={onChange}
        onBack={onBack}
      />,
    )
    await waitFor(() => expect(document.querySelector(`img[src="${jpeg}"]`)).not.toBeNull())

    mode = 'fail-apply'
    fireEvent.click(screen.getByRole('button', { name: '用这张，平板上也会显示' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('没有换上封面')
    expect(document.querySelector(`img[src="${jpeg}"]`)).not.toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})
