import type { ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersonalTimelineStore } from '../../data/personalTimelineStore';
import { MiniGameLobby } from '../../features/minigames/lobby/MiniGameLobby';
import { getGameById } from '../../features/minigames/registry';
import type { GameId } from '../../features/minigames/types';
import { ensureLocalFonts } from '../../theme/loadFonts';
import Svg, { Path } from 'react-native-svg';
import type { FrameProps } from '../../v2/Frame';
import { V2Provider } from '../../v2/theme';
import { T } from '../kit';
import type { ContentBox } from '../pageFlip';
import type { Tone } from '../Reader';
import type { Clue } from '../clueLayout';
import { Clues } from '../Clues';
import { PickView, type PickRole, type PickViewProps } from '../Pick';
import { ReaderPage, type ReaderLeaf } from '../ReaderPage';
import type { ExportProps, Note, PenColor, PenKind } from '../ReaderTools';
import { Settings } from '../Settings';
import { Timeline, type TimelineProps } from '../Timeline';
import { useV3 } from '../theme';

/**
 * 第三版样张：图从设计稿目录实时取，仓库里不放。?s= 选状态，和稿子编号对应：
 * t10 角色本、t11 没拆、t12 放大、t14 跳页、t15 拿笔写、t17 导出、t18 手册、t19 真相、t44 设置、t50 断线，
 * one 一页一页、missing 图没到、cover 封面、notes 便签、errata 勘误、none 一页都没有、big 很厚的本。
 * 线索：t20、t21、t22、t23、t24、t25、t26、t55 换一本，clue-many 一组很多，clue-none 没有卡。
 * 时间线：t39、t40 写一格、line-none 刚开局、line-many 列多人多，打字、连格、挂线索都有。
 * 选角：t05、t06、t07、t54 换一本，pick-taken 有人了，pick-off 可接管，pick-back 被请回来，pick-many 人多，pick-bare 什么图都没有，pick-full 人齐了。
 * 小游戏：t48、t48-in 开本以后，t49 或 play-sudoku、play-minesweeper、play-match3、play-spider。
 * 另加 &tone=night 换纸色、&stage=failed 换导出状态、&day=1 亮灯。
 */
const base = process.env.EXPO_PUBLIC_V3_DEMO ?? '';
const query = Platform.OS === 'web' && typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const state = query.get('s') ?? 't10';
const noop = () => {};
if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('dragstart', e => e.preventDefault());

const file = (name: string): ImageSource => ({ uri: `${base}/${encodeURI(name)}.webp` });
const ROLE = ['封-0', '本0-0', '本0-1', '本0-2', '本0-3', '本0-4', '本1-0', '本1-1', '本1-2', '本1-3', '本1-4', '本2-0', '本2-1', '本2-2'];
const GUIDE = Array.from({ length: 10 }, (_, k) => `册-${k}`);
const RATIO = 515 / 729;
/** 样图没有清单，用一个和稿子放大倍数相当的框 */
const BOX: ContentBox = { x: 0.069, y: 0.069, width: 0.862, height: 0.862 };
const TRUTH = Array.from({ length: 6 }, (_, k) => `真-${k}`);

export default function Demo() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void ensureLocalFonts().finally(() => setReady(true)); }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>{ready && <V2Provider dark={query.get('day') !== '1'} glass="solid" reduced={query.get('still') === '1'} rail>{/^(t0[567]|t54|pick)/.test(state) ? <Pick /> : /^(t2[0-6]|t55|clue)/.test(state) ? <Look /> : /^(t39|t40|line)/.test(state) ? <Line /> : /^(t48|t49|play)/.test(state) ? <Play /> : <Read />}</V2Provider>}</SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Play() {
  if (state.startsWith('t48')) return <MiniGameLobby roomId="demo" inGame={state === 't48-in'} unreadTalk={state === 't48-in' ? 3 : 0} isGameTripped={id => query.get('off') === id} onSelectGame={noop} onClose={noop} />;
  const Game = getGameById((state === 't49' ? 'sudoku' : state.slice(5)) as GameId)!.Component;
  return <Game roomId="demo" paused={false} elapsedMs={258_000} initialState={null} onSaveState={noop} onResetSavedState={async () => {}} onResetTimer={noop}
    onExitToLobby={noop} onReturnToMain={noop} onReportFatalError={e => { throw e; }} />;
}

const kind = state === 't18' || state === 'errata' ? 'manual' : state === 't19' ? 'truth' : 'role';
const NAMES = kind === 'manual' ? GUIDE : kind === 'truth' ? TRUTH : ROLE;
const LEAVES: ReaderLeaf[] = state === 'none' ? [] : Array.from({ length: state === 'big' ? 160 : NAMES.length }, (_, i) => ({
  num: kind === 'role' ? i : i + 1, source: state === 'missing' && i === 6 ? null : file(NAMES[i % NAMES.length]!),
  box: kind === 'role' && i > 0 ? BOX : null, text: `样张第 ${i} 页的字`, missing: state === 'missing' && i === 5,
}));
if (state === 'errata') LEAVES.push({ num: LEAVES.length + 1, source: null, errata: { title: '第二环的时间', text: '这里是一段样张文字，用来看勘误排成一页时的字号和行距。'.repeat(6) } });

function Read() {
  const { tall } = useV3();
  const [index, setIndex] = useState(state === 'cover' ? 0 : state === 'errata' ? 9 : kind !== 'role' ? 3 : state === 'big' ? 90 : 5);
  const [opened, setOpened] = useState(['t11', 't14'].includes(state) ? 5 : state === 'big' ? 100 : 999);
  const [jump, setJump] = useState(['t14', 'big'].includes(state));
  const [two, setTwo] = useState(!tall && state !== 'one');
  const [tone, setTone] = useState((query.get('tone') ?? 'soft') as Tone);
  const [trim, setTrim] = useState(true);
  const [settings, setSettings] = useState(state === 't44');
  const [pen, setPen] = useState(state === 't15');
  const [penKind, setPenKind] = useState<PenKind>('pen');
  const [color, setColor] = useState<PenColor>('red');
  const [width, setWidth] = useState(0.45);
  const [finger, setFinger] = useState(false);
  const [marks, setMarks] = useState<readonly number[]>([3]);
  const [notes, setNotes] = useState<readonly Note[]>(state === 'notes' ? [{ id: 'a', num: 5, text: '这一句和另一张对不上', phase: '搜证' }, { id: 'b', num: 2, text: '回头问一下' }] : []);
  const [draft, setDraft] = useState('');
  const [exporting, setExporting] = useState(state === 't17');
  const [stage, setStage] = useState((query.get('stage') ?? 'pick') as ExportProps['stage']);
  const inked = [4, 6];
  const frame: Omit<FrameProps, 'section'> = {
    onSection: noop, fresh: ['talk'], truth: { viewing: kind === 'truth', only: false, onView: noop }, seat: { name: '小野', avatar: file('脸-0'), admin: query.get('admin') === '1' },
    onSeat: noop, onDevices: noop, phase: { number: 2, name: '第一轮搜证' }, onPhase: noop, time: kind === 'role' && <T song bold size={22}>23:40</T>,
    network: state === 't50' ? 'offline' : 'online', onReconnect: noop, onChangePc: noop, onSettings: () => setSettings(true),
  };
  return (
    <ReaderPage kind={kind} frame={frame} ratio={RATIO} index={index} onIndex={setIndex} two={two} trim={trim} tone={tone}
      leaves={LEAVES.map(l => ({ ...l, bookmarked: marks.includes(l.num), annotated: inked.includes(l.num) }))}
      opened={opened} onOpen={setOpened} stop={kind === 'role' ? { num: 12, onOpenAll: () => setOpened(12) } : null}
      ink={{ still: num => inked.includes(num) && (
        <Svg width="100%" height="100%" viewBox="0 0 100 141.4" preserveAspectRatio="none">
          <Path d="M24 60C38 52 70 52 76 60S62 78 44 74S20 66 26 59" fill="none" stroke="#a8352a" strokeWidth={0.7} />
        </Svg>
      ) }}
      pen={{ on: pen, onToggle: () => setPen(!pen), system: query.get('system') === '1', kind: penKind, onKind: setPenKind, color, onColor: setColor, width, onWidth: setWidth, undo: noop, clear: { num: 5, onClear: noop }, finger, onFinger: setFinger }}
      jump={{ open: jump, onOpen: setJump }} chapters={kind === 'role' ? [{ title: '序章', startPage: 1 }, { title: '上篇', startPage: 6 }] : []}
      onBookmark={num => setMarks(marks.includes(num) ? marks.filter(x => x !== num) : [...marks, num])}
      notes={{ notes, num: 5, draft, onDraft: setDraft, onAdd: (text, num) => { setNotes([...notes, { id: String(notes.length), num, text }]); setDraft(''); }, onRemove: id => setNotes(notes.filter(n => n.id !== id)) }}
      flash={state === 'flash' ? { num: 5, tick: 1 } : null}
      capture={{ actions: [{ key: 'note', label: '记成便签' }, { key: 'paste-shared', label: '贴到大家的黑板' }, { key: 'paste-mine', label: '贴到我的黑板' }, { key: 'ask-host', label: '问主持人' }, { key: 'ask-host-whisper', label: '私下问' }, { key: 'copy', label: '复制' }], onAction: async (key, num, rect) => { console.log('capture', key, num, JSON.stringify(rect)); return true; } }}
      exporting={kind === 'role' ? { visible: exporting, onOpen: () => setExporting(true), onClose: () => setExporting(false), stage, cover: file('封-0'), roleName: '小野', total: 13, opened: Math.min(13, opened), progress: 42, onExport: () => setStage('generating'), onShare: noop, onRetry: noop } : null}
      tip={query.get('tip')}
      overlay={<Settings visible={settings} onClose={() => setSettings(false)} tone={tone} onTone={setTone} two={two} onTwo={setTwo} turn="book" onTurn={noop} tapToFlip={false} onTapToFlip={noop}
        trim={trim} onTrim={setTrim} finger={finger} onFinger={setFinger} motion={{ on: true, onChange: noop }} theme="night" onTheme={noop} glass="regular" onGlass={noop}
        offline={{ text: '412 MB', onCheck: noop, onClear: noop }} wallpaper={{ uri: null, onPick: noop, onReset: noop }} records={{ onList: noop, onData: noop }} onPlay={noop} reset={{ onReset: noop }} />} />
  );
}

// ---------- 线索 ----------
const GROUPS: readonly (readonly [string, string, number])[] = [['c5', '案发现场', 7], ['c4', '校园走访', 6], ['c2', '第二幕人物', 6], ['c9', '场景示意图', 1], ['c0', '第一幕人物', 6], ['c1', '警方卷宗', 9], ['c3', '有毒物质', 3], ['c6', '电脑深入', 3], ['c7', '初步调查', 6], ['c8', '深入勘察', 10], ['c13', '手机解锁后', 6], ['c10', '双面的', 2]];
const PEOPLE = ['小野', '森田', '藤原', '酒井', '高木', '高海'].map((name, i) => ({ name, face: file(`脸-${i}`) }));
const other = state === 't55';
const owner = (i: number) => ({ id: String(i), ...(other ? { name: ['甲', '乙', '丙', '丁', '戊', '己'][i]!, face: file(`瑾人-${i}`) } : PEOPLE[i]!), mine: i === (other ? 3 : 0) });
const CLUES: Clue[] = state === 'clue-none' ? [] : other
  ? Array.from({ length: 12 }, (_, k) => ({ id: `瑾卡-${k}`, group: '记忆', order: k + 1, ratio: 1.516, backRatio: 1.516, hasBack: true, showBack: false, opened: false, seen: false, fresh: false, owner: owner([4, 1, 4, 1, 4, 1, 4, 1, 3, 0, 3, 0][k]!) }))
  : GROUPS.flatMap(([key, , count], g) => Array.from({ length: state === 'clue-many' && g === 0 ? 34 : count }, (_, k) => ({
    id: `${key}-${k % count}${k >= count ? `x${k}` : ''}`, group: key, order: k + 1, ratio: 0.71, backRatio: 0.71, hasBack: key === 'c10',
    showBack: key !== 'c10' && !(key === 'c5' && k === 4) && !(key === 'c13' && k > 0), opened: key !== 'c5' || k !== 4, seen: key === 'c5' && k === 1, fresh: (key === 'c4' || key === 'c9') && k === 0,
    bookmarked: key === 'c5' && k === 0, owner: key === 'c13' ? owner(k) : null,
  })));

function Look() {
  const [clues, setClues] = useState(CLUES);
  const [layout, setLayout] = useState<'fan' | 'grid'>(['t21', 't55'].includes(state) ? 'grid' : 'fan');
  const [openId, setOpenId] = useState(['t23', 't24', 't25'].includes(state) ? 'c5-0' : null);
  const [notes, setNotes] = useState<string[]>([]);
  const patch = (id: string, f: (clue: Clue) => Partial<Clue>) => setClues(list => list.map(x => (x.id === id ? { ...x, ...f(x) } : x)));
  const [image] = useState(() => (id: string, side: 'front' | 'back') => (query.get('broken') === '1' ? file('没有') : file(other ? id : `${id.split('x')[0]}-${side === 'back' ? 'b' : 'f'}`)));
  const [matches] = useState(() => (clue: Clue, text: string) => ['c5-0', 'c5-1', 'c8-2', 'c7-0'].includes(clue.id) && '办公室'.includes(text));
  const [shown] = useState(() => (id: string) => patch(id, () => ({ opened: true, fresh: false })));
  const [opened] = useState(() => () => setOpenId(null));
  const frame: Omit<FrameProps, 'section'> = {
    onSection: noop, fresh: ['talk'], seat: { name: '小野', avatar: file(other ? '瑾人-3' : '脸-0'), admin: false }, onSeat: noop, onDevices: noop,
    phase: { number: 2, name: '第一轮搜证，你还能查三次' }, onPhase: noop, network: 'online', onReconnect: noop, onSettings: noop,
  };
  return (
    <Clues frame={frame} clues={clues} groups={other ? [{ key: '记忆', paused: false }] : [...GROUPS.map(([key]) => ({ key, paused: false })), { key: '还没到的', paused: true }]}
      groupName={key => GROUPS.find(g => g[0] === key)?.[1] ?? key} image={image} matches={matches} people={PEOPLE} layout={layout} onLayout={setLayout}
      onFlip={id => patch(id, x => ({ showBack: !x.showBack }))} onShown={shown} onSeen={id => patch(id, x => ({ seen: !x.seen }))} onBookmark={id => patch(id, x => ({ bookmarked: !x.bookmarked }))}
      openId={openId} onOpened={opened} tip={query.get('tip')}
      actions={{
        rows: () => [{ key: 'all', label: '给大家看', icon: 'talk', onPress: noop }, { key: 'board', label: '贴到黑板', icon: 'note', onPress: noop }, { key: 'line', label: '放进时间线', icon: 'line', onPress: noop }],
        share: { people: PEOPLE.slice(1).map(x => ({ key: x.name, ...x })), send: async (_, name) => ({ ok: true, message: `已经给${name}了` }) },
        records: () => [{ key: 'a', who: PEOPLE[2]!, text: '我想查办公室大门。', from: '对话', onPress: noop }, { key: 'b', who: PEOPLE[5]!, text: '门锁没坏，是从里面开的吧。', from: '对话', onPress: noop }, ...notes.map((text, i) => ({ key: `n${i}`, who: PEOPLE[0]!, text, from: '我的笔记' }))],
        onNote: (_, text) => { setNotes([...notes, text]); return true; },
      }} />
  );
}

// ---------- 选角 ----------
function Pick() {
  const old = state === 't54', many = state === 'pick-many', bare = state === 'pick-bare';
  const names = old ? ['吴秉国', '李千月', '琼花', '璃烟', '耿先生', '莲芬'] : many ? [...NAMES6, '双眼一闭六亲不认', '备课', '陌西', '安妮'] : NAMES6;
  const [me, setMe] = useState(state === 't06' ? '1' : old ? '3' : state === 'pick-taken' ? '2' : '0');
  const [phase, setPhase] = useState<PickViewProps['phase']>(state === 't07' ? 'joined' : state === 'pick-full' ? 'full' : 'pick');
  const [released, setReleased] = useState(state === 'pick-back' ? '管理员请你重新选一个角色' : undefined);
  const roles: PickRole[] = names.map((name, i) => ({
    id: String(i), name, intro: old || bare ? '' : many ? '午夜教学楼走廊中的六位苏醒者之一，醒来的时候什么都不记得。'.repeat(3) : '午夜教学楼走廊中的六位苏醒者之一。',
    face: bare ? null : file(old ? `瑾人-${i}` : `脸-${i % 6}`), art: old || bare ? null : file(`画-${i % 6}`), page: bare ? null : file(old ? `瑾人-${i}` : `封-${i % 6}`),
    state: phase === 'pick' && !old && state !== 'pick-off' && (i === 2 || i === 3) ? 'taken' : state === 'pick-off' && i === 0 ? 'takeover' : 'free', owner: '小林的平板（12 秒前在线）\n约 33 秒后可接管',
  }));
  return <PickView title="请将我深埋" roles={roles} selectedId={me} onSelect={setMe} phase={phase} joined={4} admins={phase === 'pick' ? undefined : '管理员：小野可可'} holdMs={900} onHoldStart={noop} onHoldCancel={noop}
    onClaim={() => { setPhase('claiming'); setTimeout(() => setPhase('joined'), 900); }} onTakeover={() => setPhase('joined')} onContinue={noop} error={query.get('error') ?? undefined} onDismissError={noop}
    released={released} onPickAgain={() => setReleased(undefined)} offline={query.get('off') ? '电脑没回应' : undefined} onRetry={noop} onChangePc={noop} onSeat={noop} onSettings={noop} />;
}

// ---------- 时间线 ----------
const NAMES6 = ['小野可可', '森田木果', '藤原子蛟', '酒井艺', '高木折浩', '高海敏'];
const CAST = NAMES6.map((name, i) => ({ id: `r${i}`, name, face: file(`脸-${i}`) }));
const TEXTS = [['在画室收拾画具', '', '和木果一起在走廊', '听见棋盘响'], ['', '在办公室外等人', '和可可一起在走廊', ''], ['', '说自己在宿舍', '', '第一个醒'], ['二楼实验室', '', '没人看见', ''], ['', '去还钥匙', '', '说没去过二楼'], ['', '', '走廊尽头', '']];
/** 样张里的手写是照着字形随手画的几笔，只看粗细和位置 */
const scribble = (seed: number, n: number) => Array.from({ length: n }, (_, k) => ({
  color: '#f4f1e6', width: 2.6, highlighter: false,
  points: Array.from({ length: 9 }, (_, i) => ({ x: 22 + k * 24 + i * 2, y: 32 + Math.sin(i * 1.3 + seed + k * 2) * 9 })),
}));
const line = new PersonalTimelineStore();
const lineReady = (async () => {
  await line.bind('demo', 'r0', Date.now());
  if (state === 'line-none') return;
  const ticks = [...['傍晚', '十点二十', '零点半', '醒来后'], ...(state === 'line-many' ? Array.from({ length: 8 }, (_, i) => `第二天 ${i + 7} 点`) : [])].map(label => line.insertTick({ label }).id);
  CAST.slice(1).forEach(x => line.addRoleLane(x.id, x.name));
  if (state === 'line-many') ['死者', '门卫', '送货的人'].forEach(x => line.addCustomLane(x));
  const lanes = line.getVisibleLanes();
  TEXTS.forEach((row, i) => row.forEach((text, j) => {
    if (!text) return;
    if (query.get('ink') === '1' && (i + j) % 2) scribble(i + j, 5).forEach(s => line.addCellStroke(lanes[i]!.id, ticks[j]!, s));
    else line.addEvent({ laneIds: [lanes[i]!.id], startTickId: ticks[j]!, text });
  }));
  if (state === 'line-many') {
    line.addEvent({ laneIds: [lanes[1]!.id, lanes[4]!.id], startTickId: ticks[1]!, endTickId: ticks[3]!, text: '一直在一起，中间去过一次洗手间，回来的时候灯已经关了，谁也没看见是谁关的' });
    line.addEvent({ kind: 'card', cardId: 'c5-1', laneIds: [lanes[2]!.id], startTickId: ticks[1]!, sourceLabel: '案发现场' });
    line.addEvent({ kind: 'card', cardId: '没了', laneIds: [lanes[5]!.id], startTickId: ticks[0]! });
    line.extendCellSpan(lanes[3]!.id, ticks[1]!);
    scribble(3, 14).forEach(s => line.addCellStroke(lanes[3]!.id, ticks[1]!, s));
  }
})();

function Line() {
  const [ready, setReady] = useState(false);
  const [clip, setClip] = useState<TimelineProps['clip']>(null);
  const [tip, setTip] = useState(query.get('tip'));
  useEffect(() => { void lineReady.then(() => setReady(true)); }, []);
  if (!ready) return null;
  return (
    <Timeline store={line} people={CAST} clues={CLUES} image={demoImage} groupName={demoGroup} clip={clip} tip={tip}
      frame={{ onSection: noop, fresh: ['talk'], seat: { name: '小野', avatar: file('脸-0'), admin: false }, onSeat: noop, onDevices: noop,
        phase: { number: 2, name: '第一轮搜证，你还能查三次' }, onPhase: noop, network: 'online', onReconnect: noop, onSettings: noop }}
      onCopy={x => setClip({ kind: x.kind, text: x.text, cardId: x.cardId, sourceLabel: x.label, sourcePage: x.page ?? 0, sourceRoleId: x.roleId ?? null })}
      onBoard={b => { console.log('board', b.summaryText); setTip('贴上去了'); }} onSource={noop} onPerson={noop} />
  );
}
const demoImage = (id: string, side: 'front' | 'back') => file(`${id.split('x')[0]}-${side === 'back' ? 'b' : 'f'}`);
const demoGroup = (key: string) => GROUPS.find(g => g[0] === key)?.[1] ?? key;
