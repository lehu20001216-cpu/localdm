import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { WebView2Adapter } from './webview2-adapter'
import type { PcLibraryRow, PcTransport } from './webview2-adapter'

// 真实 1x1 PNG（用于 jsdom 触发 img onLoad / onError，不使用损坏截断图片字节）
const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

// 真实剧本资产夹具：覆盖无封面、封面加载失败、及《请将我深埋》《年轮》《瑾园孤花》真实采样主色
const rows: PcLibraryRow[] = [
  { title: '请将我深埋', canStart: true, coverUrl: validPng, accentColor: '#41574e' },
  { title: '年轮', canStart: true, coverUrl: validPng, accentColor: '#8c3637' },
  { title: '瑾园孤花', canStart: true, coverUrl: validPng, accentColor: '#654e36' },
  { title: '请将我深埋·无封面', canStart: true },
  { title: '年轮·封面加载失败', canStart: true, coverUrl: validPng },
].map((item, index) => ({
  ...item, playerCount: 6, key: { packageId: 'v2-real-fixture-' + index, packageVersion: '1', identity: 'real-' + index },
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

describe('真实剧本动态封面取色与无封面/封面失败干净回退', () => {
  // 用户 12-19 决定书架一律用书名占位、不显示封面图；恢复封面时去掉 .skip
  it.skip.each([false, true])('《请将我深埋》还原深墨绿，《年轮》《瑾园孤花》保留独立动态色，无封面与封面失败干净回退第二版默认底色（白天：%s）', async day => {
    mountLibrary(day)
    const shelf = await screen.findByTestId('production-library')
    const shell = document.getElementById('dm-v2')!

    const buryBook = await within(shelf).findByRole('option', { name: /^请将我深埋，/ })
    const ringsBook = within(shelf).getByRole('option', { name: /^年轮，/ })
    const flowerBook = within(shelf).getByRole('option', { name: /^瑾园孤花，/ })
    const noCoverBook = within(shelf).getByRole('option', { name: /请将我深埋·无封面/ })
    const brokenCoverBook = within(shelf).getByRole('option', { name: /年轮·封面加载失败/ })

    // 1. 《请将我深埋》：计算为第二版沉静深墨绿（暗色 #0a0c0b / 日场温润石纸 #ebe8e1）
    fireEvent.click(buryBook)
    expect(shelf).not.toHaveAttribute('data-fallback')
    expect(shelf.style.getPropertyValue('--glow')).toBe('#41574e')
    const buryBg = shelf.style.getPropertyValue('--bg')
    const buryPop = shelf.style.getPropertyValue('--pop')
    expect(buryBg).toBe(day ? '#ebe8e1' : '#0a0c0b')
    expect(buryPop).toBe(day ? '#faf8f3' : '#131816')
    expect(shell.style.getPropertyValue('--bg')).toBe(buryBg)
    expect(shell.style.getPropertyValue('--pop')).toBe(buryPop)

    // 2. 《年轮》：保留自身独立动态封面主题（暗色光晕压稳防过亮，日场保留原封面光晕色）
    fireEvent.click(ringsBook)
    expect(shelf).not.toHaveAttribute('data-fallback')
    const ringsGlow = shelf.style.getPropertyValue('--glow')
    expect(ringsGlow).toMatch(/^#[0-9a-f]{6}$/i)
    if (day) expect(ringsGlow).toBe('#8c3637')
    else expect(ringsGlow).not.toBe('#41574e')
    const ringsBg = shelf.style.getPropertyValue('--bg')
    expect(ringsBg).toMatch(/^#[0-9a-f]{6}$/i)
    expect(ringsBg).not.toBe(buryBg)
    expect(shell.style.getPropertyValue('--bg')).toBe(ringsBg)

    // 3. 《瑾园孤花》：保留自身独立动态封面主题
    fireEvent.click(flowerBook)
    expect(shelf).not.toHaveAttribute('data-fallback')
    const flowerGlow = shelf.style.getPropertyValue('--glow')
    expect(flowerGlow).toMatch(/^#[0-9a-f]{6}$/i)
    if (day) expect(flowerGlow).toBe('#654e36')
    else expect(flowerGlow).not.toBe(ringsGlow)
    const flowerBg = shelf.style.getPropertyValue('--bg')
    expect(flowerBg).toMatch(/^#[0-9a-f]{6}$/i)
    expect(flowerBg).not.toBe(buryBg)
    expect(flowerBg).not.toBe(ringsBg)
    expect(shell.style.getPropertyValue('--bg')).toBe(flowerBg)

    // 4. 无封面回退：干净使用第二版默认语义背景，data-gl="0"，无行内覆盖，无红/紫杂色光斑
    fireEvent.click(noCoverBook)
    expect(shelf).toHaveAttribute('data-fallback', 'true')
    expect(shelf.getAttribute('data-gl')).toBe('0')
    expect(shell.style.getPropertyValue('--bg')).toBe('')
    expect(shell.style.getPropertyValue('--pop')).toBe('')
    const noCoverSpine = noCoverBook.querySelector('.nc')
    expect(noCoverSpine).toHaveAttribute('data-gl', '0')

    // 5. 封面加载失败回退：干净使用第二版默认语义背景，data-gl="0"，无红边/杂色光斑
    fireEvent.click(brokenCoverBook)
    const poster = brokenCoverBook.querySelector('img')!
    expect(poster).toHaveAttribute('src', validPng)
    fireEvent.error(poster)
    expect(shelf).toHaveAttribute('data-fallback', 'true')
    expect(shelf.getAttribute('data-gl')).toBe('0')
    expect(shell.style.getPropertyValue('--bg')).toBe('')
    expect(shell.style.getPropertyValue('--pop')).toBe('')
  })
})
