// 第三版界面的样张：用设计稿里的真实素材摆出各种情况，供截图和设计稿并排比对。
//   pnpm exec vite 后打开 /e2e/v3-preview.html?s=p25
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/styles.css'
import '../src/styles/design.generated.css'
import '../src/styles/global-widescreen.css'
import { HostStage, type HostStageProps } from '../src/v3/HostStage'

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
function Preview() {
  const scene = new URLSearchParams(location.search).get('s') ?? 'p25'
  const [value, setValue] = useState(scene === 'many' ? '我想查办公室大门，还想知道那天晚上到底是谁最后一个离开的，另外把地图也给我看一眼。'.repeat(2) : '')
  return <HostStage {...base(value, setValue)} {...SCENES[scene]} />
}
createRoot(document.getElementById('root')!).render(<Preview />)
