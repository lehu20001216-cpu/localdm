import { execFileSync } from 'node:child_process'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fitScreen, Hold, Pop } from './kit'
import { ClockStart, clockText, Reading, type ClockProps } from './HostClock'
import { CoverPage, FilesTab, Originals, OverviewTab, PagesTab, PageViewer, RoleSheet, type Page } from './Originals'
import { FlowStep, FolderStep, GiveStep, ReadStep, SortStep, type Phase, type SortGroup } from './Import'
import { arrange, Boot, Library, type Book, type LibraryProps } from './Library'
import { AnswersScene, GuidePanel, ProgressPanel, Proposal, SendCluePanel, TruthScene, WhisperScene, type Answers, type Whisper } from './HostScenes'
import { Listening, PointScene } from './HostMoments'
import { LogPanel, MorePanel, PhaseIndex, type LogLine } from './HostPanels'
import { clauses, HostStage, speechLayout, spokenScale, type HostStageProps } from './HostStage'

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
  expect(spokenScale(text)).toBe(1)
  expect(spokenScale('等所有人都完成听音和复述，就请管理员某某某某按住进入下一环节，搜证发卡。', 1.3)).toBeCloseTo(.975)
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

const holdOn = (button: HTMLElement) => { fireEvent.pointerDown(button, { button: 0 }); act(() => { vi.advanceTimersByTime(3000) }); fireEvent.pointerUp(button) }

test('改流程提议换掉正在说的话，输入条还在；跳过必过的要按住', () => {
  const yes = vi.fn()
  render(<HostStage {...props({ proposal: <Proposal text="先「退回阅本」？" yes={{ label: '跳过去', onDone: yes, hold: true }} no={{ label: '不用', onPress: noop }} /> })} />)
  expect(screen.queryByText('开始。')).toBeNull()
  expect(screen.getByRole('textbox')).toBeTruthy()
  const button = screen.getByRole('button', { name: /跳过去/ })
  fireEvent.click(button)
  expect(yes).not.toHaveBeenCalled()
  holdOn(button)
  expect(yes).toHaveBeenCalledTimes(1)
})

test('指引只在按住时才在页面上，松手和切走都收起', () => {
  render(<GuidePanel lines={[{ text: '先发人物线索' }]} onClose={noop} />)
  const button = screen.getByRole('button', { name: /按住才显示/ })
  for (const leave of [fireEvent.pointerUp, fireEvent.pointerCancel, fireEvent.blur]) {
    expect(screen.queryByText('先发人物线索')).toBeNull()
    fireEvent.pointerDown(button, { button: 0 })
    expect(screen.getByText('先发人物线索')).toBeTruthy()
    leave(button)
  }
  expect(screen.queryByText('先发人物线索')).toBeNull()
})

test('还没推到的不写名字，点了才看；提示给完就没有按钮', () => {
  const ask = vi.fn()
  const goal = (id: string, solved: boolean, given: number) => ({ id, name: id, solved, hint: { given, max: 3, onAsk: ask } })
  render(<ProgressPanel goals={[goal('甲', true, 0), goal('乙', false, 3), goal('丙', false, 0)]} onClose={noop} />)
  expect(screen.getByText('提示给完了')).toBeTruthy()
  expect(screen.queryByText('丙')).toBeNull()
  fireEvent.click(screen.getByText('还没推到'))
  expect(screen.getByText('丙')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '给点提示' }))
  expect(ask).toHaveBeenCalledTimes(1)
})

test('答案没交齐只能先揭交了的；揭晓前页面上没有结果', () => {
  const all = vi.fn(), some = vi.fn()
  const sheet: Answers = { id: 'a', title: '谁在说谎', people: [{ id: 'x', name: '甲', face: null, done: true }, { id: 'y', name: '乙', face: null, done: false }], got: 1, need: 2, revealed: false, results: { texts: [{ who: '甲', text: '是乙' }] }, onReveal: all, onRevealSome: some }
  const { rerender } = render(<AnswersScene sheets={[sheet]} onClose={noop} />)
  expect(screen.queryByText('是乙')).toBeNull()
  holdOn(screen.getByRole('button', { name: /两个人的答案/ }))
  expect(all).not.toHaveBeenCalled()
  holdOn(screen.getByRole('button', { name: /先揭一位的/ }))
  expect(some).toHaveBeenCalledTimes(1)
  rerender(<AnswersScene sheets={[{ ...sheet, got: 2 }]} onClose={noop} />)
  expect(screen.queryByRole('button', { name: /先揭/ })).toBeNull()
  holdOn(screen.getByRole('button', { name: /两个人的答案/ }))
  expect(all).toHaveBeenCalledTimes(1)
  rerender(<AnswersScene sheets={[{ ...sheet, revealed: true }]} onClose={noop} />)
  expect(screen.getByText('是乙')).toBeTruthy()
})

test('专属音频：发过的不再算进去，都到了就没有发送', () => {
  const row = (id: string, state: Whisper['state']): Whisper => ({ id, name: id, face: null, seconds: 119.7, state })
  const { rerender } = render(<WhisperScene rows={[row('甲', 'sent'), row('乙', 'wait')]} onSendAll={noop} onClose={noop} />)
  expect(screen.getByRole('button', { name: '按住发给一个人' })).toBeTruthy()
  expect(screen.getAllByText('2:00')).toHaveLength(2)
  rerender(<WhisperScene rows={[row('甲', 'sent'), row('乙', 'heard')]} onSendAll={noop} onClose={noop} />)
  expect(screen.queryByRole('button', { name: /按住发给/ })).toBeNull()
  expect(screen.getByText('1 / 2 听过了')).toBeTruthy()
})

test('真相只写已经亮出来的；右键下一段，在输入框里按不算', () => {
  const next = vi.fn()
  render(<><input aria-label="别处" /><TruthScene lines={['一', '二', '三']} shown={2} voice={props().voice} onNext={next} /></>)
  expect(screen.getByText('二')).toBeTruthy()
  expect(screen.queryByText('三')).toBeNull()
  fireEvent.keyDown(screen.getByLabelText('别处'), { key: 'ArrowRight' })
  expect(next).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'ArrowRight' })
  expect(next).toHaveBeenCalledTimes(1)
})

test('私发线索：专属卡只给主人，别的卡先点人', () => {
  const send = vi.fn()
  const people = ['甲', '乙'].map(name => ({ id: name, name, face: null }))
  render(<SendCluePanel people={people} sent={[]} onSend={send} onClose={noop} cards={[{ id: '1', group: '', name: '信', image: null, owner: '乙' }, { id: '2', group: '', name: '钥匙', image: null }]} />)
  fireEvent.click(screen.getByRole('button', { name: /信/ }))
  expect((screen.getByRole('button', { name: '甲' }) as HTMLButtonElement).disabled).toBe(true)
  holdOn(screen.getByRole('button', { name: '这张只能给乙' }))
  expect(send).toHaveBeenLastCalledWith('1', '乙')
  fireEvent.click(screen.getByRole('button', { name: /钥匙/ }))
  expect((screen.getByRole('button', { name: /先点一个人/ }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  holdOn(screen.getByRole('button', { name: '按住给甲' }))
  expect(send).toHaveBeenLastCalledWith('2', '甲')
  expect(send).toHaveBeenCalledTimes(2)
})

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

test('改简介：没存上留着草稿和原因，存上才收起', async () => {
  const onSave = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined)
  render(<OverviewTab blockers={[]} kinds={[]} intro={{ text: '旧的', status: 'open', onSave }} />)
  fireEvent.click(screen.getByText('改写'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  ' } })
  fireEvent.click(screen.getByText('存好并公开'))
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '新的 ' } })
  fireEvent.click(screen.getByText('存好并公开'))
  await flush()
  expect(onSave).toHaveBeenLastCalledWith('新的')
  expect(screen.getByRole('alert').textContent).toMatch(/没存上/)
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('新的 ')
  fireEvent.click(screen.getByText('存好并公开'))
  await flush()
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('停读页码要一段比一段大，不超过总页数', async () => {
  const onSave = vi.fn()
  render(<RoleSheet role={{ id: 'a', name: '甲', image: null, intro: { text: '', status: 'none' } }} onClose={noop} stops={{ total: 20, list: [{ label: '上篇', page: 8 }, { label: '下篇', page: 15 }], onSave }} />)
  const last = screen.getByRole('textbox', { name: '下篇停在第几页' })
  for (const bad of ['8', '21', '']) {
    fireEvent.change(last, { target: { value: bad } })
    fireEvent.click(screen.getByText('存页码'))
    expect(screen.getByRole('alert')).toBeTruthy()
  }
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.change(last, { target: { value: '20页' } })
  fireEvent.click(screen.getByText('存页码'))
  await flush()
  expect(onSave).toHaveBeenCalledWith([8, 20])
})

const PAGES: Page[] = ['a', 'b', 'c'].map((id, k) => ({ id, name: `第${k + 1}张`, image: k === 2 ? undefined : `${id}.webp`, twoSided: k === 0 }))
function View({ pair, onNeed = noop, onClose = noop }: { pair?: boolean; onNeed?: (id: string, back?: boolean) => void; onClose?: () => void }) {
  const [at, setAt] = useState(0)
  return <PageViewer title="手册" pages={PAGES} at={at} onAt={setAt} pair={pair} onNeed={onNeed} onClose={onClose} />
}
test('大图：书页一次翻两页，到头翻不动；没取过的才去取；退出键关掉', () => {
  const need = vi.fn(), close = vi.fn()
  render(<View pair onNeed={need} onClose={close} />)
  expect(screen.getByText(/1、2 \/ 3/)).toBeTruthy()
  expect(need).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(screen.getByText(/^3 \/ 3/)).toBeTruthy()
  expect(need).toHaveBeenCalledWith('c', false)
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(screen.getByText(/^3 \/ 3/)).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(1)
})
test('大图：双面的卡翻到背面才去取背面，换一张回到正面', () => {
  const need = vi.fn()
  render(<View onNeed={need} />)
  fireEvent.click(screen.getByText('看背面'))
  expect(need).toHaveBeenLastCalledWith('a', true)
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(screen.queryByText(/看正面|看背面/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '上一页' }))
  expect(screen.getByText('看背面')).toBeTruthy()
})

test('原件只列有东西的组；清单点开能看到每个文件', () => {
  const open = vi.fn()
  render(<PagesTab kinds={[{ id: 'k', label: '线索卡', shape: 'card', groups: [{ name: '空的', pages: [] }, { name: '现场', pages: PAGES }] }]} kind="没有这类" onKind={noop} onNeed={noop} onOpen={open} />)
  expect(screen.queryByText('空的')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '第2张' }))
  expect(open).toHaveBeenCalledWith('b')
  cleanup()
  render(<FilesTab total={3} ask={[{ id: 'x', title: '两张图', files: [{ id: '1', name: '2.jpg' }, { id: '2', name: '3.jpg' }] }]} groups={[{ id: 'r', label: '角色本', files: [{ id: '3', name: '甲.pdf' }] }, { id: 'e', label: '已排除', files: [] }]} />)
  expect(screen.getByText('2 个等你定')).toBeTruthy()
  expect(screen.queryByText('甲.pdf')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /角色本/ }))
  expect(screen.getByText('甲.pdf')).toBeTruthy()
  expect((screen.getByRole('button', { name: /已排除/ }) as HTMLButtonElement).disabled).toBe(true)
})

test('退出键先关弹窗，再收起原件；左右键换分区', () => {
  const close = vi.fn(), onTab = vi.fn()
  const page = <Originals book={SHELF[0]} note="" tab="over" onTab={onTab} onClose={close} body={null} />
  const { rerender } = render(<>{page}<Pop label="弹窗" onClose={noop}>x</Pop></>)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(close).not.toHaveBeenCalled()
  rerender(<>{page}</>)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(screen.getByRole('tab', { name: '概览' }), { key: 'ArrowLeft' })
  expect(onTab).toHaveBeenCalledWith('files')
})

test('选封面：没取到的不能用，一次只取一张，正中的先取', () => {
  const need = vi.fn(), use = vi.fn()
  const { rerender } = render(<CoverPage images={[undefined, undefined, 'c']} at={1} onAt={noop} onNeed={need} onUse={use} onBack={noop} />)
  expect(need.mock.calls).toEqual([[1]])
  fireEvent.click(screen.getByText(/用这张/))
  expect(use).not.toHaveBeenCalled()
  rerender(<CoverPage images={[undefined, 'b', 'c']} at={1} onAt={noop} onNeed={need} onUse={use} onBack={noop} />)
  expect(need.mock.calls).toEqual([[1], [0]])
  fireEvent.click(screen.getByText(/用这张/))
  expect(use).toHaveBeenCalledTimes(1)
})

const RAIL = {}
const KINDS = [{ id: 'role', label: '角色本' }, { id: 'clue', label: '线索卡' }]
test('导入选文件夹：没选不能往下；粘贴的路径去掉引号再交出去', () => {
  const path = vi.fn(), next = vi.fn()
  const step = (picked?: { name: string }) => <FolderStep rail={RAIL} picked={picked} onChoose={noop} onPath={path} players={{ options: [4, 5, 6], value: 6, onPick: noop }} onNext={next} />
  const { rerender } = render(step())
  expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByText('粘贴路径'))
  fireEvent.change(screen.getByLabelText('文件夹路径'), { target: { value: ' "D:/剧本/甲" ' } })
  fireEvent.click(screen.getByText('用这个'))
  expect(path).toHaveBeenCalledWith('D:/剧本/甲')
  rerender(step({ name: '甲' }))
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  expect(next).toHaveBeenCalledTimes(1)
})

test('归类：没认出来的选完还留在上面，全归好并确认空白页才放行', () => {
  const next = vi.fn(), pick = vi.fn()
  const step = (kind: string, ok: boolean) => {
    const groups: SortGroup[] = [{ id: 'a', name: '杂图', kind }, { id: 'b', name: '甲', kind: 'role' }]
    return <SortStep rail={RAIL} groups={groups} kinds={KINDS} onKind={pick} blank={{ text: '空白页不收', ok, onToggle: noop }} onNext={next} />
  }
  const { rerender } = render(step('', true))
  expect((screen.getByText('还差一组') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '线索卡' }))
  expect(pick).toHaveBeenCalledWith('a', 'clue')
  rerender(step('clue', false))
  expect(screen.getByText('杂图')).toBeTruthy()
  expect((screen.getByText('开始读文字') as HTMLButtonElement).disabled).toBe(true)
  rerender(step('clue', true))
  fireEvent.click(screen.getByText('开始读文字'))
  expect(next).toHaveBeenCalledTimes(1)
})

test('读文字：还不知道页数不报数字，停住了给重试', () => {
  const retry = vi.fn()
  const { rerender } = render(<ReadStep rail={RAIL} done={0} total={0} />)
  expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(false)
  rerender(<ReadStep rail={{ error: { text: '组件退出了', onRetry: retry } }} done={213} total={396} onBackground={noop} />)
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('54')
  expect(screen.queryByText('放到后台继续')).toBeNull()
  fireEvent.click(screen.getByText('重试'))
  expect(retry).toHaveBeenCalledTimes(1)
})

test('核对流程：离开输入框才保存，没改不保存；删除要再点一次；头一环不能上移', () => {
  const edit = vi.fn(), move = vi.fn(), del = vi.fn()
  const phases: Phase[] = [{ id: 'a', title: '开场', kind: 'role', hint: '先说规则', canDelete: true }, { id: 'b', title: '搜证', kind: 'clue', hint: '', canDelete: true }]
  render(<FlowStep rail={RAIL} phases={phases} kinds={KINDS} at="a" onAt={noop} onEdit={edit} onMove={move} onDelete={del} onNext={noop} />)
  const hint = screen.getByLabelText('要点')
  fireEvent.focus(hint); fireEvent.blur(hint)
  expect(edit).not.toHaveBeenCalled()
  fireEvent.focus(hint); fireEvent.change(hint, { target: { value: '先报座位' } })
  expect(edit).not.toHaveBeenCalled()
  fireEvent.blur(hint)
  expect(edit).toHaveBeenCalledWith('a', 'hint', '先报座位')
  expect((screen.getByLabelText('上移') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByLabelText('下移'))
  expect(move).toHaveBeenCalledWith('a', 1)
  fireEvent.click(screen.getByLabelText('删除搜证'))
  expect(del).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('删掉'))
  expect(del).toHaveBeenCalledWith('b')
})

test('分给谁：能给人也能收回，没主的不拦着收入书架', () => {
  const give = vi.fn(), next = vi.fn()
  render(<GiveStep rail={RAIL} own cards={[{ id: '1', name: '卡一', owner: null }]} people={[{ id: 'p', name: '甲', face: null }]} onGive={give} onNext={next} />)
  fireEvent.click(screen.getByRole('button', { name: '卡一，还没主' }))
  fireEvent.click(screen.getByRole('button', { name: /甲$/ }))
  expect(give).toHaveBeenCalledWith('1', 'p')
  fireEvent.click(screen.getByRole('button', { name: '卡一，还没主' }))
  fireEvent.click(screen.getByText('开局时选'))
  expect(give).toHaveBeenLastCalledWith('1', null)
  fireEvent.click(screen.getByText('收入书架'))
  expect(next).toHaveBeenCalledTimes(1)
})

test('p53 数完三二一才能记，能记并列', async () => {
  vi.useFakeTimers()
  try {
    const record = vi.fn()
    render(<PointScene people={[{ id: 'a', name: '甲', face: null }, { id: 'b', name: '乙', face: null }]} onRecord={record} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '开始数' }))
    screen.getByText('3')
    expect(screen.queryByRole('group', { name: '谁被指得最多' })).toBeNull()
    for (let k = 0; k < 3; k++) act(() => { vi.advanceTimersByTime(1000) })
    screen.getByText('指')
    expect((screen.getByRole('button', { name: '告诉主持人' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '乙' }))
    fireEvent.click(screen.getByRole('button', { name: '甲' }))
    fireEvent.click(screen.getByRole('button', { name: '告诉主持人' }))
    expect(record).toHaveBeenCalledWith(['a', 'b'])
  } finally { vi.useRealTimers() }
})

test('没发出去不会一直自己重发', () => {
  vi.useFakeTimers()
  try {
    const send = vi.fn()
    const props = { step: 'review' as const, text: '查大门', wait: 2, onStop() {}, onCancel() {}, onChange() {}, onSend: send }
    const { rerender } = render(<Listening {...props} />)
    act(() => { vi.advanceTimersByTime(2200) })
    expect(send).toHaveBeenCalledTimes(1)
    rerender(<Listening {...props} busy />)
    rerender(<Listening {...props} error="没发出去，再点一次" />)
    act(() => { vi.advanceTimersByTime(9000) })
    expect(send).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert').textContent).toContain('没发出去')
  } finally { vi.useRealTimers() }
})
