import { execFileSync } from 'node:child_process'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fitScreen, Hold } from './kit'
import { clauses, HostStage, speechLayout, type HostStageProps } from './HostStage'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })
const noop = () => {}

test('按住到时长才执行一次；提前松手、长按连发、停用都不执行', () => {
  const done = vi.fn()
  const { rerender } = render(<Hold hint="按住进入" label="补充调查" onDone={done} />)
  const button = screen.getByRole('button', { name: '按住进入补充调查' })
  fireEvent.pointerDown(button, { button: 0 })
  act(() => { vi.advanceTimersByTime(890) })
  fireEvent.pointerUp(button)
  act(() => { vi.advanceTimersByTime(2000) })
  expect(done).not.toHaveBeenCalled()
  fireEvent.keyDown(button, { key: ' ' })
  fireEvent.keyDown(button, { key: ' ', repeat: true })
  act(() => { vi.advanceTimersByTime(3000) })
  expect(done).toHaveBeenCalledTimes(1)
  fireEvent.keyUp(button, { key: ' ' })
  fireEvent.keyDown(button, { key: 'Enter' })
  rerender(<Hold hint="按住进入" label="补充调查" onDone={done} disabled />)
  act(() => { vi.advanceTimersByTime(3000) })
  expect(done).toHaveBeenCalledTimes(1)
})

test('样式和设计稿是同一份', () => {
  execFileSync(process.execPath, ['scripts/build-v3-css.mjs', '--check'])
})

test('窗口多大都按稿子的比例放，窄窗换排法', () => {
  expect(fitScreen(1600, 860)).toEqual({ narrow: false, zoom: 1 })
  expect(fitScreen(1920, 1032).zoom).toBeCloseTo(1.2)
  expect(fitScreen(1000, 820)).toEqual({ narrow: true, zoom: 1 })
  expect(fitScreen(500, 400).zoom).toBe(0.72)
})

test('话按逗号断行、不丢字，太长就换成长话排法', () => {
  const text = '第一轮搜证开始，每人三次行动点，'
  expect(clauses(text)).toEqual(['第一轮搜证开始，', '每人三次行动点，'])
  expect(clauses(text).join('')).toBe(text)
  expect(speechLayout([text, '抽到的线索必须公开。'])).toEqual({ long: false, size: 64 })
  expect(speechLayout(Array(7).fill(text)).long).toBe(true)
})

const props = (over: Partial<HostStageProps> = {}): HostStageProps => ({
  art: null, acts: [{ name: '下篇', phases: [{ name: '第一轮搜证', state: 'now' }] }], onTrack: noop, onWindow: noop,
  tools: { log: { on: false, onPress: noop }, tablets: { onPress: noop }, pause: { on: false, onPress: noop }, more: { on: false, onPress: noop } },
  speech: { sentences: ['开始。'], current: 0, reading: true }, groups: [], seats: [],
  voice: { playing: false, paused: false, speed: '1.0×', onSpeed: noop }, music: { on: false, onPress: noop },
  composer: { value: '', onChange: noop, onSubmit: noop, canSubmit: false }, model: { name: 'GPT 6.2 Sol', open: false, onPress: noop },
  mic: { on: false, onPress: noop }, menu: { open: false, onPress: noop }, next: null, ...over,
})

test('没有内容时不能发送；中文输入法选词的回车不发送；普通回车发送', () => {
  const onSubmit = vi.fn()
  const { rerender } = render(<HostStage {...props({ composer: { value: '', onChange: noop, onSubmit, canSubmit: false } })} />)
  const input = screen.getByRole('textbox', { name: '对主持人说' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
  rerender(<HostStage {...props({ composer: { value: '看门', onChange: noop, onSubmit, canSubmit: true } })} />)
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(onSubmit).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSubmit).toHaveBeenCalledTimes(1)
})

test('卡点没达标时写明原因，按住走强行推进而不是普通推进', () => {
  const onDone = vi.fn(), onForce = vi.fn()
  render(<HostStage {...props({ next: { label: '补充调查', onDone, blocked: { reason: '还有两组线索没人看过。', onForce } } })} />)
  expect(screen.getByText('还有两组线索没人看过。')).toBeTruthy()
  fireEvent.pointerDown(screen.getByRole('button', { name: /补充调查/ }), { button: 0 })
  act(() => { vi.advanceTimersByTime(1000) })
  expect(onForce).toHaveBeenCalledTimes(1)
  expect(onDone).not.toHaveBeenCalled()
})
