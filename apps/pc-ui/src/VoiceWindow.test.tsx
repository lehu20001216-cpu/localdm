import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { VoiceWindow } from './VoiceWindow'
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
    fireEvent.click(screen.getByRole('button',{name:'取消听写'}))
    expect(onCancel).toHaveBeenCalledOnce()
  })
})
