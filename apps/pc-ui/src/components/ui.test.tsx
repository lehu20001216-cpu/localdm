import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Button, Choice, Hint, HoldButton, SegmentedControl, Status, Toggle } from './ui'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './primitives/dialog'

afterEach(cleanup)

describe('通用无障碍与 Dialog 定位', () => {
  it('空字符串 aria-label 或空 label 不会退化控件可访问属性', () => {
    render(
      <div>
        <Button aria-label="   ">保存</Button>
        <Toggle id="t-empty" label="" checked={false} onChange={() => {}} />
        <Toggle id="t-named" label="自动朗读" checked={true} onChange={() => {}} />
        <Choice id="c-empty" label="  " value="a" onChange={() => {}} options={['a', 'b']} />
        <Choice id="c-named" label="模型选择" value="a" onChange={() => {}} options={['a', 'b']} />
        <Status tone="success">就绪</Status>
      </div>
    )

    const btn = screen.getByRole('button', { name: '保存' })
    expect(btn.getAttribute('aria-label')).toBeNull()
    expect(btn.className).toContain('focus-visible:outline-2')

    const emptySwitch = document.getElementById('t-empty')!
    expect(emptySwitch.getAttribute('aria-label')).toBeNull()
    expect(emptySwitch.className).toContain('focus-visible:outline-2')

    const namedSwitch = screen.getByRole('switch', { name: '自动朗读' })
    expect(namedSwitch.getAttribute('aria-label')).toBe('自动朗读')

    const emptySelect = document.getElementById('c-empty')!
    expect(emptySelect.getAttribute('aria-label')).toBeNull()
    expect(emptySelect.className).toContain('focus-visible:outline-2')

    const namedSelect = screen.getByRole('combobox', { name: '模型选择' })
    expect(namedSelect.getAttribute('aria-label')).toBe('模型选择')
  })

  it('Hint 在空文案时透传子元素', () => {
    render(
      <Hint label="   ">
        <Button>透传按钮</Button>
      </Hint>
    )
    expect(screen.getByRole('button', { name: '透传按钮' })).toBeTruthy()
  })

  it('DialogContent 通过外层 flex 包装居中且不带常驻 translate', () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent className="library-preview-dialog">
          <DialogTitle>剧本原件</DialogTitle>
          <DialogDescription>公开资料预览</DialogDescription>
        </DialogContent>
      </Dialog>
    )

    const positioner = document.querySelector('[data-slot="dialog-positioner"]')!
    const content = screen.getByRole('dialog', { name: '剧本原件' })
    expect(positioner.className).toContain('fixed')
    expect(positioner.className).toContain('inset-0')
    expect(positioner.className).toContain('flex')
    expect(positioner.className).toContain('items-center')
    expect(positioner.className).toContain('justify-center')
    expect(content.className).not.toContain('translate-x-')
    expect(content.className).not.toContain('translate-y-')
  })
})

describe('共用按住与分段控件', () => {
  it('分段控件报告当前选项并把用户选择交给调用方', () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        label="主题"
        value="night"
        options={[{ value: 'night', label: '夜场' }, { value: 'day', label: '日场' }]}
        onChange={onChange}
      />
    )

    expect(screen.getByRole('button', { name: '夜场' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '日场' }))
    expect(onChange).toHaveBeenCalledWith('day')
  })

  it('interrupts a pending hold on a disabled transition, lost capture or blur', () => {
    vi.useFakeTimers()
    try {
      const confirm = vi.fn()
      const control = (disabled = false) => <HoldButton durationMs={900} disabled={disabled} onHoldComplete={confirm}>确认</HoldButton>
      const { rerender } = render(control())
      const button = screen.getByRole('button', { name: '确认' })
      fireEvent.pointerDown(button, { button: 0, pointerId: 1 })
      rerender(control(true))
      vi.advanceTimersByTime(920)
      expect(confirm).not.toHaveBeenCalled()
      rerender(control())
      fireEvent.pointerDown(button, { button: 0, pointerId: 2 })
      fireEvent.lostPointerCapture(button, { pointerId: 2 })
      vi.advanceTimersByTime(920)
      expect(confirm).not.toHaveBeenCalled()
      // First activation arms without firing; blur cancels armed state
      fireEvent.click(button)
      expect(confirm).not.toHaveBeenCalled()
      fireEvent.blur(button)
      expect(confirm).not.toHaveBeenCalled()
      // Two-step confirmation: first click arms, second click confirms without holding
      fireEvent.click(button)
      expect(confirm).not.toHaveBeenCalled()
      fireEvent.click(button)
      expect(confirm).toHaveBeenCalledTimes(1)
      // Escape cancels armed state
      fireEvent.click(button)
      fireEvent.keyDown(button, { key: 'Escape' })
      fireEvent.click(button)
      expect(confirm).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('按住时间未满时松开会取消，按满才执行确认', () => {
    vi.useFakeTimers()
    const onConfirm = vi.fn()
    render(<HoldButton durationMs={900} onHoldComplete={onConfirm}>退回上一环</HoldButton>)
    const button = screen.getByRole('button', { name: '退回上一环' })

    fireEvent.pointerDown(button, { button: 0, pointerId: 1 })
    vi.advanceTimersByTime(899)
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.pointerUp(button, { button: 0, pointerId: 1 })
    vi.advanceTimersByTime(900)
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.pointerDown(button, { button: 0, pointerId: 2 })
    vi.advanceTimersByTime(900)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
