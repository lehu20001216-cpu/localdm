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
})
