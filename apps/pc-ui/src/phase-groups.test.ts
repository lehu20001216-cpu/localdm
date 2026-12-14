import { describe, expect, it } from 'vitest'
import { groupPhases } from './phase-groups'

const groupTitles = (...titles: string[]) => groupPhases(titles.map(title => ({ title })))

describe('流程分幕', () => {
  it('空流程不分段，八环以内合为一段', () => {
    expect(groupTitles()).toEqual([])
    expect(groupTitles('开场', '上篇', '终章', '尾声')).toEqual([{ label: '流程', start: 0, end: 4 }])
    expect(groupTitles(...Array<string>(8).fill('环节'))).toHaveLength(1)
  })

  it('长流程按通用幕次归组，保留幕间无前缀的环节', () => {
    expect(groupTitles(
      '开场说明', '开场布置', '准备', '第一幕阅读', '讨论', '上篇小结',
      '第二幕阅读', '记录', '终幕阅读', '结局', '完整流程复盘', '尾声'
    )).toEqual([
      { label: '序章', start: 0, end: 3 },
      { label: '上篇', start: 3, end: 6 },
      { label: '下篇', start: 6, end: 8 },
      { label: '终章', start: 8, end: 10 },
      { label: '复盘', start: 10, end: 12 },
    ])
  })

  it('按终局和终章语义分段，不把段内的复盘拆为另一个章节', () => {
    const titles = Array<string>(28).fill('讨论')
    titles[0] = '开场'
    titles[8] = '上篇 · 阅读'
    titles[12] = '下篇 · 阅读'
    titles[16] = '终局挑战'
    titles[18] = '阶段复盘'
    titles[23] = '终章'
    titles[27] = '全局复盘'
    expect(groupTitles(...titles)).toEqual([
      { label: '序章', start: 0, end: 8 },
      { label: '上篇', start: 8, end: 12 },
      { label: '下篇', start: 12, end: 16 },
      { label: '终局', start: 16, end: 23 },
      { label: '终章', start: 23, end: 28 },
    ])
    expect(groupTitles('开场', '上篇', '讨论', '下篇', '讨论', '终局', '讨论', '本轮复盘', '终幕'))
      .toContainEqual({ label: '终局', start: 5, end: 8 })
  })

  it('无明确幕次时均匀切成四到五段', () => {
    expect(groupTitles(...Array<string>(9).fill('环节')).map(({ start, end }) => end - start)).toEqual([2, 3, 2, 2])
    expect(groupTitles(...Array<string>(28).fill('环节')).map(({ start, end }) => end - start)).toEqual([6, 5, 6, 5, 6])
  })
})
