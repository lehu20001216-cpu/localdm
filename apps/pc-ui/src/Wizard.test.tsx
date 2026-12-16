import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Wizard } from './Wizard'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
})

function renderWizard(onFinish = vi.fn()) {
  render(<Wizard onCancel={vi.fn()} onFinish={onFinish} theme="dark" onThemeChange={vi.fn()} />)
  return onFinish
}

function advance(milliseconds: number) {
  act(() => { vi.advanceTimersByTime(milliseconds) })
}

function chooseFolder() {
  fireEvent.click(screen.getByRole('button', { name: /拖入剧本文件夹/ }))
  advance(1800)
}

function enterScene3() {
  chooseFolder()
  fireEvent.click(screen.getByRole('button', { name: '下一步 · 分清材料' }))
  fireEvent.click(screen.getByRole('button', { name: /未命名 07\.pdf 分类/ }))
  fireEvent.click(screen.getByRole('menuitem', { name: '线索卡' }))
  fireEvent.click(screen.getByRole('button', { name: '下一步 · 提取文本' }))
}

function enterScene5() {
  enterScene3()
  fireEvent.click(screen.getByRole('button', { name: '下一步 · 完成导入' }))
  fireEvent.click(screen.getByRole('button', { name: '下一步 · 分配领取者' }))
}

describe('PC 导入向导 p2', () => {
  it('扫描样例文件夹后逐条显示材料并解锁下一步', () => {
    vi.useFakeTimers()
    renderWizard()

    const next = screen.getByRole('button', { name: '下一步 · 分清材料' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    chooseFolder()

    expect(screen.getByText('已扫描 4 组材料')).toBeTruthy()
    expect(screen.getAllByTestId('import-file-row')).toHaveLength(4)
    expect(next.disabled).toBe(false)
  })

  it('归类未命名材料后同步线索组页数并允许继续', () => {
    vi.useFakeTimers()
    renderWizard()
    chooseFolder()
    fireEvent.click(screen.getByRole('button', { name: '下一步 · 分清材料' }))

    fireEvent.click(screen.getByRole('button', { name: /未命名 07\.pdf 分类/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: '线索卡' }))

    expect(screen.getByTestId('summary-clue').textContent).toContain('2组 · 20 页')
    expect(screen.getByTestId('summary-unclassified').textContent).toContain('0组 · 0 页')
    expect((screen.getByRole('button', { name: '下一步 · 提取文本' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('拖动第四环节到第三位时同步时间线顺序', () => {
    vi.useFakeTimers()
    renderWizard()
    enterScene3()

    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: () => '4' }
    const fourth = screen.getByTestId('phase-card-4')
    const third = screen.getByTestId('phase-card-3')
    fireEvent.dragStart(fourth, { dataTransfer })
    fireEvent.dragOver(third, { dataTransfer })
    fireEvent.drop(third, { dataTransfer })

    expect(screen.getAllByTestId('phase-title').map(node => node.textContent)).toEqual([
      '阅读剧本', '开场陈述', '第一轮搜证', '集中讨论', '投票揭秘',
    ])
    expect(screen.getAllByTestId('timeline-title').map(node => node.textContent)).toEqual([
      '阅读剧本', '开场陈述', '第一轮搜证', '集中讨论', '投票揭秘',
    ])
  })

  it('调整行数和镜像开关后更新裁切预览', () => {
    vi.useFakeTimers()
    renderWizard()
    enterScene5()
    fireEvent.click(screen.getByRole('button', { name: '上一步' }))

    fireEvent.click(screen.getByRole('button', { name: '增加行数' }))
    expect(screen.getByTestId('row-count').textContent).toBe('3')
    expect(screen.getByTestId('card-total').textContent).toBe('6')
    fireEvent.click(screen.getByRole('button', { name: '左右镜像' }))
    expect(screen.getByRole('button', { name: '左右镜像' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('card-side').textContent).toContain('背面卡背')
  })

  it('手动分配两张卡后解锁完成并浮出书架', () => {
    vi.useFakeTimers()
    const onFinish = renderWizard()
    enterScene5()

    fireEvent.click(screen.getByRole('button', { name: /线索 01/ }))
    fireEvent.click(screen.getByRole('button', { name: /一号位.*分配到此座位/ }))
    advance(700)
    expect(screen.getByTestId('remaining-cards').textContent).toBe('待分配 1 张')
    expect(screen.getByTestId('seat-count-0').textContent).toBe('1')

    fireEvent.click(screen.getByRole('button', { name: /线索 02/ }))
    fireEvent.click(screen.getByRole('button', { name: /二号位.*分配到此座位/ }))
    advance(700)
    const done = screen.getByRole('button', { name: '完成导入' }) as HTMLButtonElement
    expect(done.disabled).toBe(false)
    fireEvent.click(done)

    expect(screen.getByTestId('p2-stage').classList.contains('done')).toBe(true)
    expect(within(screen.getByTestId('shelf-dock')).getByText('示例剧目一')).toBeTruthy()
    expect(onFinish).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '已收入剧本架' }))
    expect(onFinish).toHaveBeenCalledTimes(1)
  })
})
