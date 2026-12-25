// 第三版界面的样张：用设计稿里的真实素材摆出各种情况，供截图和设计稿并排比对。
//   pnpm exec vite 后打开 /e2e/v3-preview.html?s=p25
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/styles.css'
import '../src/styles/design.generated.css'
import '../src/styles/global-widescreen.css'
import { HostStage, type HostStageProps } from '../src/v3/HostStage'
import { Boot, Library, type Book } from '../src/v3/Library'
import { CoverPage, ErrataSheet, FilesTab, FlowTab, MusicTab, Originals, OverviewTab, PagesTab, PageViewer, RoleSheet, RolesTab, type OriginalsTab, type Page, type PageKind, type RoleInfo } from '../src/v3/Originals'
import { CutStep, FlowStep, FolderStep, GiveStep, MatchSheet, QuitSheet, ReadStep, Shelved, SortStep, type GiveCard, type Phase, type Rail, type SortGroup } from '../src/v3/Import'
import { AnswersScene, GuidePanel, ProgressPanel, Proposal, SendCluePanel, TruthScene, WhisperScene, type Answers, type Goal, type Person, type Whisper } from '../src/v3/HostScenes'
import { Hush, Listening, PointScene, Trouble, type ListeningProps } from '../src/v3/HostMoments'
import { Lobby, NoBook, PairSheet, type LobbySeat } from '../src/v3/Lobby'
import { QrCodeSvg } from '../src/components/QrCodeSvg'
import { ProductionSettings } from '../src/ProductionShell'
import type { PcShellSnapshot } from '../src/pc-shell-contract'
import presetPacks from '../../../design/tokens/runtime-presets.json'
import { ClockStart, SmallClock, type ClockProps, type Reader } from '../src/v3/HostClock'
import {
  ClueWall, GrantList, KeyList, LogPanel, ModelPanel, MorePanel, MusicPanel, PauseScreen, PhaseIndex, SessionPanel, SidePanel, type IndexPhase, type LogLine,
} from '../src/v3/HostPanels'

const art = (name: string) => new URL(`../../../.local/design/第三版/图/${name}`, import.meta.url).href
const noop = () => {}
const past = (names: string, state: 'past' | 'now' | 'next') => names.split(' ').map(name => ({ name, state }))
const ACTS: HostStageProps['acts'] = [
  { name: '序章', phases: past('开场布置 开场说明', 'past') }, { name: '上篇', phases: past('上篇阅本 讯问', 'past') },
  { name: '下篇', phases: [...past('下篇阅本', 'past'), ...past('第一轮搜证', 'now'), ...past('补充调查 指认', 'next')] },
  { name: '终局', phases: past('终局挑战', 'next') }, { name: '终章', phases: past('终章阅本', 'next') },
]
const seats = (names: string, face: string) => names.split(' ').map((name, k) => ({ id: name, name, face: face ? art(`${face}-${k}.webp`) : null, active: k === 2 }))
const group = (id: string, name: string, image: string | null, landscape = false) => ({ id, name, image: image && art(image), landscape })
const SHORT = ['第一轮搜证开始，每人三次行动点，', '抽到的线索必须公开。']
const LONG = ['第一轮搜证开始。', '每人有三次行动点，花一次可以看一张卡。', '不能查自己的人物卡，抽到的线索必须公开，念给大家听。',
  '这一轮可以看案发现场、校园走访和初步调查。', '有人搜到地图上标出的地方，地图也一起看。', '商量好先后顺序，就从藤原子蛟开始。', '都用完行动点，告诉我一声，我们再进补充调查。']

const base = (value: string, onChange: (v: string) => void): HostStageProps => ({
  art: { src: art('画-0.webp'), strength: 1 }, acts: ACTS, onTrack: noop, onWindow: noop,
  tools: { log: { on: false, onPress: noop }, tablets: { onPress: noop }, pause: { on: false, onPress: noop }, more: { on: false, onPress: noop } },
  speech: { before: '翻开下篇，读完再说话。', sentences: SHORT, current: 0, reading: true },
  groups: [group('a', '案发现场', 'c5-0-f.webp'), group('b', '校园走访', 'c4-0-f.webp'), group('c', '初步调查', 'c7-0-f.webp')],
  seats: seats('小野可可 森田木果 藤原子蛟 酒井艺 高木折浩 高海敏', '脸'),
  voice: { playing: true, paused: false, speed: '1.0×', onPauseToggle: noop, onReplay: noop, onSpeed: noop },
  music: { on: false, onPress: noop },
  composer: { value, onChange, onSubmit: noop, canSubmit: value.trim().length > 0 },
  model: { name: 'Claude Opus 5.5', open: false, onPress: noop }, mic: { on: false, onPress: noop }, menu: { open: false, onPress: noop },
  next: { label: '补充调查', onDone: noop },
})
const SCENES: Record<string, Partial<HostStageProps>> = {
  p25: {}, p35: {},
  p54: { speech: { sentences: LONG, current: 2, reading: true } },
  p55: {
    art: null, acts: [{ name: '', phases: [...past('一 二 三', 'past'), ...past('下半场：谁是真凶——调查', 'now'), ...past('五 六 七 八', 'next')] }],
    speech: { before: '下半场剧本都读完了。', sentences: ['开始调查，先看记忆，', '再看调查线索和道具。'], current: 0, reading: true },
    groups: [group('a', '记忆', '瑾卡-9.webp', true), group('b', '调查线索', '瑾卡-8.webp', true)],
    seats: seats('吴秉国 李千月 琼花 璃烟 耿先生 莲芬', ''), next: { label: '私下交流与讨论', onDone: noop },
  },
  gate: { next: { label: '补充调查', onDone: noop, blocked: { reason: '还有两组线索没人看过。', onForce: noop } }, voice: { playing: false, paused: true, speed: '1.25×', onPauseToggle: noop, onStop: noop, onSpeed: noop } },
  empty: { art: null, groups: [], speech: { sentences: [], current: 0, reading: false }, next: null, voice: { playing: false, paused: false, speed: '1.0×', onSpeed: noop }, model: { name: 'GPT 6.2 Sol', open: false, onPress: noop } },
  many: {
    groups: '第一幕人物 警方卷宗 第二幕人物 有毒物质 校园走访 案发现场 电脑深入'.split(' ').map((name, k) => group(String(k), name, k % 2 ? null : `c${k}-0-f.webp`)),
    seats: seats('双眼一闭，六亲不认 备课汉墓 Kelvin陌西 Annie 高木折浩 高海敏 酒井艺', ''),
  },
}
const NAMES = '小野可可 森田木果 藤原子蛟 酒井艺 高木折浩 高海敏'.split(' ')
const clock = (over: Partial<ClockProps> = {}): ClockProps => ({ state: 'running', seconds: 1420, presets: [5, 10, 15], onStart: noop, onAdd: noop, onLess: noop, onPauseToggle: noop, onCancel: noop, ...over })
const readers = (pages: (number | null)[], names = NAMES): Reader[] => names.map((name, k) => ({ id: name + k, name, face: names === NAMES ? art(`脸-${k}.webp`) : null, page: pages[k] ?? null, total: 42, done: pages[k] === 42, offline: pages[k] === undefined }))
const reading = (over: Partial<ClockProps> = {}, pages: (number | null)[] = [38, 27, 42, 20, 30, 35], names = NAMES) => ({
  art: { src: art('画-1.webp'), strength: 1 }, reading: { title: '安静读完下篇，读到写着停下的那一页', clock: clock(over), readers: readers(pages, names) },
  acts: [{ name: '上篇', phases: past('上篇阅本', 'past') }, { name: '下篇', phases: [...past('下篇阅本', 'now'), ...past('第一轮搜证 补充调查', 'next')] }, { name: '终局', phases: past('终局挑战', 'next') }],
  next: { label: '第一轮搜证', onDone: noop },
})
const FLOW: [string, string][] = [
  ['序章', '开场布置 开场说明 开场交流 单独搜证 搜证发卡 场景演绎 序章收尾 分支衔接'], ['上篇', '上篇阅本 自我介绍与演绎 讯问 讯问收尾'], ['下篇', '下篇阅本 第一轮搜证 补充调查 指认'],
  ['终局', '终局挑战 第一段提示 挑战答题与复盘 补充材料 第二段提示 第三段提示 后续还原'], ['终章', '终章前确认 终章阅本 终章共读 终章揭晓 故事复盘'],
]
const index = (flow: [string, string][], now: number) => {
  let n = -1
  return flow.map(([name, phases]) => ({ name, phases: phases.split(' ').map((title): IndexPhase => {
    n += 1
    const far = Math.abs(n - now)
    return { id: String(n), name: title, state: n < now ? 'past' : n === now ? 'now' : 'next',
      note: n === now ? '现在就在这一环' : far === 1 ? n > now ? '桌上的卡都看过了，就从这里接着走。' : '退回去以后，这一环发过的卡还留在平板上。' : `中间还隔着 ${far - 1} 环，要一环一环走`,
      go: far === 1 ? { hint: n > now ? '按住进入' : '按住退回', onDone: noop } : undefined }
  }) }))
}
const LINES: LogLine[] = [
  { id: '1', who: '主持人', kind: 'host', text: '翻开下篇，读完再说话。', section: '下篇阅本', onReplay: noop },
  { id: '2', who: '系统', kind: 'event', text: '已发放：案发现场、校园走访、初步调查', section: '第一轮搜证' },
  { id: '3', who: '主持人', kind: 'host', text: '第一轮搜证开始，每人三次行动点，抽到的线索必须公开。', section: '第一轮搜证', onReplay: noop },
  { id: '4', who: '藤原子蛟', kind: 'player', text: '我想查办公室大门。', section: '第一轮搜证' },
  { id: '5', who: '主持人', kind: 'host', text: '卡已经放到桌上了，请念给大家听。', section: '第一轮搜证', onReplay: noop },
]
const FACES = Object.fromEntries(NAMES.map((name, k) => [name, art(`脸-${k}.webp`)]))
const TUNES = ['Cruel night', 'Save Theme', '黑色幽默 八音盒', '笑顔', '淑やかに', 'Spring Thaw', 'Free From Fear', 'Watching With Ten Thousand Eyes'].map((name, k) => ({ id: String(k), name }))
const MODELS = [['Claude Opus 5.5', '主持最稳'], ['Claude Sonnet 5.5', '回得快'], ['GPT 6.2 Sol', '语气活'], ['GPT 6 Luna', '']].map(([name, hint]) => ({ id: name, name, hint }))
const EFFORT = (labels: string) => labels.split(' ').map(label => ({ id: label, label }))
const on = { on: true, onPress: noop }
const CLUES = [5, 4, 7, 0, 1, 2, 3].map(k => ({ id: String(k), name: '案发现场 警方卷宗 第二幕人物 有毒物质 校园走访 办公室大门 电脑深入 初步调查'.split(' ')[k], image: k === 3 ? null : art(`c${k}-0-f.webp`) }))
const menu = (open: boolean) => <MorePanel onClose={noop} items={[
  { id: 'a', icon: 'hint', label: '要一条提示', onPress: noop, note: '给过 1 条' }, { id: 'b', icon: 'replay', label: '重播这一环的话', onPress: noop }, { id: 'c', icon: 'skip', label: '跳过朗读', onPress: noop, disabled: true },
  { id: 'd', icon: 'send', label: '发专属音频', onPress: noop }, { id: 'e', icon: 'clock', label: '倒计时', onPress: noop }, { id: 'f', icon: 'cards', label: '已公开的线索', onPress: noop, note: '7' }, { id: 'g', icon: 'grant', label: '专属卡授权', onPress: noop }, { id: 'h', icon: 'keys', label: '快捷键', onPress: noop }]}
  secret={{ open, onOpen: noop, onLock: noop, items: [{ id: 'i', icon: 'guide', label: '主持指引', onPress: noop }, { id: 'j', icon: 'route', label: '推理进度', onPress: noop }, { id: 'k', icon: 'send', label: '私发线索', onPress: noop }] }}
  toggles={[{ id: 'x', label: '冷场时主动说话', on: true, onToggle: noop }, { id: 'y', label: '被叫到才回答', on: false, onToggle: noop }]} size={{ options: EFFORT('小 中 大'), value: '大', onPick: noop }} />
const session = (over = {}) => <SessionPanel onClose={noop} onSettings={noop} light={{ on: false, onToggle: noop }} art={{ value: 55, onChange: noop }} rows={[
  { id: 'a', title: '从头再来', note: '角色不变，六台平板回到开场布置。这局的记录先存好', hold: '按住重开', onDone: noop }, { id: 'b', title: '清空座位再来', note: '每个人重新选角色，已拆的页全部封回去', hold: '按住清空', onDone: noop },
  { id: 'c', title: '换一本剧本', note: '这局先存着，下次接着玩', hold: '按住换本', onDone: noop }, { id: 'd', title: '结束这一局', note: '存档，平板回到选本', hold: '按住结束', onDone: noop }]} {...over} />
const tool = (name: 'log' | 'more') => ({ tools: { ...base('', noop).tools, [name]: on } })
Object.assign(SCENES, {
  p26: reading(), p26wide: reading({ seconds: 6600 }), p26idle: reading({ state: 'idle' }, [1, null, null, null, 2, null]), p26pause: reading({ state: 'paused' }), p26last: reading({ seconds: 42 }), p26end: reading({ state: 'ended', seconds: 0 }, [42, 42, 42, 42, 42, 41]),
  p26many: reading({}, [38, 27, 42, 20, 30, 35, null, 12, 42], '双眼一闭六亲不认 备课汉墓 Kelvin陌西 Annie 高木折浩 高海敏 酒井艺 小野可可 森田木果 藤原子蛟'.split(' ')),
  clock: { notice: <SmallClock clock={clock({ seconds: 272 })} /> },
  p27: { children: <PhaseIndex acts={index(FLOW, 13)} onClose={noop} /> },
  p27one: { children: <PhaseIndex acts={index([['', '开场 上半场阅读 上半场交流 下半场：谁是真凶——调查 私下交流与讨论 投票 揭晓']], 3)} onClose={noop} /> },
  p28: { music: on, children: <MusicPanel tracks={TUNES} current="7" paused={false} muted={false} volume={62} duck onPick={noop} onPauseToggle={noop} onNext={noop} onMute={noop} onVolume={noop} onClose={noop} /> },
  p28none: { music: on, children: <MusicPanel tracks={[]} current={null} paused muted volume={62} onPick={noop} onMute={noop} onVolume={noop} onClose={noop} error="声卡没有响应，换一个输出设备试试" /> },
  p28many: { music: on, children: <MusicPanel tracks={Array.from({ length: 24 }, (_, k) => ({ id: String(k), name: `${TUNES[k % 8].name} ${k % 3 ? '' : '这一首的名字写得特别特别特别特别长'}` }))} current="15" paused muted={false} volume={100} duck onPick={noop} onPauseToggle={noop} onNext={noop} onMute={noop} onVolume={noop} loop={{ on: true, onToggle: noop }} onClose={noop} /> },
  p29: { ...tool('log'), children: <LogPanel lines={LINES} faces={FACES} onExport={noop} onClose={noop} /> },
  p29many: { ...tool('log'), children: <LogPanel lines={Array.from({ length: 60 }, (_, k) => ({ ...LINES[k % 5], id: String(k), who: k % 5 === 3 ? NAMES[k % 6] : LINES[k % 5].who, section: `第 ${Math.floor(k / 9) + 1} 环` }))} faces={{}} earlier={{ loading: false, onLoad: noop }} onClose={noop} /> },
  p29none: { ...tool('log'), children: <LogPanel lines={[]} faces={{}} onClose={noop} /> },
  p30: { model: { name: 'Claude Opus 5.5', open: true, onPress: noop }, children: <ModelPanel models={MODELS} current="Claude Opus 5.5" onPick={noop} effort={{ options: EFFORT('快 适中 慢想'), value: '适中', onPick: noop }} context={{ percent: 34, text: '', onCompact: noop }} onClose={noop} /> },
  p30full: { model: { name: 'GPT 6.2 Sol', open: true, onPress: noop }, children: <ModelPanel models={MODELS} current="GPT 6.2 Sol" onPick={noop} effort={{ options: EFFORT('自动 快 适中 慢想 很慢').map((o, k) => ({ ...o, disabled: k === 4 })), value: '自动', note: '下一句话开始生效', onPick: noop }} context={{ percent: 91, text: '', warn: '快记不下了，整理一下再接着玩', onCompact: noop }} onClose={noop} /> },
  p30none: { children: <ModelPanel models={[]} current="" onPick={noop} effort={{ options: EFFORT('快 适中 慢想'), value: '适中', onPick: noop }} error="没登录，去设置里连一下" onClose={noop} /> },
  p31: { menu: { open: true, onPress: noop }, children: menu(false) }, p31open: { menu: { open: true, onPress: noop }, children: menu(true) },
  p34: { ...tool('more'), children: session() }, p34err: { ...tool('more'), children: session({ error: '存档没写进去，这局先不能重开' }) },
  s1: { children: <SidePanel title="已公开的线索" onClose={noop}><ClueWall clues={CLUES} /></SidePanel> },
  s2: { children: <SidePanel title="倒计时" onClose={noop}><ClockStart clock={clock({ state: 'idle' })} /></SidePanel> },
  s3: { children: <SidePanel title="专属卡授权" note="开了以后，这个人就能在平板上看自己的专属卡。" onClose={noop}><GrantList rows={NAMES.map((role, k) => ({ id: role, device: `平板 ${k + 1}`, role: k === 5 ? null : role, admin: k < 2, on: k < 3, onToggle: k === 5 ? undefined : noop }))} revoke={{ label: '按住撤掉两位管理员', onDone: noop }} /></SidePanel> },
  s4: { children: <SidePanel title="快捷键" onClose={noop}><KeyList keys={[{ key: '空格', does: '按住说话' }, { key: 'M', does: '静音或取消静音' }, { key: 'P', does: '音乐播放或停下' }, { key: 'S', does: '停止朗读' }, { key: 'T', does: '马上计时五分钟' }, { key: 'L', does: '打开或收起本局记录' }]} /></SidePanel> },
} satisfies typeof SCENES)
const PEOPLE: Person[] = NAMES.map((name, k) => ({ id: name, name, face: art(`脸-${k}.webp`) }))
const BARE: Person[] = '吴秉国 李千月 琼花 璃烟 耿先生 莲芬 名字特别特别长的客人 双眼一闭六亲不认'.split(' ').map(name => ({ id: name, name, face: null }))
const answers = (over: Partial<Answers> = {}, who = PEOPLE, wait = [3, 5]): Answers => ({ id: 'a', title: '你认为谁在说谎', people: who.map((p, k) => ({ ...p, done: !wait.includes(k) })), got: who.length - wait.length, need: who.length, revealed: false, onReveal: noop, onRevealSome: noop, ...over })
const whispers = (state: Whisper['state'][], who = PEOPLE): Whisper[] => who.map((p, k) => ({ ...p, seconds: [72, 58, 90, 65, 81, 49][k] ?? null, state: state[k % state.length], onTry: noop, trying: k === 1, onSend: noop }))
const goals = (over: (k: number) => Partial<Goal> = () => ({})): Goal[] => ['密码从哪来', '第一个梦境代表什么', '那晚听到过哪些声音', '谁最后离开', '地图上少了哪一间'].map((name, k) => ({ id: name, name, solved: k < 2, hint: { given: k === 2 ? 1 : 0, max: 3, onAsk: noop }, onSolved: noop, ...over(k) }))
const TRUTH = ['现在请所有人放下手里的卡。', '你们第一次在走廊里醒来，看见的不是同一扇门。', '那天晚上值班的人一共有三个，记录本上却只签了两个名字，少掉的那一个，就坐在你们中间，从头到尾没有提过这件事。', '这里是样张文字，用来看长短，不是剧本里的原话。']
const truth = (over: Partial<Parameters<typeof TruthScene>[0]> = {}) => <TruthScene lead="现在，请安静听完这一段。" lines={[...TRUTH, ...TRUTH, ...TRUTH, ...TRUTH.slice(0, 2)]} shown={3} voice={base('', noop).voice} picture={art('本0-2.webp')} onNext={noop} onBack={noop} next={{ hint: '按住进入', label: '故事复盘', onDone: noop }} {...over} />
const guide = '先发人物线索、校园走访、案发现场与地图，再讲规矩。 每人三次行动点，不能查自己那张人物卡，抽到的必须公开。 有人搜到地图，地图也给这个人。'.split(' ').map(text => ({ text }))
const secrets = CLUES.map((clue, k) => ({ ...clue, group: k < 4 ? '案发现场' : '第二幕', owner: k === 2 ? NAMES[1] : null }))
Object.assign(SCENES, {
  p32: { art: { src: art('画-4.webp'), strength: 1 }, proposal: <Proposal text="有两位还没读完，先「退回下篇阅本」，再给五分钟？" yes={{ label: '好，退回去', onDone: noop }} no={{ label: '不用，继续搜证', onPress: noop }} />, seats: seats('小野可可 森田木果 藤原子蛟 酒井艺 高木折浩 高海敏', '脸').map((seat, k) => ({ ...seat, active: false, note: k === 3 ? '还差 4 页' : k === 4 ? '还差 5 页' : '读完了' })) },
  p32gate: { proposal: <Proposal text="推进到下一环节？" note="这一环还有必过的没推出来，同意就直接跳过。" yes={{ label: '跳过去', onDone: noop, hold: true }} no={{ label: '不用', onPress: noop }} /> },
  p36: { children: <GuidePanel lines={guide} audio={{ label: '播放这一环的声音', onPress: noop }} onClose={noop} /> }, p36none: { children: <GuidePanel lines={[]} onClose={noop} /> },
  p37: { children: <ProgressPanel goals={goals()} onClose={noop} /> }, p37end: { children: <ProgressPanel goals={goals(k => ({ solved: k !== 4, hint: { given: 3, max: 3, onAsk: noop } }))} onClose={noop} /> },
  p38: { art: { src: art('画-5.webp'), strength: 1 }, scene: <AnswersScene sheets={[answers()]} onClose={noop} /> },
  p38all: { scene: <AnswersScene sheets={[answers({}, BARE, []), answers({ id: 'b', title: '写下你的密码' })]} onClose={noop} /> },
  p38vote: { scene: <AnswersScene sheets={[answers({ revealed: true, got: 6, results: { choices: NAMES.map((label, k) => ({ label, count: [3, 0, 2, 0, 1, 0][k] })) } })]} onClose={noop} /> },
  p38text: { scene: <AnswersScene sheets={[answers({ revealed: true, results: { texts: NAMES.map((who, k) => ({ who, text: '我觉得值班表是后来补的。'.repeat(k % 3 + 1) })) } })]} onClose={noop} /> },
  p39: { art: { src: art('画-2.webp'), strength: 1 }, scene: <WhisperScene rows={whispers(['wait']).map(row => ({ ...row, trying: false }))} onSendAll={noop} onClose={noop} /> },
  p39go: { scene: <WhisperScene rows={whispers(['sent', 'sending', 'heard', 'wait'], BARE)} busy error="有一台平板没连上，连上会自动补发" onSendAll={noop} onClose={noop} /> },
  p39done: { scene: <WhisperScene rows={whispers(['sent', 'heard'])} onClose={noop} /> },
  p40: { art: null, scene: truth() }, p40end: { art: null, scene: truth({ shown: 14, onNext: undefined, picture: null, next: { hint: '按住结束', label: '这一局', onDone: noop } }) }, p40many: { art: null, scene: truth({ lines: Array.from({ length: 40 }, (_, k) => TRUTH[k % 4].repeat(k % 3 + 1)), shown: 7, next: null }) },
  give: { children: <SendCluePanel cards={secrets} people={PEOPLE} sent={[{ card: '5', to: NAMES[0] }]} onSend={noop} onClose={noop} /> },
} satisfies typeof SCENES)
const BOOKS: Book[] = [
  { id: '1', title: '请将我深埋', players: 6, cover: art('剧-深埋.webp'), about: '深夜零点半，六位失忆者在一片白雾笼罩的教学楼走廊中醒来。', stopped: '第一轮搜证' },
  { id: '2', title: '血色唐人街', players: 6, cover: art('剧-唐人街.webp'), about: '六个人，七个环节。材料齐全，可以直接开。' }, { id: '3', title: '瑾园孤花', players: 6, cover: art('剧-瑾园.webp'), about: '六个人，八个环节。' },
  { id: '4', title: '年轮', players: 5, cover: null, tone: '#6e2c1c', about: '五个人，十一个环节。材料齐全，可以直接开。' }, { id: '5', title: '孽岛疑云', players: 5, cover: null, tone: '#3f3a68' }, { id: '6', title: '加个V呗', players: 4, cover: null, tone: '#7c2f58' },
  { id: '7', title: '星火号', players: 5, cover: null, tone: '#2c4258', missing: '还差两个角色的停读页' },
]
function Shelf({ scene }: { scene: string }) {
  const [books] = useState<Book[] | null>(() => scene === 'p06' || scene === 'p06drop' ? [] : scene === 'load' ? null
    : scene === 'p03one' ? [{ ...BOOKS[6], progress: 40, about: undefined }]
    : scene === 'p03many' ? Array.from({ length: 24 }, (_, k) => ({ ...BOOKS[k % 7], id: String(k + 1), title: k % 5 === 3 ? `${BOOKS[k % 7].title}：一个特别长的副标题写在这里` : BOOKS[k % 7].title })) : BOOKS)
  const [people, setPeople] = useState(scene === 'p05' ? 5 : 6)
  const [picked, setPicked] = useState(scene === 'p05' ? '4' : scene === 'p03miss' ? '7' : scene === 'p03many' ? '4' : '1')
  const [all, setAll] = useState(scene.startsWith('p04'))
  const [dim, setDim] = useState(scene === 'p03dim' || scene === 'p04dim')
  const book = books?.find(item => item.id === picked) ?? books?.[0]
  return <Library tone={dim ? 'dim' : 'lit'} top={{ onPage: noop, onTablets: noop, onLight: () => setDim(!dim), onWindow: noop }} books={books} picked={picked} onPick={setPicked} people={people}
    onPeople={n => { setPeople(n); setPicked(books?.find(item => item.players === n)?.id ?? picked) }} onOpen={noop} all={{ open: all, onToggle: setAll }} onImport={noop} onDrop={scene === 'p06nodrop' ? undefined : noop}
    actions={(book?.progress !== undefined ? ['看原件'] : book?.missing ? ['接着整理', '看原件'] : book?.stopped ? ['接着玩', '重新开局', '看原件'] : ['开局', '看原件']).map(label => ({ label, onPress: noop }))}
    damaged={scene === 'p03many' ? 2 : 0} error={scene === 'p03miss' ? { text: '简介没读出来', onRetry: noop } : undefined} />
}
const FAIL = { title: '主持服务没起来', text: '5188 端口被另一个 LocalDm 占着。关掉它再试，本局进度还在。', onRetry: noop, onLogs: noop, onCopy: noop }
const pics = (name: string, from: number, count: number, title: string): Page[] => Array.from({ length: count }, (_, k) => ({ id: `${name}${k}`, name: `${title}第 ${k + 1} 页`, image: art(`${name}-${from + k}.webp`) }))
const ACTS_ALL = ([['序章', '开场布置 开场说明 开场交流 单独搜证 搜证发卡 场景演绎 序章收尾 分支衔接'], ['上篇', '上篇阅本 自我介绍与演绎 讯问 讯问收尾'], ['下篇', '下篇阅本 第一轮搜证 补充调查 指认'], ['终局', '终局挑战 第一段提示 挑战答题与复盘 补充材料 第二段提示 第三段提示 后续还原'], ['终章', '终章前确认 终章阅本 终章共读 终章揭晓 故事复盘']] as const)
  .map(([name, list]) => ({ name, phases: list.split(' ').map(title => title === '开场布置' ? { id: title, title, gives: '发 人物线索、校园走访、案发现场、地图', notes: '每人三次行动点，不能查自己那张人物卡，抽到的线索必须公开。', page: { label: '看手册第 15 页', onOpen: noop } } : { id: title, title }) }))
const SONGS = ([['Cruel night', '开场说明'], ['Save Theme', '场景演绎'], ['黑色幽默 八音盒', '序章收尾'], ['笑顔', '上篇阅本'], ['淑やかに', '上篇阅本'], ['Spring Thaw', '自我介绍与演绎'], ['Free From Fear', '下篇阅本'], ['Watching With Ten Thousand Eyes', ''], ['偲芳歌', '终章阅本'], ['やさしさの選択', '终章共读']] as const)
  .map(([title, where], k) => ({ id: title, title, where: where ? [where] : [], artist: k === 1 ? '佐藤直纪' : undefined, playing: k === 2, missing: k === 8, onPlay: noop, onFill: noop }))
function Orig({ scene }: { scene: string }) {
  const none = scene.endsWith('none'), many = scene.endsWith('many'), wait = scene.endsWith('wait')
  const [tab, setTab] = useState<OriginalsTab>(scene.startsWith('p08') ? 'roles' : scene.startsWith('p09') ? 'flow' : /^p1[04]/.test(scene) ? 'pages' : scene.startsWith('p11') ? 'music' : scene.startsWith('p12') ? 'files' : 'over')
  const [kind, setKind] = useState(scene === 'p10book' ? 'role' : 'clue')
  const [role, setRole] = useState<string | null>(scene.startsWith('p08one') ? NAMES[0] : null)
  const [errata, setErrata] = useState(scene === 'p13')
  const [view, setView] = useState<number | null>(scene.startsWith('p14') ? 3 : null)
  const [cover, setCover] = useState(scene.startsWith('p15'))
  const [at, setAt] = useState(2)
  const people = many ? BARE : PEOPLE
  const roles: RoleInfo[] = people.map((person, k) => ({ id: person.id, name: person.name, image: wait ? undefined : many ? null : art(`画-${k}.webp`),
    intro: { text: k === 4 ? '' : '午夜教学楼走廊中的六位苏醒者之一。'.repeat(many ? 6 : 1), status: k === 2 ? 'wait' : 'open', onSave: () => new Promise((ok, no) => setTimeout(scene === 'p08onebad' ? no : ok, 300)), source: k === 0 ? { label: '出自角色本第 2 页', onOpen: noop } : undefined } }))
  const kinds: PageKind[] = [{ id: 'role', label: '角色本', shape: 'page', groups: NAMES.map((name, k) => ({ name, pages: pics(`本${k}`, 0, 5, name) })) },
    { id: 'clue', label: '线索卡', shape: 'card', groups: none ? [] : ([['案发现场', 5, 7], ['校园走访', 4, 6], ['深入勘察', 8, 7]] as const).map(([name, set, count]) => ({ name, pages: Array.from({ length: count }, (_, k) => ({ id: `${set}${k}`, name: `${name} ${k + 1}`, image: wait ? undefined : k === 5 ? null : art(`c${set}-${k}-f.webp`), twoSided: true, back: undefined })) })) },
    { id: 'book', label: '手册', shape: 'page', groups: [{ name: '', pages: pics('册', 0, 10, '组织者手册') }] }, { id: 'truth', label: '真相', shape: 'page', groups: [{ name: '', pages: pics('真', 0, 8, '真相') }] }]
  const open = roles.find(item => item.id === role)
  const viewed = scene === 'p14one' ? kinds[1].groups[0].pages : kinds[2].groups[0].pages
  const body = {
    over: <OverviewTab blockers={none ? ['还差两个角色的停读页', '有 3 张卡没认出是谁的'] : []} errata={none ? undefined : { onOpen: () => setErrata(true) }}
      intro={wait ? undefined : { text: none ? '' : '3 男 3 女的新本格推理还原本。深夜零点半，六位失忆者在一片白雾笼罩的教学楼走廊中醒来，你将扮演其中一员，依次经历三幕阅读与搜证挑战。'.repeat(many ? 3 : 1), status: none ? 'none' : many ? 'wait' : 'open', onSave: noop }}
      kinds={[['角色本', '6 本', '封-0'], ['线索卡', '90 张', 'c5-0-f'], ['组织者手册', '48 页', '册-3'], ['真相', '35 页', '真-3']].map(([label, count, image]) => ({ id: label, label, count, image: wait ? undefined : art(`${image}.webp`), onOpen: () => setTab('pages') }))} />,
    roles: <RolesTab roles={none ? [] : roles} onOpen={setRole} />,
    flow: <FlowTab acts={none ? [] : scene === 'p09one' ? [{ name: '', phases: ACTS_ALL.flatMap(act => act.phases).slice(0, 8) }] : ACTS_ALL} />,
    pages: <PagesTab kinds={kinds} kind={kind} onKind={setKind} onNeed={noop} onOpen={() => setView(0)} />,
    music: <MusicTab songs={none ? [] : SONGS} error={scene === 'p11bad' ? '这首放不出来，原文件可能挪走了' : undefined} />,
    files: <FilesTab total={none ? null : 151} ask={[['12 份 PDF 看着像角色本', '其中 8 份和已收的一模一样', '并到角色本', 12], ['2.jpg 到 9.jpg', '没认出是什么，点开看一眼', '归类', 8]].map(([title, note, act, count]) => ({ id: String(title), title: String(title), note: String(note), files: Array.from({ length: Number(count) }, (_, k) => ({ id: String(k), name: `素材/${k + 2}.jpg` })), actions: [{ label: String(act), onPress: noop }, { label: '不收', onPress: noop }] }))}
      groups={([['角色本', 6], ['线索卡', 93], ['手册', 1], ['音频', 18], ['封面候选', 9], ['歌单', 1], ['勘误', 1], ['参考链接', 1], ['已排除', 0]] as const).map(([label, count]) => ({ id: label, label, files: Array.from({ length: count }, (_, k) => ({ id: String(k), name: `${label}/${k + 1}.jpg`, note: k === 0 ? '另有副本' : undefined })) }))} />,
  }[tab]
  const book = many ? { ...BOOKS[3], title: '年轮：一个特别长的副标题写在这里' } : BOOKS[0]
  return <Library tone={scene.endsWith('dim') ? 'dim' : 'lit'} top={{ onPage: noop, onTablets: noop, onLight: noop, onWindow: noop }} books={BOOKS} picked="1" onPick={noop} people={6} onPeople={noop} actions={[]} all={{ open: false, onToggle: noop }} onImport={noop}
    onBack={cover ? () => setCover(false) : undefined} page={cover ? <CoverPage images={none ? [] : ['封-1', '封-3', '剧-深埋', '封-5', '封-0', '封-2', '封-4'].map((name, k) => wait && k !== 1 ? undefined : k === 5 ? null : art(`${name}.webp`))} at={at} onAt={setAt} onNeed={noop} onUse={noop} onLocal={noop} onNone={noop} onBack={() => setCover(false)} locked={scene === 'p15lock'} error={scene === 'p15wait' ? '没换成，原来的封面还在' : undefined} />
      : <Originals book={book} note="6 人，28 个环节" start={{ label: none ? '接着整理' : '开局', onPress: noop }} onCover={() => setCover(true)} tab={tab} onTab={setTab} onClose={noop} body={body} />}>
        {errata && <ErrataSheet docs={[{ lines: ['手册第 11 页，讯问结束漏了一段话术，已补进这一环的指引。', '手册第 16 页，发放深入勘察时，要把教授日记一起发出去。', '手册第 32、33 页，故事复盘有两处笔误。', '线索卡「实验日志（二）」，三月一日应为第三天，五月二十四日应为二十三日。'] }]} jump={{ label: '跳到手册第 12 页', onOpen: noop }} onClose={() => setErrata(false)} />}
        {open && <RoleSheet role={open} shown onShown={noop} onPicture={() => Promise.reject(new Error('x'))} onClose={() => setRole(null)} stops={{ total: 31, list: [{ label: '上篇', page: 8, why: '页脚写着「请停止阅读」' }, { label: '下篇', page: 19, why: '你确认过' }, { label: '终章', page: 31 }], onSave: noop, onAgain: noop }} />}
        {view !== null && <PageViewer title={scene === 'p14one' ? '线索卡' : '组织者手册'} pages={wait ? viewed.map((page, k) => ({ ...page, image: k % 2 ? null : undefined })) : viewed} at={view} onAt={setView} pair={scene !== 'p14one'} narrow={innerWidth < 1180} onNeed={noop} onRetry={noop} onClose={() => setView(null)} />}
  </Library>
}
const KINDS = [['book', '手册'], ['truth', '真相'], ['role', '角色本'], ['clue', '线索卡'], ['open', '封面'], ['no', '不收']].map(([id, label]) => ({ id, label }))
const DO = [['read', '阅本'], ['intro', '开场说明'], ['search', '搜证'], ['talk', '讨论'], ['vote', '投票'], ['reveal', '揭秘'], ['review', '复盘']].map(([id, label]) => ({ id, label }))
function Bring({ scene }: { scene: string }) {
  const none = scene.endsWith('none'), many = scene.endsWith('many'), bad = scene.endsWith('bad'), wait = scene.endsWith('wait')
  const pic = (name: string) => wait ? undefined : none ? null : art(`${name}.webp`)
  const [groups, setGroups] = useState<SortGroup[]>(() => [
    ...(none ? [] : [['12 份 PDF', '文件名都是人名', '本0-3'], ['2.jpg 到 9.jpg', '8 张图', '雾'], ...(many ? [['一个名字特别特别长的文件夹_最终版_2_改', '31 页', '册-4'], ['杂', '2 个文件', '真-3']] : [])]).map(([name, note, image]) => ({ id: name, name, note, image: pic(image), kind: '', onOpen: noop })),
    ...NAMES.map(name => ({ id: name, name, note: '31 页', kind: 'role' })), ...['案发现场', '校园走访'].map(name => ({ id: name, name, note: '7 页', kind: 'clue' })), { id: '手册', name: '组织者手册', note: '48 页', kind: 'book' }])
  const [phases, setPhases] = useState<Phase[]>(() => ACTS_ALL.flatMap(act => act.phases).map((phase, k) => ({ id: String(k), title: many && k === 3 ? '第二幕下半场：谁都没有说实话的那个晚上——单独搜证' : phase.title, kind: /阅本/.test(phase.title) ? 'read' : /搜证|调查/.test(phase.title) ? 'search' : 'talk',
    hint: '每人三次行动点，抽到的线索必须公开。', conditions: '行动点都用完', canDelete: k > 0, materials: ['案发现场', '校园走访', '初步调查'].map((label, n) => ({ label, on: n < 2 })), locked: many && k === 5,
    doubt: !none && k === 13 ? { text: '手册写「共享线索」，流程表写「轮流公开」。按哪个走？', choices: [{ label: '按手册', onPress: noop }, { label: '按流程表', onPress: noop }] } : many && k === 5 ? { text: '这一环挂的条件被去掉了，看一眼要不要补。' } : undefined })))
  const [at, setAt] = useState<string | null>(none ? null : '13')
  const [cut, setCut] = useState({ rows: many ? 3 : 2, columns: many ? 5 : 3, mirrored: false, flipped: false })
  const [off, setOff] = useState<number[]>([])
  const [cards, setCards] = useState<GiveCard[]>(() => Array.from({ length: many ? 13 : 6 }, (_, k) => ({ id: String(k), name: `教授日记 ${k + 1}`, image: pic(`c13-${k % 6}-f`), owner: k % 6 < 5 ? NAMES[k % 6] : null })))
  const [own, setOwn] = useState(true)
  const [quit, setQuit] = useState(scene === 'p16quit')
  const [sheet, setSheet] = useState(scene === 'p19bgm')
  const folk = NAMES.map((name, k) => ({ id: name, name, face: none ? null : art(`脸-${k}.webp`) }))
  const step = Number(scene.slice(1, 3)) - 16
  const rail: Rail = { notes: ['151 个文件', '都归好了', '396 页', '28 个环节', '90 张'], onBack: step ? noop : undefined, error: bad ? { text: '读文字的组件中途退出了。', onRetry: noop } : undefined,
    extras: step === 3 ? [{ label: '角色海报', note: '6 张都对上了人', onOpen: noop }, { label: '背景音乐', note: '18 首，1 首没对上文件', onOpen: () => setSheet(true) }] : undefined }
  const page = [
    <FolderStep key="0" rail={{ ...rail, busy: wait }} picked={many || wait ? { name: '请将我深埋', note: '151 个文件' } : undefined} onChoose={noop} onDrop={noop} onPath={noop} players={{ options: [4, 5, 6], value: 6, onPick: noop }} onNext={noop}
      resume={many ? { title: '孽岛疑云', onPress: noop } : undefined} lacking={bad || many ? { text: '读文字的组件还没装好，现在导只能认图。', actions: [{ label: '去设置', onPress: noop }, { label: '再查一次', onPress: noop }] } : undefined} />,
    <SortStep key="1" rail={rail} groups={groups} kinds={KINDS} onKind={(id, kind) => setGroups(groups.map(group => group.id === id ? { ...group, kind } : group))} blank={many ? { text: '3 个空白文件不收', ok: false, onToggle: noop } : undefined} onNext={noop} />,
    <ReadStep key="2" rail={rail} done={none ? 0 : 213} total={none ? 0 : 396} pages={none || scene.endsWith('bare') ? undefined : ['本0-3', '本1-4', '册-4', '册-6', '真-3', 'c5-0-f'].map((name, k) => ({ id: name, label: `第 ${211 + k} 页`, image: pic(name), now: k === 3 }))} onBackground={noop} onStop={noop} />,
    <FlowStep key="3" rail={rail} phases={phases} kinds={DO} at={at} onAt={setAt} onEdit={(id, field, value) => setPhases(phases.map(phase => phase.id === id ? { ...phase, [field]: value } : phase))} onMaterial={noop} onAdd={noop} onNext={noop} blocked={many ? '公开材料还没审' : undefined}
      onMove={(id, to) => { const list = phases.filter(phase => phase.id !== id); list.splice(to, 0, phases.find(phase => phase.id === id)!); setPhases(list) }} onDelete={id => setPhases(phases.filter(phase => phase.id !== id))} source={{ image: pic('册-6'), label: '手册第 7 页', onOpen: noop, onRedraft: noop }} />,
    <CutStep key="4" rail={rail} sheet={{ name: '案发现场', image: none ? undefined : art('册-6.webp'), ...cut, cells: Array.from({ length: 64 }, (_, k) => ({ name: `案发现场 ${k + 1}`, on: !off.includes(k) })) }} sheets={many ? ['第 1 版', '第 2 版'] : undefined} at={0} onAt={noop} note="这组 7 张。其余 18 组用同一种切法。"
      onChange={change => setCut({ ...cut, ...change })} onCell={(k, on) => setOff(on ? off.filter(n => n !== k) : [...off, k])} onNextGroup={noop} onAll={noop} />,
    <GiveStep key="5" rail={rail} cards={cards} people={folk} groups={many ? ['教授日记', '梦境片段', '记忆'].map(label => ({ id: label, label })) : undefined} group="教授日记" onGroup={noop} own={own} onOwn={many ? setOwn : undefined} onGive={(id, owner) => setCards(cards.map(card => card.id === id ? { ...card, owner } : card))} onNext={noop} />,
    <Shelved key="6" book={many ? { ...BOOKS[3], title: '年轮：一个特别长的副标题写在这里' } : BOOKS[0]} note="请将我深埋，6 人，28 个环节，151 个文件都收好了。" lacks={bad ? ['还差两个角色的停读页', '有 3 张卡没认出是谁的'] : undefined} onStart={bad ? undefined : noop} onLook={noop} onShelf={noop} />,
  ][step]
  return <Library tone={scene.endsWith('dim') ? 'dim' : 'lit'} top={{ onPage: noop, onTablets: noop, onLight: noop, onWindow: noop }} books={BOOKS} picked="1" onPick={noop} people={6} onPeople={noop} actions={[]} all={{ open: false, onToggle: noop }} onImport={noop}
    onBack={step < 6 ? () => setQuit(true) : undefined} backLabel="不导了" page={page}>
    {quit && <QuitSheet note="读好的文字会留着，下次选同一个文件夹能接着来。" onStay={() => setQuit(false)} onQuit={() => setQuit(false)} />}
    {sheet && <MatchSheet title="每首曲子是哪个文件" none="没对上" rows={SONGS.map((song, k) => ({ id: String(k), label: song.title, value: k === 3 ? '' : 'a', options: [{ id: 'a', label: `${k + 1}. ${song.title}.mp3` }] }))} texts={[{ label: '歌单上写的', value: 'Cruel night 开场说明', onSave: noop }]} onPick={noop} onClose={() => setSheet(false)} />}
  </Library>
}
const HEARD = '藤原子蛟想查办公室大门，可以吗'
function Hear({ scene }: { scene: string }) {
  const [text, setText] = useState(scene.endsWith('long') ? `${HEARD}，另外那天晚上最后一个离开的人是谁，地图也想看一眼。`.repeat(4) : scene === 'p50quiet' ? '' : HEARD)
  const step: ListeningProps['step'] = scene.startsWith('p50send') ? 'review' : scene === 'p50tidy' ? 'tidy' : 'hear'
  return <Listening step={step} text={text} held={scene !== 'p50tap'} level={0.6} wait={scene === 'p50sendwait' ? undefined : 4} blocked={scene === 'p50sendwait' ? '主持人还在想上一个问题，等它说完再发' : undefined}
    onStop={noop} onCancel={noop} onChange={setText} onSend={noop} />
}
const crowd = seats('小野可可 森田木果 藤原子蛟 酒井艺 高木折浩 高海敏', '脸')
const HEARD_NOTE = ['听完了', '听完了', '还没听完', '还没听完', '正在发', '还没听完']
Object.assign(SCENES, {
  ...Object.fromEntries(['p50', 'p50quiet', 'p50tap', 'p50long', 'p50tidy', 'p50send', 'p50sendlong', 'p50sendwait'].map(id => [id, { scene: <Hear scene={id} /> }])),
  p51: { proposal: <Trouble asked={HEARD} onRetry={noop} onModel={noop} onDismiss={noop} /> },
  p51more: { proposal: <Trouble asked={`${HEARD}，另外那天晚上最后一个离开的人是谁，地图也想看一眼。`.repeat(3)} reason="模型服务没有回应，等了 60 秒。检查网络，或者换一个模型。" onRetry={noop} onModel={noop} onDismiss={noop} /> },
  p52: { art: { src: art('画-2.webp'), strength: 1 }, proposal: <Hush onClose={noop} />, seats: crowd.map((seat, k) => ({ ...seat, active: false, note: HEARD_NOTE[k] })) },
  p53: { art: { src: art('画-5.webp'), strength: 1 }, scene: <PointScene people={crowd} onRecord={noop} onClose={noop} /> },
  p53err: { scene: <PointScene people={crowd} error="没告诉成主持人，再点一次" onRecord={noop} onClose={noop} /> },
} satisfies typeof SCENES)
// 设置页直接摆真组件，数据是假的；带 more/bad/wait 后缀的是最多、出错、进行中
const NAV: Record<string, string> = { p41: 'host', p42: 'dictation', p43: 'appearance', p44: 'preset', p45: 'tablet', p46: 'diagnostics', p47: 'prompts', p48: 'host', p49: 'host' }
function Setup({ scene }: { scene: string }) {
  const is = (name: string) => scene.includes(name)
  const voices = ['安阳 · 真人男声', '安欢 · 真人女声', '呼呼 · 真人童声', '本地离线音色', ...(is('more') ? ['胡磊 · 专属男声', '年轻男口语 · 脱口秀风', '神谷浩史 · 清亮青年男', '龙悦 · 温暖磁性女', '孙燕姿 · 清亮女声'] : [])]
  const good = (summary: string, elapsedMs: number) => ({ status: 'ok' as const, errorCode: 'OK', summary, detail: '', elapsedMs })
  const names = '小野可可 森田木果 藤原子蛟 酒井艺 高木折浩 高海敏'.split(' ')
  const packs = presetPacks.map(pack => JSON.stringify(pack))
  const state = {
    page: 'settings', wizard: null,
    session: { publicCoverHash: 'a'.repeat(64), hasSession: false, sessionId: null, revision: 1, state: 'None', label: '', title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true, phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null, restartWarning: null, actions: [] },
    host: { isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: true, isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [], dictationPartial: '', dictationLevel: 0, dictationProcessing: false },
    setup: {
      modelId: is('none') ? '' : is('gone') ? 'x' : 'claude/opus', voiceId: is('none') ? '' : 'v0', autoRead: true, lightTheme: !is('dim'), zoom: 1.25, contextTokens: 1000000, busy: is('work'), discovering: false, status: '就绪', feedback: true, speechSpeed: 1,
      models: is('empty') ? [] : [['claude/opus', 'Claude Opus 5.5'], ['claude/sonnet', 'Claude Sonnet 5.5'], ['codex/sol', 'gpt-6.2-sol'], ['codex/luna', 'gpt-6-luna']].map(([id, label]) => ({ id, label, provider: '', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] })),
      voices: is('empty') ? [] : voices.map((label, k) => ({ id: `v${k}`, label })), microphones: ['系统默认', '桌面阵列麦克风'], dictationDevice: '桌面阵列麦克风', dictationMode: is('hold') ? 'PushToTalk' : 'Vad', dictationVadSilenceMs: 800, dictationAvailable: !is('bad'), micTesting: is('on') || is('quiet'), micLevel: is('quiet') ? 2 : 46,
      presets: packs, experienceJson: is('off') ? null : is('more') ? packs[1].replace('热闹', '周末下午那桌') : is('tuned') ? packs[0].replace('"brief"', '"detailed"') : packs[0],
      hostPrompt: '你是这张桌子的主持人。\n一次只说一件事，说完就停，把话留给玩家。\n没有人问，不解释规则。\n任何时候不透露还没公开的材料。\n'.repeat(is('more') ? 9 : 1), flowPrompt: '', canExportLogs: true, updateStatus: '1.4.2 +8a782306', mineruExecutable: is('more') ? 'D:/tools/mineru/Scripts/mineru.exe' : '',
      ownVoice: is('mine'), recordingVoice: is('rec'), voiceStep: is('rec1') ? '安静测底噪 0/15 秒　音量 -52 分贝　底噪 -54 分贝' : is('rec') ? '请朗读 9/15 秒　音量 -30 分贝　底噪 -50 分贝' : is('work') ? '百炼正在审核，第 3 次查询。' : is('fail') ? '声音太小，请靠近麦克风重录。' : is('mine') ? '复刻完成，已选中该音色。可点上方“试听”检查效果。' : '',
      diagnostics: is('idle') ? null : { checking: is('wait'), checkedAt: '1', ocr: good('可用', 210), models: good('连得上', 820), voices: good('4 个声音', 35),
        mineru: is('bad') ? { status: 'warn', errorCode: 'MINERU_MISSING', summary: '文档识别组件还没装好', detail: '装好以后重新检查', setupCommand: 'pip install mineru==4.0.1', elapsedMs: 9 } : good('可用', 460),
        dictation: is('fine') ? good('可用', 45) : { status: 'warn', errorCode: 'MISSING', summary: '听写模型没放进来', detail: '不装也能打字玩', folderPath: 'C:/x', missingItems: ['model.onnx', 'tokens.txt'], elapsedMs: 4 } },
    },
    tablet: is('empty') ? { running: false, summary: '', status: '', error: null, localUrl: '', joinedRoles: [] } : {
      running: true, summary: '', status: '', error: null, localUrl: '', joinedRoles: names, seats: names.map((name, k) => ({ roleId: name, name, image: art(`脸-${k}.webp`), joined: true, holding: false, device: '', deviceId: `d${k}`, admin: k === 0, online: true })),
      devices: names.map((roleName, k) => ({ id: `d${k}`, label: k === 3 ? '小米平板 6' : `iPad ${k + 1}`, roleName, admin: k === 0 || (is('more') && k === 3), online: !(is('more') && k === 3) })),
      roles: names.map((label, k) => ({ label, admin: k === 0, cards: is('more') ? [{ label: '手机相册', granted: k < 2 }, { label: '聊天记录', granted: false }] : [{ label: '手机', granted: false }] })),
      takeoverPin: { activePin: '482910', countdown: '02:55', statusText: '', isActive: is('more'), isLockedOut: is('bad'), remainingAttempts: 4 },
      firewall: is('bad') ? { state: 'BlockedOrMissing', statusText: '没找到端口 5188 的放行规则', hintText: '点一键放行，或者用管理员身份运行下面这条命令。', commandText: 'netsh advfirewall firewall add rule name="LocalDm Tablet (TCP 5188)" dir=in action=allow protocol=TCP localport=5188 profile=private,domain', isBusy: false, canConfigure: true } : { state: 'Ready', statusText: '', hintText: '', commandText: '', isBusy: false, canConfigure: false },
    },
  } as unknown as PcShellSnapshot
  useEffect(() => {
    const id = scene.slice(0, 3)
    document.querySelector<HTMLElement>(`[data-testid=settings-nav-${NAV[id]}]`)?.click()
    if (id === 'p48') setTimeout(() => document.getElementById('actual-model')?.click())
    if (id === 'p49') setTimeout(() => document.querySelector<HTMLElement>('[aria-label$=自己的声音]')?.click())
  }, [scene])
  return <ProductionSettings state={state} run={async () => true} onOpenQr={noop} onSelectEffort={noop} />
}
function Seats({ scene }: { scene: string }) {
  const is = (name: string) => scene.endsWith(name)
  const long = scene.startsWith('p56')
  const names = long ? ['Annie', 'Kelvin陌西', '双眼一闭，六亲不认', '备课汉墓'] : ['小野可可', '森田木果', '藤原子蛟', '酒井艺', '高木折浩', '高海敏']
  const seats: LobbySeat[] = names.map((name, k) => ({ id: name, name, face: is('bare') ? null : art(long ? `微人-${k}.webp` : `画-${k}.webp`),
    state: is('none') ? 'empty' : is('full') ? 'in' : k === (long ? 3 : 4) ? is('hold') ? 'holding' : 'empty' : 'in', admin: k === 0 && !is('pick'), offline: is('off') && k === 2 }))
  const qr = <QrCodeSvg value="http://192.168.1.20:5188" quietZone={0} />
  const sheet = scene.startsWith('p24')
  return <Lobby title={long ? '加个V呗' : '请将我深埋'} qr={is('shut') ? null : qr} code={is('shut') ? null : '0200'} onQr={noop} seats={seats} onAdmin={noop} needAdmin={is('pick')}
    note={is('err') ? { text: '主持模型没连上，去设置里换一个', warn: true } : undefined}
    start={{ label: long ? '开场说明' : '开场布置', disabled: is('err'), onDone: noop }} onShelf={noop} onSettings={noop} onWindow={noop}>
    {sheet && <PairSheet qr={is('lost') ? null : qr} code={is('lost') ? null : '0200'} copied={is('ok')} onCopy={noop} joined={{ here: is('ok') ? 6 : 5, all: 6 }} onClose={noop} onPin={noop} onDropPin={noop}
      firewall={is('ok') ? undefined : { title: '防火墙挡住了平板', text: '平板可能连不进来', onAllow: noop, onSettings: noop }} address="a" onAddress={noop}
      addresses={[{ url: 'a', kind: 'Wi-Fi', host: '192.168.1.20:5188', recommended: true }, { url: 'b', kind: '以太网', host: '10.0.0.8:5188', note: 'Realtek PCIe GbE' }, { url: 'c', kind: '虚拟网卡', host: '172.20.0.1:5188', note: 'vEthernet (WSL)' }]}
      pin={is('ok') ? { code: '482 910', left: '02:55' } : { code: null }} />}
  </Lobby>
}
function Preview() {
  const scene = new URLSearchParams(location.search).get('s') ?? 'p25'
  const [value, setValue] = useState(scene === 'many' ? '我想查办公室大门，还想知道那天晚上到底是谁最后一个离开的，另外把地图也给我看一眼。'.repeat(2) : '')
  if (/^(p0[3-6]|load)/.test(scene)) return <Shelf scene={scene} />
  if (/^(p0[789]|p1[0-5])/.test(scene)) return <Orig scene={scene} />
  if (/^p(1[6-9]|2[0-2])/.test(scene)) return <Bring scene={scene} />
  if (/^p4[1-9]/.test(scene)) return <Setup scene={scene} />
  if (scene === 'p23empty') return <NoBook onShelf={noop} onSettings={noop} onWindow={noop} />
  if (/^p(23|24|56)/.test(scene)) return <Seats scene={scene} />
  if (scene === 'p01') return <Boot progress={64} onWindow={noop} />
  if (scene === 'p01run') return <Boot tone="dim" />
  if (scene === 'p02') return <Boot error={FAIL} onWindow={noop} />
  if (scene.startsWith('p33')) return <PauseScreen art={scene === 'p33none' ? null : art('画-3.webp')} where="停在第一轮搜证，平板也都停了" clock={scene === 'p33' ? undefined : '23:40'} onResume={noop} onWindow={noop} />
  return <HostStage {...base(value, setValue)} {...SCENES[scene]} />
}
createRoot(document.getElementById('root')!).render(<Preview />)
