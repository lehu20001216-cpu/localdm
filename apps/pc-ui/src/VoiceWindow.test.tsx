import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VoiceWindow } from './VoiceWindow'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('VoiceWindow',()=>{
  it('renders native level and partial transcript and dispatches stop',()=>{
    const onToggle=vi.fn(),onCancel=vi.fn(),onStopReading=vi.fn()
    const props={listening:true,processing:false,speaking:false,text:'',level:0.42,onToggle,onCancel,onStopReading}
    const {rerender}=render(<VoiceWindow {...props}/>)
    expect(screen.getByText('正在聆听…')).toBeInTheDocument()
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow','42')
    rerender(<VoiceWindow {...props} text="测试语音"/>)
    expect(screen.getByText('测试语音')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'结束语音输入'}))
    expect(onToggle).toHaveBeenCalledOnce()
    rerender(<VoiceWindow {...props} listening={false} processing={true}/>)
    expect(screen.getByText('处理中')).toBeInTheDocument()
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow','0')
    fireEvent.click(screen.getByRole('button',{name:'更多语音操作'}))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'取消听写'}))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('re-opening listening resets timer to 0:00 immediately without flashing prior seconds',()=>{
    vi.useFakeTimers()
    const base={processing:false,speaking:false,text:'',level:0.5,onToggle:vi.fn(),onCancel:vi.fn(),onStopReading:vi.fn()}
    const {rerender}=render(<VoiceWindow {...base} listening={true}/>)
    act(()=>{vi.advanceTimersByTime(3200)})
    expect(screen.getByText('0:03')).toBeInTheDocument()

    rerender(<VoiceWindow {...base} listening={false}/>)
    rerender(<VoiceWindow {...base} listening={true}/>)
    expect(screen.getByText('0:00')).toBeInTheDocument()
    expect(screen.queryByText('0:03')).toBeNull()
  })

  it('menu supports outside click, Escape with focus return, and auto-closes when no actions remain',()=>{
    const base={listening:true,processing:false,speaking:false,text:'',level:0.3,onToggle:vi.fn(),onCancel:vi.fn(),onStopReading:vi.fn()}
    const {rerender}=render(<VoiceWindow {...base}/>)
    const trigger=screen.getByRole('button',{name:'更多语音操作'})

    // 点击外部关闭
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()

    // Esc 关闭并归还焦点
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(window,{key:'Escape'})
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // 语音结束无可用操作时自动收起
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    rerender(<VoiceWindow {...base} listening={false} processing={false} speaking={false}/>)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
