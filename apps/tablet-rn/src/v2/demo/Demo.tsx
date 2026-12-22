import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Text, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureLocalFonts } from '../../theme/loadFonts';
import { useAppReducedMotion } from '../../theme/motion';
import { CluesView } from '../CluesView';
import type { ClueImage, V2Clue } from '../ClueCard';
import type { FrameProps, V2Section } from '../Frame';
import { PickView, type PickRole, type PickViewProps } from '../../v3/Pick';
import { V2Provider } from '../theme';

/** 样例数据由本机设计目录提供，运行时才去取，仓库里不放剧本内容。 */
interface Sample {
  title: string;
  phase: { number: number; name: string };
  roles: { name: string; intro: string; face: string; art: string; page: string }[];
  clues: { id: string; group: string; order: number; ratio: number; hasBack: boolean; opened: boolean; front: string; back: string | null }[];
}
type Pick = 'pick' | 'takeover' | 'joined' | 'full' | 'error' | 'released' | 'offline' | 'noart' | 'preparing';
const base = process.env.EXPO_PUBLIC_V2_DEMO ?? '';
const query = Platform.OS === 'web' && typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const noop = () => {};
// 浏览器会把图片的拖动抢走，卡片就滑不动
if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('dragstart', e => e.preventDefault());

export default function Demo() {
  const [sample, setSample] = useState<Sample | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    Promise.all([fetch(`${base}/${query.get('data') ?? 'demo'}.json`).then(r => r.json() as Promise<Sample>), ensureLocalFonts()])
      .then(([data]) => setSample(data), e => setProblem(String(e)));
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {sample ? <Pages sample={sample} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ opacity: 0.6 }}>{problem ? `样例没取到：${problem}` : '正在取样例'}</Text></View>}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Pages({ sample }: { sample: Sample }) {
  const system = useColorScheme();
  const reduced = useAppReducedMotion();
  const [look, setLook] = useState<'dark' | 'light'>(query.get('theme') === 'light' || (!query.get('theme') && system === 'light') ? 'light' : 'dark');
  const [page, setPage] = useState<'pick' | 'clues'>(query.get('page') === 'clues' ? 'clues' : 'pick');
  // 稿子里没有设置页，这里用「设置」键切日夜
  const onSettings = useCallback(() => setLook(old => old === 'dark' ? 'light' : 'dark'), []);
  const [me, setMe] = useState(Number(query.get('me') ?? 0));
  return (
    <V2Provider dark={look === 'dark'} glass="regular" reduced={reduced}>
      {page === 'pick'
        ? <PickDemo sample={sample} me={me} setMe={setMe} onSettings={onSettings} onEnter={() => setPage('clues')} />
        : <CluesDemo sample={sample} me={me} onSettings={onSettings} onLeave={() => setPage('pick')} />}
    </V2Provider>
  );
}

const picture = (file: string | null): ImageSource | null => file ? { uri: `${base}/${encodeURI(file)}` } : null;

function PickDemo({ sample, me, setMe, onSettings, onEnter }: {
  sample: Sample; me: number; setMe: (n: number) => void; onSettings: () => void; onEnter: () => void;
}) {
  const state = (query.get('state') ?? 'pick') as Pick;
  const [phase, setPhase] = useState<PickViewProps['phase']>(state === 'joined' || state === 'full' || state === 'preparing' ? state : 'pick');
  const [error, setError] = useState(state === 'error' ? `「${sample.roles[me]?.name}」没选上，请再点一次` : '');
  const [released, setReleased] = useState(state === 'released' ? `已退回选角界面，${me + 1} 号座现可重新认领` : '');
  const [offline, setOffline] = useState(state === 'offline' ? '和电脑断开了' : '');
  const many = Number(query.get('roles') ?? 0);
  const roles = useMemo(() => {
    const list: PickRole[] = sample.roles.map((r, i) => ({
      id: String(i), name: r.name, intro: r.intro, face: state === 'noart' ? null : picture(r.face), art: state === 'noart' ? null : picture(r.art), page: picture(r.page),
      state: i === 1 ? (state === 'takeover' ? 'takeover' : 'taken') : 'free',
    }));
    return many > list.length ? Array.from({ length: many }, (_, i) => ({ ...list[i % list.length]!, id: String(i) })) : list;
  }, [sample, state, many]);
  useEffect(() => {
    if (phase !== 'claiming') return;
    const id = setTimeout(() => setPhase('joined'), 900);
    return () => clearTimeout(id);
  }, [phase]);
  return (
    <PickView title={sample.title} roles={roles} selectedId={String(me)} onSelect={id => setMe(Number(id))}
      phase={phase} joined={4} holdMs={850} onHoldStart={noop} onHoldCancel={noop}
      onClaim={() => setPhase('claiming')} onTakeover={() => setPhase('claiming')} onContinue={onEnter}
      error={error} onDismissError={() => setError('')} released={released} onPickAgain={() => setReleased('')}
      offline={offline} onRetry={() => setOffline('')} onChangePc={noop} onSeat={() => setPhase('pick')} onSettings={onSettings} />
  );
}

function CluesDemo({ sample, me, onSettings, onLeave }: { sample: Sample; me: number; onSettings: () => void; onLeave: () => void }) {
  const empty = query.get('empty') === '1';
  const [view, setView] = useState(() => new Map(sample.clues.map(x => [x.id, { showBack: x.opened && !x.hasBack, seen: x.opened, opened: x.opened }])));
  const files = useMemo(() => new Map(sample.clues.map(x => [x.id, x])), [sample]);
  const clues = useMemo<V2Clue[]>(() => empty ? [] : sample.clues.map(x => ({ ...x, backRatio: x.ratio, fresh: false, ...view.get(x.id)! })), [sample, view, empty]);
  const groups = useMemo(() => [...new Set(sample.clues.map(x => x.group))].map(key => ({ key, paused: false })), [sample]);
  const image = useCallback<ClueImage>((id, side) => picture(files.get(id)?.[side] ?? null), [files]);
  const change = useCallback((id: string, next: (old: { showBack: boolean; seen: boolean; opened: boolean }) => object) =>
    setView(old => new Map(old).set(id, { ...old.get(id)!, ...next(old.get(id)!) })), []);
  const [layout, setLayout] = useState<'fan' | 'grid'>(query.get('layout') === 'grid' ? 'grid' : 'fan');
  const [openId, setOpenId] = useState<string | null>(query.get('open'));
  const [section, setSection] = useState<V2Section>('cards');
  const opened = useRef(() => setOpenId(null)).current;
  const frame: Omit<FrameProps, 'section'> = {
    onSection: next => { setSection(next); if (next !== 'cards') onLeave(); }, fresh: section === 'cards' ? ['talk'] : [],
    seat: { name: sample.roles[me]!.name, avatar: picture(sample.roles[me]!.face), admin: true },
    onSeat: onLeave, onDevices: noop, phase: sample.phase, onPhase: noop,
    network: query.get('net') === 'offline' ? 'offline' : 'online', onReconnect: noop, onSettings,
  };
  return (
    <CluesView frame={frame} clues={clues} groups={groups} groupName={g => g} image={image}
      matches={(clue, q) => (clue.group + clue.order).includes(q.trim())} layout={layout} onLayout={setLayout}
      onFlip={id => change(id, old => ({ showBack: !old.showBack }))} onToggleSeen={id => change(id, old => ({ seen: !old.seen }))}
      onShown={id => change(id, () => ({ opened: true }))} onViewer={noop} scope="demo" openId={openId} onOpened={opened}
      toast={query.get('toast') === '1' ? '主持人发来 3 张线索' : null} />
  );
}
