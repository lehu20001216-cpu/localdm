import type { ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureLocalFonts } from '../../theme/loadFonts';
import Svg, { Path } from 'react-native-svg';
import type { FrameProps } from '../../v2/Frame';
import { V2Provider } from '../../v2/theme';
import { T } from '../kit';
import type { ContentBox } from '../pageFlip';
import type { Tone } from '../Reader';
import { ReaderPage, type ReaderLeaf } from '../ReaderPage';
import type { ExportProps, Note, PenColor, PenKind } from '../ReaderTools';
import { Settings } from '../Settings';
import { useV3 } from '../theme';

/**
 * 第三版样张：图从设计稿目录实时取，仓库里不放。?s= 选状态，和稿子编号对应：
 * t10 角色本、t11 没拆、t12 放大、t14 跳页、t15 拿笔写、t17 导出、t18 手册、t19 真相、t44 设置、t50 断线，
 * one 一页一页、missing 图没到、cover 封面、notes 便签、errata 勘误、none 一页都没有、big 很厚的本。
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
      <SafeAreaProvider>{ready && <V2Provider dark={query.get('day') !== '1'} glass="solid" reduced={query.get('still') === '1'} rail><Read /></V2Provider>}</SafeAreaProvider>
    </GestureHandlerRootView>
  );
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
