import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BackdropControl, HostBackdrop } from './HostBackdrop'

const first = 'a'.repeat(64)
const second = 'b'.repeat(64)
const active = {
  page: 'host' as const,
  session: { hasSession: true, sessionId: 'session-one', state: 'Playing', publicCoverHash: first }
}
const picture = () => document.querySelector('img')
const slider = () => screen.getByRole('slider', { name: '主持背景画面浓淡' })

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('P3 主持背景画', () => {
  it('浓淡立即改变画面，拉到零完全关闭；再次打开设置仍是零，调高才能恢复', () => {
    const panel = <><HostBackdrop state={active} /><BackdropControl inline /></>
    const view = render(panel)
    expect(picture()).toBeVisible()
    fireEvent.change(slider(), { target: { value: '90' } })
    const strong = Number(getComputedStyle(picture()!).opacity)
    fireEvent.change(slider(), { target: { value: '20' } })
    expect(Number(getComputedStyle(picture()!).opacity)).toBeLessThan(strong)
    fireEvent.change(slider(), { target: { value: '0' } })
    expect(slider()).toHaveValue('0')
    expect(picture()).toBeNull()
    view.unmount()
    render(panel)
    expect(slider()).toHaveValue('0')
    expect(picture()).toBeNull()
    fireEvent.change(slider(), { target: { value: '75' } })
    expect(picture()).toBeVisible()
  })

  it('换局清除旧图，授权撤销、图片加载失败与无图都只保留底色', () => {
    const { rerender } = render(<HostBackdrop state={active} />)
    const old = picture()
    expect(old).toHaveAttribute('src', '/public-cover/' + first)
    const next = { ...active.session, publicCoverHash: second, sessionId: 'session-two' }
    rerender(<HostBackdrop state={{ ...active, session: next }} />)
    expect(old).not.toBeInTheDocument()
    expect(picture()).toHaveAttribute('src', '/public-cover/' + second)
    fireEvent.error(picture()!)
    expect(picture()).toBeNull()
    rerender(<HostBackdrop state={active} />)
    expect(picture()).toBeVisible()
    for (const publicCoverHash of [undefined, '', 'file:///denied', '../' + first, 'https://example.invalid/art']) {
      rerender(<HostBackdrop state={{ ...active, session: { ...active.session, publicCoverHash } }} />)
      expect(picture()).toBeNull()
    }
  })

  it('未开局、已结束和非主持页不加载背景', () => {
    const { rerender } = render(<HostBackdrop state={{ ...active, page: 'settings' }} />)
    expect(picture()).toBeNull()
    for (const session of [{ ...active.session, hasSession: false }, { ...active.session, state: 'Prepared' },
      { ...active.session, state: 'Completed' }]) {
      rerender(<HostBackdrop state={{ ...active, session }} />)
      expect(picture()).toBeNull()
    }
  })

  it('揭晓及复盘接续本局获批封面，沿用浓淡设置；结束后不留图', () => {
    const revealed = { ...active, session: { ...active.session, state: 'Revealed', revealedText: '复盘正文' } }
    const recap = { ...revealed, session: { ...revealed.session, state: 'Completed' } }
    const panel = (state: Parameters<typeof HostBackdrop>[0]['state']) => <><HostBackdrop state={state} stage /><BackdropControl inline /></>
    const { rerender } = render(panel(active))
    fireEvent.change(slider(), { target: { value: '70' } })
    rerender(panel(revealed))
    expect(picture()).toHaveAttribute('src', '/public-cover/' + first)
    expect(slider()).toHaveValue('70')
    expect(picture()?.style.getPropertyValue('--pic')).toBe('70')
    rerender(panel(recap))
    expect(picture()).toHaveAttribute('src', '/public-cover/' + first)
    expect(slider()).toHaveValue('70')
    fireEvent.change(slider(), { target: { value: '0' } })
    expect(picture()).toBeNull()
    fireEvent.change(slider(), { target: { value: '35' } })
    expect(picture()?.style.getPropertyValue('--pic')).toBe('35')
    rerender(panel({ ...recap, session: { ...recap.session, publicCoverHash: '' } }))
    expect(picture()).toBeNull()
    rerender(panel({ ...recap, session: { ...recap.session, revealedText: '' } }))
    expect(picture()).toBeNull()
    rerender(panel(recap))
    expect(picture()).toBeVisible()
    rerender(panel({ ...recap, page: 'library' }))
    expect(picture()).toBeNull()
    rerender(panel({ ...recap, session: { ...recap.session, hasSession: false } }))
    expect(picture()).toBeNull()
  })

  it('主持台可直接关闭背景，退出滑杆归焦，外部点按轻关闭', () => {
    render(<><HostBackdrop state={active} /><BackdropControl /></>)
    const toggle = screen.getByRole('button', { name: '背景画面浓淡' })
    fireEvent.click(toggle)
    expect(slider()).toHaveFocus()
    fireEvent.change(slider(), { target: { value: '0' } })
    expect(picture()).toBeNull()
    fireEvent.keyDown(slider(), { key: 'Escape' })
    expect(toggle).toHaveFocus()
    fireEvent.click(toggle)
    expect(slider()).toHaveValue('0')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('slider')).toBeNull()
  })
})
