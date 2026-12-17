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

describe('详情页公开封面', () => {
  it('浏览不发布，确认后选用，再次恢复默认', async () => {
    const onChange = vi.fn()
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      if (input.action === 'apply' && input.ticket === ticket) return { ...blank, coverUrl: jpeg }
      return input.action === 'browse' ? preview : blank
    })
    render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} />)
    expect(cover).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '选用公开封面' }))
    expect(await screen.findByRole('img', { name: '待确认封面' })).toHaveAttribute('src', jpeg)
    expect(onChange).not.toHaveBeenCalled()
    const applyButton = screen.getByRole('button', { name: '选用' })
    expect(applyButton).toHaveAccessibleDescription('确认有权公开，选作封面')
    fireEvent.click(applyButton)
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ ...blank, coverUrl: jpeg }))
    fireEvent.click(screen.getByRole('button', { name: '恢复默认底色' }))
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(blank))
  })
  it('无已审图仍能选本机图片，取消不变，外部覆盖不可篡改', async () => {
    const onChange = vi.fn()
    const cover = vi.fn(async () => blank)
    render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} />)
    const open = screen.getByRole('button', { name: '选用公开封面' })
    fireEvent.click(open)
    await waitFor(() => expect(open).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '选择本机海报' }))
    await waitFor(() => expect(open).toBeEnabled())
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    fireEvent.click(open)
    cover.mockResolvedValueOnce({ ...blank, external: true })
    fireEvent.click(open)
    await screen.findByText(/外部审核结果/)
    expect(screen.queryByRole('button', { name: '选择本机海报' })).not.toBeInTheDocument()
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

  it('选择本机海报后保留「查看包内公开页」入口与「本机图片」说明，并隐藏翻页箭头', async () => {
    const onChange = vi.fn()
    const localJpeg = 'data:image/jpeg;base64,TE9DQUw='
    const localTicket = 'f'.repeat(32)
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      if (input.action === 'pick') return { ...blank, preview: localJpeg, ticket: localTicket, count: 0, index: 0 }
      return { ...preview, count: 2, index: input.index }
    })
    render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '选用公开封面' }))
    expect(await screen.findByText('包内已审公开页 · 1 / 2')).toBeVisible()
    expect(screen.getByRole('button', { name: '上一张' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下一张' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '选择本机海报' }))
    expect(await screen.findByText('本机图片')).toBeVisible()
    expect(screen.getByRole('img', { name: '待确认封面' })).toHaveAttribute('src', localJpeg)
    expect(screen.getByRole('button', { name: '查看包内公开页' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '上一张' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '下一张' })).not.toBeInTheDocument()

    // 点「查看包内公开页」可切回包内公开页浏览
    fireEvent.click(screen.getByRole('button', { name: '查看包内公开页' }))
    expect(await screen.findByText('包内已审公开页 · 1 / 2')).toBeVisible()
    expect(screen.getByRole('button', { name: '下一张' })).toBeEnabled()
  })

  it('apply 与 reset 请求在途时不提前播报成功，完成后才更新状态', async () => {
    const onChange = vi.fn()
    let resolveApply!: (value: PcCoverResult) => void
    let resolveReset!: (value: PcCoverResult) => void
    const cover = vi.fn((input: PcCoverInput): Promise<PcCoverResult> => {
      if (input.action === 'browse') return Promise.resolve(preview)
      if (input.action === 'apply') return new Promise<PcCoverResult>(r => { resolveApply = r })
      if (input.action === 'reset') return new Promise<PcCoverResult>(r => { resolveReset = r })
      return Promise.resolve(blank)
    })
    render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '选用公开封面' }))
    const applyBtn = await screen.findByRole('button', { name: '选用' })

    fireEvent.click(applyBtn)
    expect(screen.getByRole('status')).toHaveTextContent('正在读取')
    expect(screen.getByRole('status')).not.toHaveTextContent('封面已选用')
    expect(onChange).not.toHaveBeenCalled()

    resolveApply({ ...blank, coverUrl: jpeg })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('封面已选用'))
    expect(onChange).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '恢复默认底色' }))
    expect(screen.getByRole('status')).toHaveTextContent('正在读取')
    expect(screen.getByRole('status')).not.toHaveTextContent('已恢复默认底色')

    resolveReset(blank)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已恢复默认底色'))
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('请求失败时保留当前有效封面预览，无前置预览失败时显示重试入口', async () => {
    const onChange = vi.fn()
    let mode: 'fail-browse' | 'browse-ok' | 'fail-apply' = 'fail-browse'
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      if (mode === 'fail-browse') throw new Error('host-rejected')
      if (input.action === 'apply' && mode === 'fail-apply') throw new Error('host-rejected')
      return preview
    })
    render(<LibraryCoverPicker book={book} adapter={{ cover }} onChange={onChange} />)

    // 首次 browse 失败且无前置预览：不显示图，保留「查看包内公开页」重试按钮
    fireEvent.click(screen.getByRole('button', { name: '选用公开封面' }))
    expect(await screen.findByRole('status')).toHaveTextContent('没有更改封面')
    expect(screen.queryByRole('img', { name: '待确认封面' })).not.toBeInTheDocument()
    const retryBtn = screen.getByRole('button', { name: '查看包内公开页' })
    expect(retryBtn).toBeVisible()

    // 重试 browse 成功后，apply 失败时保留当前预览图而不清空
    mode = 'browse-ok'
    fireEvent.click(retryBtn)
    expect(await screen.findByRole('img', { name: '待确认封面' })).toHaveAttribute('src', jpeg)

    mode = 'fail-apply'
    fireEvent.click(screen.getByRole('button', { name: '选用' }))
    expect(await screen.findByRole('status')).toHaveTextContent('没有更改封面')
    expect(screen.getByRole('img', { name: '待确认封面' })).toHaveAttribute('src', jpeg)
    expect(onChange).not.toHaveBeenCalled()
  })
})
