import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureLocalFonts } from '../../theme/loadFonts';
import { IconButton, T } from '../kit';
import type { ContentBox } from '../pageFlip';
import { Book, Paper, Seal, SealOff, Zoom } from '../Reader';
import { Shell, type ShellProps } from '../Shell';
import { pageSize, useV3, V3Provider } from '../theme';

/**
 * 第三版样张：图从设计稿目录实时取，仓库里不放。?s= 选状态，和稿子编号对应：
 * t10 角色本、t11 没拆、t12 放大、t13 正在拆、t18 手册、t50 断线、one 一页一页、missing 图没到、cover 封面。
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
const SUBS = [{ key: 'role', label: '角色本' }, { key: 'guide', label: '手册' }, { key: 'truth', label: '真相' }] as const;

export default function Demo() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void ensureLocalFonts().finally(() => setReady(true)); }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>{ready && <V3Provider dim reduced={query.get('still') === '1'}><Read /></V3Provider>}</SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Read() {
  const { tall, main } = useV3();
  const guide = state === 't18';
  const pages = guide ? GUIDE : ROLE;
  const [index, setIndex] = useState(state === 'cover' ? 0 : guide ? 3 : state === 'many' ? 9 : 5);
  const [opened, setOpened] = useState(state === 't11' || state === 't13' ? 6 : pages.length);
  const [peel, setPeel] = useState(state === 't13');
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(state === 't12' ? { x: 0.5, y: 0.38 } : null);
  const two = !tall && state !== 'one';
  const paper = useCallback((i: number, size: { width: number; height: number }, full?: boolean) => (
    <Paper source={state === 'missing' && i === 6 ? null : file(pages[i]!)} ratio={RATIO} box={guide || i === 0 ? null : BOX} full={full} {...size} />
  ), [guide, pages]);
  const seal = (i: number, size: { width: number; height: number }) => (
    <Seal pageNumber={i} {...size} onOpen={() => { setOpened(i + 1); setPeel(true); }} toStop={{ pageNumber: 12, onOpen: () => { setOpened(13); setPeel(true); } }} />
  );
  const size = pageSize(main, two, RATIO);
  const shell: Omit<ShellProps<'role' | 'guide' | 'truth'>, 'children'> = {
    tab: 'read', onTab: noop, fresh: ['say'], seat: { name: '小野', face: file('脸-0') }, onSeat: noop, onMic: noop,
    now: { text: opened <= index + 1 ? `读到第 ${opened - 1} 页` : '读到第 14 页停下', time: <T song bold size={22}>23:40</T>, onPress: noop },
    offline: state === 't50' ? { text: '和电脑断开了', onReconnect: noop, onChangePc: noop } : null,
    subs: SUBS, sub: guide ? 'guide' : 'role', onSub: noop, bare: !!zoom,
    tools: <><IconButton icon="grid" label="跳页" /><IconButton icon="pen" label="笔" />{tall ? <IconButton icon="more" label="更多" /> : <IconButton icon="share" label="导出" />}</>,
  };
  return (
    <Shell {...shell}>
      {zoom
        ? <Zoom index={index} count={opened} ratio={RATIO} from={zoom} onTurn={setIndex} onExit={() => setZoom(null)}
            renderPage={(i, s) => paper(i, s, true)} renderThumb={paper}
            tools={[{ icon: 'pen', label: '笔', onPress: noop }, { icon: 'crop', label: '截取这一段', onPress: noop }]} />
        : <Book count={pages.length} index={index} onIndex={setIndex} two={two} ratio={RATIO} last={Math.min(opened, pages.length - 1)}
            onZoom={(i, x, y) => { if (i < opened) { setIndex(i); setZoom({ x, y }); } }}
            renderPage={(i, s) => i < opened ? paper(i, s) : i === opened ? seal(i, s) : <View style={[s, { backgroundColor: '#e4e6df' }]} />}
            live={() => peel && (
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { left: two ? size.width : 0 }]}>
                <SealOff {...size} onEnd={() => setPeel(false)}>{seal(6, size)}</SealOff>
              </View>
            )} />}
    </Shell>
  );
}
