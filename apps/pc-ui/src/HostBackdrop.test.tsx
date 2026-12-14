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

  it('未开局、非主持页和揭秘模式下不加载背景', () => {
    const { rerender } = render(<HostBackdrop state={{ ...active, page: 'settings' }} />)
    expect(picture()).toBeNull()
    for (const session of [{ ...active.session, hasSession: false }, { ...active.session, state: 'Prepared' },
      { ...active.session, state: 'Revealed' }]) {
      rerender(<HostBackdrop state={{ ...active, session }} />)
      expect(picture()).toBeNull()
    }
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
