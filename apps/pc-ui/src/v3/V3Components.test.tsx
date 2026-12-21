import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  V3Button,
  V3Dialog,
  V3IconButton,
  V3InputCapsule,
  V3ModelBadge,
  V3PhaseTrack,
  V3Popover,
  V3SegmentedControl,
  V3Surface,
  V3Switch,
  V3TextButton,
  V3TopBar,
} from './index'

afterEach(cleanup)

describe('V3TopBar 与 V3PhaseTrack', () => {
  it('支持亮灯主导航、熄灯环节线与窗口控制槽位', () => {
    const onSelectSettings = vi.fn()
    const onOpenDirectory = vi.fn()
    const onCloseWindow = vi.fn()

    const { rerender } = render(
      <V3Surface theme="lit">
        <V3TopBar
          logo={<span className="logo" />}
          navItems={[
            { id: 'library', label: '剧本', active: true },
            { id: 'settings', label: '设置', active: false, onSelect: onSelectSettings },
          ]}
          onClose={onCloseWindow}
        />
      </V3Surface>,
    )

    const libraryTab = screen.getByRole('button', { name: '剧本' })
    expect(libraryTab).toHaveClass('nv', 'on')
    expect(libraryTab).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(onSelectSettings).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '关闭窗口' }))
    expect(onCloseWindow).toHaveBeenCalledTimes(1)

    rerender(
      <V3Surface theme="dim">
        <V3TopBar
          center={(
            <V3PhaseTrack
              acts={[
                { name: '序章', start: 0, end: 2 },
                { name: '下篇', start: 2, end: 5 },
              ]}
              currentIndex={3}
              currentTitle="第一轮搜证"
              onClick={onOpenDirectory}
            />
          )}
        />
      </V3Surface>,
    )

    const track = screen.getByRole('button', { name: '全部环节目录' })
    expect(track).toHaveClass('trk')
    expect(track.querySelector('.past')).toHaveTextContent('序章')
    expect(track.querySelector('.cur .mk')).toHaveTextContent('第一轮搜证')
    expect(track.querySelectorAll('i.d')).toHaveLength(1)
    fireEvent.click(track)
    expect(onOpenDirectory).toHaveBeenCalledTimes(1)
  })
})

describe('V3ModelBadge（底线 T5）', () => {
  it('规整 Claude 与 GPT 模型名并渲染对应品牌 SVG 图标，屏蔽敏感路径与凭据', () => {
    const { container, rerender } = render(
      <V3Surface theme="dim">
        <V3ModelBadge label="anthropic/claude-opus-5-5" />
      </V3Surface>,
    )
    expect(screen.getByRole('img', { name: '模型图标' })).toHaveAttribute('data-model-brand', 'claude')
    expect(container.querySelector('.mdl')).toHaveTextContent('Claude Opus 5.5')

    rerender(
      <V3Surface theme="dim">
        <V3ModelBadge label="codex/gpt-6.2-sol" />
      </V3Surface>,
    )
    expect(screen.getByRole('img', { name: '模型图标' })).toHaveAttribute('data-model-brand', 'gpt')
    expect(container.querySelector('.mdl')).toHaveTextContent('GPT 6.2 Sol')

    rerender(
      <V3Surface theme="dim">
        <V3ModelBadge label="openai/sk-secret-key" interactive={false} />
      </V3Surface>,
    )
    expect(container.querySelector('.mdl')).toHaveTextContent('当前模型')

    rerender(
      <V3Surface theme="dim">
        <V3ModelBadge label="none" interactive={false} />
      </V3Surface>,
    )
    expect(container.querySelector('.mdl')).toHaveTextContent('未选模型')
  })
})

describe('V3InputCapsule 磨砂输入胶囊', () => {
  it('空内容禁用发送，输入后支持点击发送与回车发送，IME 组字回车不误发', () => {
    const onSend = vi.fn()
    const onModelClick = vi.fn()

    function Harness() {
      const [text, setText] = useState('')
      return (
        <V3Surface theme="dim">
          <V3InputCapsule
            value={text}
            onValueChange={setText}
            onSend={onSend}
            modelLabel="claude/opus-5.5"
            onModelClick={onModelClick}
          />
        </V3Surface>
      )
    }

    render(<Harness />)
    const input = screen.getByRole('textbox', { name: '对主持人说话' })
    const sendBtn = screen.getByRole('button', { name: '发送' })

    expect(sendBtn).toBeDisabled()
    expect(sendBtn).toHaveAttribute('data-ready', 'false')

    fireEvent.click(screen.getByRole('button', { name: /Claude Opus 5.5/ }))
    expect(onModelClick).toHaveBeenCalledTimes(1)

    fireEvent.change(input, { target: { value: '我想查办公室大门' } })
    expect(sendBtn).toBeEnabled()
    expect(sendBtn).toHaveAttribute('data-ready', 'true')

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(onSend).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)

    fireEvent.click(sendBtn)
    expect(onSend).toHaveBeenCalledTimes(2)
  })
})

describe('V3Switch、V3SegmentedControl 与按钮原语', () => {
  it('开关支持切换与禁用拦截', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <V3Surface theme="lit">
        <V3Switch checked={false} onCheckedChange={onChange} ariaLabel="按键声" />
      </V3Surface>,
    )

    const sw = screen.getByRole('switch', { name: '按键声' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(sw).not.toHaveClass('on')

    fireEvent.click(sw)
    expect(onChange).toHaveBeenCalledWith(true)

    rerender(
      <V3Surface theme="lit">
        <V3Switch checked disabled onCheckedChange={onChange} ariaLabel="按键声" />
      </V3Surface>,
    )
    expect(sw).toHaveClass('on', 'off')
    fireEvent.click(sw)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('分段选择支持键盘左右键、Home、End 切换并跳过禁用项', () => {
    function Harness() {
      const [val, setVal] = useState('fast')
      return (
        <V3Surface theme="dim">
          <V3SegmentedControl
            ariaLabel="思考速度"
            value={val}
            onValueChange={setVal}
            options={[
              { value: 'fast', label: '快' },
              { value: 'mid', label: '适中', disabled: true },
              { value: 'slow', label: '慢想' },
            ]}
          />
        </V3Surface>
      )
    }

    render(<Harness />)
    const fast = screen.getByRole('radio', { name: '快' })
    const slow = screen.getByRole('radio', { name: '慢想' })
    expect(fast).toHaveAttribute('aria-checked', 'true')
    expect(fast).toHaveClass('on')

    fast.focus()
    fireEvent.keyDown(fast, { key: 'ArrowRight' })
    expect(slow).toHaveAttribute('aria-checked', 'true')
    expect(slow).toHaveFocus()

    fireEvent.keyDown(slow, { key: 'Home' })
    expect(fast).toHaveAttribute('aria-checked', 'true')
    expect(fast).toHaveFocus()

    fireEvent.keyDown(fast, { key: 'End' })
    expect(slow).toHaveAttribute('aria-checked', 'true')
  })

  it('按钮原语保留设计稿类名 .bt / .bt.q / .tx / .ib', () => {
    render(
      <V3Surface theme="lit">
        <V3Button>开局</V3Button>
        <V3Button variant="quiet" disabled>补上</V3Button>
        <V3TextButton>看原件</V3TextButton>
        <V3IconButton ariaLabel="本局记录" active>
          <span />
        </V3IconButton>
      </V3Surface>,
    )

    expect(screen.getByRole('button', { name: '开局' })).toHaveClass('bt')
    expect(screen.getByRole('button', { name: '补上' })).toHaveClass('bt', 'q', 'off')
    expect(screen.getByRole('button', { name: '看原件' })).toHaveClass('tx')
    expect(screen.getByRole('button', { name: '本局记录' })).toHaveClass('ib', 'on')
  })
})

describe('V3Popover 与 V3Dialog 键盘与焦点管理', () => {
  it('V3Popover 打开时移入焦点，按 Escape 关闭并还原焦点', () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <V3Surface theme="dim">
          <button type="button" onClick={() => setOpen(true)}>更多主持操作</button>
          <V3Popover open={open} onClose={() => setOpen(false)} ariaLabel="更多主持操作菜单" role="menu">
            <button type="button">要一条提示</button>
            <button type="button">跳过朗读</button>
          </V3Popover>
        </V3Surface>
      )
    }

    render(<Harness />)
    const trigger = screen.getByRole('button', { name: '更多主持操作' })
    trigger.focus()
    fireEvent.click(trigger)

    const firstItem = screen.getByRole('button', { name: '要一条提示' })
    expect(firstItem).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('V3Dialog 支持焦点循环、Escape 关闭并还原焦点', () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <V3Surface theme="dim">
          <button type="button" onClick={() => setOpen(true)}>打开这一局</button>
          <V3Dialog open={open} onClose={() => setOpen(false)} ariaLabel="这一局">
            <button type="button">操作一</button>
            <button type="button">操作二</button>
          </V3Dialog>
        </V3Surface>
      )
    }

    render(<Harness />)
    const trigger = screen.getByRole('button', { name: '打开这一局' })
    trigger.focus()
    fireEvent.click(trigger)

    const dialog = screen.getByRole('dialog', { name: '这一局' })
    const closeBtn = screen.getByRole('button', { name: '关闭' })
    const lastBtn = screen.getByRole('button', { name: '操作二' })
    expect(closeBtn).toHaveFocus()

    // Shift+Tab 从首个焦点绕回最后一个
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(lastBtn).toHaveFocus()

    // Tab 从最后一个焦点绕回首个
    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(closeBtn).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})
