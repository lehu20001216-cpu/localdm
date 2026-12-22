import { execFileSync } from 'node:child_process'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fitScreen, Hold, Pop } from './kit'
import { ClockStart, clockText, Reading, type ClockProps } from './HostClock'
import { arrange, Boot, Library, type Book, type LibraryProps } from './Library'
import { LogPanel, MorePanel, PhaseIndex, type LogLine } from './HostPanels'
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
  expect(fitScreen(1600, 860)).toEqual({ narrow: false, zoom: 1, low: false })
  expect(fitScreen(1920, 1032).zoom).toBeCloseTo(1.2)
  expect(fitScreen(1000, 820)).toEqual({ narrow: true, zoom: 1, low: false })
  expect(fitScreen(500, 400).zoom).toBe(0.72)
  // 1280×720 放大到 200%
  expect(fitScreen(640, 360)).toEqual({ narrow: true, zoom: 0.72, low: true })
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

test('弹层：退出键和点外面关闭，点打开它的按钮不算；叠着时只关最上面；关掉还回焦点', () => {
  const low = vi.fn(), high = vi.fn()
  const view = (one: boolean, two: boolean) => <><button aria-expanded="true">开关</button><i data-testid="out" />
    {one && <Pop label="下层" onClose={low}><button>里面</button></Pop>}{two && <Pop modal label="上层" onClose={high}><button>甲</button><button>乙</button></Pop>}</>
  const { rerender } = render(view(false, false))
  const trigger = screen.getByText('开关')
  trigger.focus()
  rerender(view(true, false))
  expect(document.activeElement).toBe(screen.getByRole('dialog', { name: '下层' }))
  fireEvent.pointerDown(trigger)
  fireEvent.pointerDown(screen.getByText('里面'))
  expect(low).not.toHaveBeenCalled()
  rerender(view(true, true))
  screen.getByText('乙').focus()
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  expect(document.activeElement).toBe(screen.getByText('甲'))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(high).toHaveBeenCalledTimes(1)
  expect(low).not.toHaveBeenCalled()
  rerender(view(true, false))
  fireEvent.pointerDown(screen.getByTestId('out'))
  expect(low).toHaveBeenCalledTimes(1)
  rerender(view(false, false))
  expect(document.activeElement).toBe(trigger)
})

test('全部环节：点了只看说明，按住才走；去不了的环节没有按钮', () => {
  const go = vi.fn()
  render(<PhaseIndex onClose={noop} acts={[{ name: '下篇', phases: [
    { id: '1', name: '第一轮搜证', state: 'now', note: '现在就在这一环' }, { id: '2', name: '补充调查', state: 'next', note: '接着走', go: { hint: '按住进入', onDone: go } },
    { id: '3', name: '指认', state: 'next', note: '中间还隔着 1 环' }] }]} />)
  fireEvent.click(screen.getByRole('button', { name: '指认' }))
  expect(screen.getByRole('status').textContent).toContain('中间还隔着 1 环')
  expect(screen.queryByRole('button', { name: /按住/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '补充调查' }))
  expect(go).not.toHaveBeenCalled()
  fireEvent.pointerDown(screen.getByRole('button', { name: '按住进入补充调查' }), { button: 0 })
  act(() => { vi.advanceTimersByTime(1000) })
  expect(go).toHaveBeenCalledTimes(1)
})

test('计时：自己填只收 1 到 120；谁读完、没翻、离线都写出来', () => {
  const onStart = vi.fn()
  const clock: ClockProps = { state: 'idle', seconds: 0, presets: [5], onStart }
  const { rerender } = render(<ClockStart clock={clock} />)
  const own = screen.getByRole('textbox')
  for (const bad of ['0', '121', '几']) { fireEvent.change(own, { target: { value: bad } }); fireEvent.submit(own) }
  expect(onStart).not.toHaveBeenCalled()
  fireEvent.change(own, { target: { value: '25' } })
  fireEvent.submit(own)
  expect(onStart).toHaveBeenLastCalledWith(25)
  expect([clockText(1420), clockText(59.2), clockText(-3), clockText(6600)]).toEqual(['23:40', '1:00', '0:00', '110:00'])
  const who = { face: null, total: 40 }
  rerender(<Reading title="读" clock={{ ...clock, state: 'running', seconds: 60 }} readers={[
    { ...who, id: 'a', name: '甲', page: 10, done: false }, { ...who, id: 'b', name: '乙', page: 40, done: true },
    { ...who, id: 'c', name: '丙', page: null, done: false }, { ...who, id: 'd', name: '丁', page: 3, done: false, offline: true }]} />)
  expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual(['甲，10 页', '乙，读完了', '丙，还没翻', '丁，离线'])
})

test('本局记录：搜索和只看一个人能叠着用，没找到写明', () => {
  const lines: LogLine[] = [{ id: '1', who: '主持人', kind: 'host', text: '请看 ABC 卡' }, { id: '2', who: '甲', kind: 'player', text: '我看过 abc' }, { id: '3', who: '系统', kind: 'event', text: '已发放：一组' }]
  render(<LogPanel lines={lines} faces={{}} onClose={noop} />)
  expect(screen.queryByRole('button', { name: '导出记录' })).toBeNull()
  expect(screen.queryByRole('button', { name: '只看系统' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '只看甲' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ABC' } })
  const log = screen.getByRole('log')
  expect(log.querySelectorAll('.line')).toHaveLength(1)
  expect(log.querySelector('mark')?.textContent).toBe('abc')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '没有的' } })
  expect(log.textContent).toContain('没有找到')
})

test('带本的人看的几项平时不在页面上，按住才打开', () => {
  const onOpen = vi.fn()
  render(<MorePanel items={[]} toggles={[]} onClose={noop} secret={{ open: false, onOpen, onLock: noop, items: [{ id: 'a', icon: 'guide', label: '主持指引', onPress: noop }] }} />)
  expect(screen.queryByText('主持指引')).toBeNull()
  const hold = screen.getByRole('button', { name: '按住打开' })
  fireEvent.click(hold)
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.pointerDown(hold, { button: 0 })
  act(() => { vi.advanceTimersByTime(1000) })
  expect(onOpen).toHaveBeenCalledTimes(1)
})

const SHELF: Book[] = [
  { id: 'a', title: '甲', players: 6, cover: null }, { id: 'b', title: '乙', players: 5, cover: null },
  { id: 'c', title: '丙', players: 6, cover: null }, { id: 'd', title: '丁', players: 4, cover: null, missing: '还差停读页' },
]
function Shelf(p: Partial<LibraryProps>) {
  const [picked, setPicked] = useState('a')
  return <Library tone="lit" top={{ onPage: noop, onTablets: noop, onLight: noop, onWindow: noop }} books={SHELF} picked={picked} onPick={setPicked}
    people={6} onPeople={noop} actions={[]} all={{ open: false, onToggle: noop }} onImport={noop} {...p} />
}
const chosen = () => screen.getByRole('option', { selected: true }).getAttribute('aria-label')

test('选中的书排第一，人数对的在前；向右一直按能翻到每一本', () => {
  expect(arrange(SHELF, 'c', 6).order.map(book => book.id)).toEqual(['c', 'a', 'b', 'd'])
  expect(arrange(SHELF, 'd', 6)).toMatchObject({ order: [{ id: 'd' }, { id: 'a' }, { id: 'c' }, { id: 'b' }], fits: 2 })
  const open = vi.fn()
  render(<Shelf onOpen={open} />)
  // 还没点过任何东西，左右键也管用
  fireEvent.keyDown(document.body, { key: 'ArrowRight' })
  expect(chosen()?.[0]).toBe('丙')
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowLeft' })
  const seen = Array.from({ length: 4 }, () => { fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowRight' }); return chosen()?.[0] })
  expect(seen).toEqual(['丙', '乙', '丁', '甲'])
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowLeft' })
  expect(chosen()).toBe('丁，4 人，还差停读页')
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' })
  expect(open).toHaveBeenCalledWith('d')
})

test('上次的人数已经没有对应的本时，跟着选中的书走', () => {
  render(<Shelf books={[SHELF[1]]} />)
  expect(screen.getByRole('button', { name: '5 个人', pressed: true })).toBeTruthy()
  expect(screen.queryByText('这本要 5 个人')).toBeNull()
})

test('全部剧本：搜得到、只看能开局的、选了就收起', () => {
  const onPick = vi.fn(), onToggle = vi.fn()
  render(<Shelf all={{ open: true, onToggle }} onPick={onPick} />)
  fireEvent.click(screen.getByText('能开局的'))
  expect(screen.queryByText('丁')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox', { name: '找剧本' }), { target: { value: ' 丙' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: /丙/ }))
  expect(onPick).toHaveBeenCalledWith('c')
  expect(onToggle).toHaveBeenCalledWith(false)
})

test('空书架：接不住拖放时不写拖进来', () => {
  render(<Shelf books={[]} />)
  expect(screen.getByText(/^选整个剧本文件夹就行/)).toBeTruthy()
})

test('打不开：复制成功才改字', async () => {
  const onCopy = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined)
  render(<Boot error={{ title: '主持服务没起来', text: '端口被占', onCopy }} />)
  await act(async () => { fireEvent.click(screen.getByText('复制错误信息')) })
  expect(screen.queryByText('复制好了')).toBeNull()
  await act(async () => { fireEvent.click(screen.getByText('复制错误信息')) })
  expect(screen.getByText('复制好了')).toBeTruthy()
})
