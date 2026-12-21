import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { V3HoldButton } from './V3HoldButton'
import { V3Surface } from './V3Surface'

describe('V3HoldButton 行为与按住门禁', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('轻点或按住不足时长松手不会触发回调，且取消进度态', () => {
    const onConfirm = vi.fn()
    const onHoldCancel = vi.fn()
    render(
      <V3Surface theme="dim">
        <V3HoldButton eyebrow="按住进入" label="补充调查" onConfirm={onConfirm} onHoldCancel={onHoldCancel} />
      </V3Surface>,
    )

    const button = screen.getByRole('button', { name: /补充调查/ })
    fireEvent.click(button)
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    expect(button).toHaveClass('dn')
    expect(button).toHaveAttribute('data-holding', 'true')

    act(() => {
      vi.advanceTimersByTime(850)
    })
    fireEvent.pointerUp(button)
    expect(button).not.toHaveClass('dn')
    expect(button).toHaveAttribute('data-holding', 'false')
    expect(onHoldCancel).toHaveBeenCalledTimes(1)

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('指针按住满时长仅触发一次回调，松手后不重复触发', () => {
    const onConfirm = vi.fn()
    render(
      <V3Surface theme="dim">
        <V3HoldButton eyebrow="按住开始" label="开场布置" durationMs={900} onConfirm={onConfirm} />
      </V3Surface>,
    )

    const button = screen.getByRole('button', { name: /开场布置/ })
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(button).not.toHaveClass('dn')

    fireEvent.pointerUp(button)
    fireEvent.click(button)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('键盘空格与回车按住满时长触发一次，长按重复 keydown 不重置且提前松手取消', () => {
    const onConfirm = vi.fn()
    render(
      <V3Surface theme="dim">
        <V3HoldButton eyebrow="按住进入" label="终局挑战" durationMs={900} onConfirm={onConfirm} />
      </V3Surface>,
    )

    const button = screen.getByRole('button', { name: /终局挑战/ })
    button.focus()

    // 空格提前松手取消
    fireEvent.keyDown(button, { key: ' ' })
    expect(button).toHaveClass('dn')
    act(() => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.keyUp(button, { key: ' ' })
    expect(button).not.toHaveClass('dn')
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(onConfirm).not.toHaveBeenCalled()

    // 回车按住并伴随 repeat=true 事件，满时长只触发一次
    fireEvent.keyDown(button, { key: 'Enter', repeat: false })
    act(() => {
      vi.advanceTimersByTime(450)
    })
    fireEvent.keyDown(button, { key: 'Enter', repeat: true })
    act(() => {
      vi.advanceTimersByTime(450)
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(button, { key: 'Enter', repeat: true })
    fireEvent.keyUp(button, { key: 'Enter' })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('失焦或指针取消时中断按住并重置状态', () => {
    const onConfirm = vi.fn()
    render(
      <V3Surface theme="dim">
        <V3HoldButton label="重开" durationMs={900} onConfirm={onConfirm} />
      </V3Surface>,
    )

    const button = screen.getByRole('button', { name: '重开' })
    fireEvent.keyDown(button, { key: ' ' })
    expect(button).toHaveClass('dn')
    act(() => {
      vi.advanceTimersByTime(500)
    })
    fireEvent.blur(button)
    expect(button).not.toHaveClass('dn')
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('禁用态 .off 拦截指针和键盘触发', () => {
    const onConfirm = vi.fn()
    render(
      <V3Surface theme="dim">
        <V3HoldButton eyebrow="按住揭晓" label="六个人的答案" disabled onConfirm={onConfirm} />
      </V3Surface>,
    )

    const button = screen.getByRole('button', { name: /六个人的答案/ })
    expect(button).toHaveClass('off')
    expect(button).toBeDisabled()

    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    fireEvent.keyDown(button, { key: ' ' })
    fireEvent.keyDown(button, { key: 'Enter' })
    expect(button).not.toHaveClass('dn')

    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('开启减少动效时不播进度过渡动画，但仍保留按住时长门禁', () => {
    const onConfirm = vi.fn()
    render(
      <V3Surface theme="dim" reducedMotion>
        <V3HoldButton eyebrow="按住进入" label="故事复盘" durationMs={900} reducedMotion onConfirm={onConfirm} />
      </V3Surface>,
    )

    const button = screen.getByRole('button', { name: /故事复盘/ })
    expect(button).toHaveAttribute('data-reduced-motion', 'true')
    expect(button.style.getPropertyValue('--hold-ms')).toBe('0ms')

    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onConfirm).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(400)
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
