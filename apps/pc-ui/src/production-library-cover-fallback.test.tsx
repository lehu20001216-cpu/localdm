import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { WebView2Adapter } from './webview2-adapter'
import type { PcLibraryRow, PcTransport } from './webview2-adapter'

const jpeg = 'data:image/jpeg;base64,/9j/2Q=='
const rows: PcLibraryRow[] = [
  { title: '不带海报甲', canStart: true },
  { title: '不带海报乙', canStart: true },
  { title: '海报原色不足', canStart: true, coverUrl: jpeg },
  { title: '海报可取色', canStart: true, coverUrl: jpeg, accentColor: '#245367' },
].map((item, index) => ({
  ...item, playerCount: 6, key: { packageId: 'v5-test-' + index, packageVersion: '1', identity: 'test-' + index },
}))

function mountLibrary(day: boolean) {
  let receive: (result: unknown) => void = () => {}
  const transport: PcTransport = {
    send(message) {
      queueMicrotask(() => {
        const { requestId, revision, epoch, command } = message
        const base = { version: 1, requestId, revision, epoch }
        if (command === 'library.list') receive({ ...base, ok: true, data: rows })
        else if (command === 'library.select') receive({ ...base, ok: true, data: { accepted: true, command } })
        else receive({ ...base, ok: false, error: 'not-found-or-rejected' })
      })
    },
    subscribe(listener) {
      receive = listener
      return () => { receive = () => {} }
    },
  }
  const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
  render(<div id="dm-v2" className={day ? 'day app-shell' : 'app-shell'}><ProductionLibrary adapter={adapter} run={async () => false} /></div>)
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(cleanup)

describe('书架无可用原画主色时的回退', () => {
  it.each([false, true])('保留已加载海报，沿用日夜对应的标准底；其他书的原色不变（白天：%s）', async day => {
    mountLibrary(day)
    const shelf = await screen.findByTestId('production-library')
    const noPosterA = await within(shelf).findByRole('option', { name: /不带海报甲/ })
    const noPosterB = within(shelf).getByRole('option', { name: /不带海报乙/ })
    const mutedPoster = within(shelf).getByRole('option', { name: /海报原色不足/ })
    const tintedPoster = within(shelf).getByRole('option', { name: /海报可取色/ })

    fireEvent.click(noPosterA)
    const firstGlow = shelf.getAttribute('data-gl')
    expect(shelf).not.toHaveAttribute('data-fallback')
    fireEvent.click(noPosterB)
    const secondGlow = shelf.getAttribute('data-gl')
    expect(secondGlow).not.toBe(firstGlow)
    expect(shelf).not.toHaveAttribute('data-fallback')

    fireEvent.click(mutedPoster)
    const poster = mutedPoster.querySelector('img')!
    expect(poster).toHaveAttribute('src', jpeg)
    fireEvent.load(poster)
    expect(shelf).toHaveAttribute('data-fallback', 'true')
    expect(mutedPoster.querySelector('img')).toBe(poster)

    fireEvent.click(tintedPoster)
    expect(shelf).not.toHaveAttribute('data-fallback')
    expect(shelf.style.getPropertyValue('--glow')).toBe('#245367')
    fireEvent.click(noPosterA)
    expect(shelf).not.toHaveAttribute('data-fallback')
    expect(shelf.getAttribute('data-gl')).toBe(firstGlow)
    fireEvent.click(noPosterB)
    expect(shelf.getAttribute('data-gl')).toBe(secondGlow)
  })
})
