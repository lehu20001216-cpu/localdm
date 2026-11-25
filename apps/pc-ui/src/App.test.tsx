import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App } from './App'
afterEach(cleanup)
describe('原型组件行为', () => {
  it('I10_PreGameStageShowsAuthoritativeReadinessAndOneValidStartAction', () => {
    render(<App />)
    expect(screen.getAllByRole('button', { name: '开始这一局', exact: true })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '开始这一局', exact: true }))
    expect(screen.getByRole('textbox', { name: '主持输入' })).toBeTruthy()
  })
  it('I03_ThemeAndNavigationAreInteractive', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '切换主题' }))
    expect(screen.getByTestId('app').getAttribute('data-theme')).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: '设置', exact: true }))
    expect(screen.getByRole('heading', { name: '模型与 CLI' })).toBeTruthy()
  })
  it('I14_CompositionEnterDoesNotSubmitAndDraftSurvivesNavigation', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '开始这一局', exact: true }))
    const input = screen.getByRole('textbox', {name:'主持输入'})
    fireEvent.change(input,{target:{value:'合成输入'}})
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input,{key:'Enter',code:'Enter',isComposing:true})
    fireEvent.compositionEnd(input)
    expect((input as HTMLTextAreaElement).value).toBe('合成输入')
    fireEvent.click(screen.getByRole('button',{name:'设置',exact:true}))
    fireEvent.click(screen.getByRole('button',{name:'主持台',exact:true}))
    expect((screen.getByRole('textbox',{name:'主持输入'}) as HTMLTextAreaElement).value).toBe('合成输入')
  })
})
