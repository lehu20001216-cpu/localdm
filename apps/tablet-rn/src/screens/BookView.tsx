import React, { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { GlassSurface } from '../components/GlassSurface';
import { bookLayers, bookPair, limitBookPage, pageAtPosition } from '../data/bookLayout';
import { resolveImageSource } from '../data/fakeAssets';
import { pageImageSource } from '../data/pageImages';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';

export function BookView({ page, pageCount, opened, isRole, pageKind, width, height, setPage, onExit }: {
  page: number; pageCount: number; opened: number; isRole: boolean; pageKind: 'role' | 'handbook' | 'truth';
  width: number; height: number; setPage: (page: number) => void; onExit: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const [dragging, setDragging] = useState(false);
  const [barWidth, setBarWidth] = useState(1);
  const [leafPage, setLeafPage] = useState<number | null>(null);
  const previousPage = useRef(page);
  const leaf = useSharedValue(0);
  const shake = useSharedValue(0);
  useEffect(() => {
    if (bookPair(previousPage.current, pageCount).right !== bookPair(page, pageCount).right) {
      setLeafPage(previousPage.current);
      leaf.value = 0;
      leaf.value = withTiming(1, { duration: 320, easing: MOTION.easeIos });
    }
    previousPage.current = page;
  }, [page, pageCount, leaf]);
  const leafStyle = useAnimatedStyle(() => ({ opacity: leaf.value < 1 ? 1 : 0, transform: [{ perspective: 1600 }, { rotateY: `${-180 * leaf.value}deg` }] }));
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const pair = bookPair(page, pageCount);
  const layers = bookLayers(page, pageCount);
  const select = (requested: number) => {
    if (isRole && requested > opened) shake.value = withSequence(withTiming(-4, { duration: 80 }), withTiming(4, { duration: 120 }), withTiming(0, { duration: 80 }));
    setPage(limitBookPage(requested, opened, isRole));
  };
  const pinch = Gesture.Pinch().onEnd(e => { if (e.scale > 1.15) runOnJS(onExit)(); });
  const swipe = Gesture.Pan().activeOffsetX([-24, 24]).onEnd(e => {
    if (Math.abs(e.translationX) > 50) runOnJS(select)(Math.max(1, Math.min(pageCount, page + (e.translationX < 0 ? 2 : -2))));
  });
  const dots = Gesture.Pan().minDistance(0).onBegin(e => { runOnJS(setDragging)(true); runOnJS(select)(pageAtPosition(e.x - 18, barWidth - 36, pageCount)); }).onUpdate(e => runOnJS(select)(pageAtPosition(e.x - 18, barWidth - 36, pageCount))).onFinalize(() => runOnJS(setDragging)(false));
  const showPage = (n: number | null) => n === null ? null : n > opened && isRole ? <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.deep }]} /> : <Image source={resolveImageSource(pageImageSource(app, pageKind, n))} style={StyleSheet.absoluteFill} contentFit="cover" />;
  const sheetW = width * 0.36;
  return <GestureDetector gesture={Gesture.Simultaneous(pinch, swipe)}><Animated.View style={styles.root}>
    <View style={{ flexDirection: 'row', height: height * 0.75 }}>
      {([pair.left, pair.right] as const).map((n, index) => <View key={index} style={{ width: sheetW, height: '100%', borderWidth: n === page ? 2 : 0, borderColor: palette.brassHi, backgroundColor: palette.deep }}>
        {Array.from({ length: index === 0 ? layers.left : layers.right }, (_, i) => <View key={i} style={{ position: 'absolute', top: i * 0.5, bottom: i * 0.5, width: 4, left: index === 0 ? -4 * (i + 1) : undefined, right: index === 1 ? -4 * (i + 1) : undefined, backgroundColor: isRole && index === 1 && (n ?? pageCount) + i >= opened ? '#28151a' : palette.ink3 }} />)}
        {showPage(n)}
      </View>)}
      {leafPage !== null && <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: sheetW, width: sheetW, height: '100%', transformOrigin: 'left center', backgroundColor: palette.deep }, leafStyle]}>{showPage(leafPage)}</Animated.View>}
      <View pointerEvents="none" style={styles.spine} />
    </View>
    <GestureDetector gesture={dots}><Animated.View onLayout={e => setBarWidth(e.nativeEvent.layout.width)} style={{ width: Math.min(width * 0.75, 600), marginTop: 30 }}>
      <GlassSurface borderRadius={26} style={styles.bar}>
        {Array.from({ length: pageCount }, (_, i) => { const n = i + 1; const current = n === page; const next = isRole && n === opened + 1; const locked = isRole && n > opened + 1; return <Animated.View key={n} style={[{ width: current ? 20 : 10, height: current ? 20 : 10, borderRadius: 10, backgroundColor: locked ? 'transparent' : next ? '#9E2A2B' : palette.brass, borderWidth: locked ? 1 : 0, borderColor: palette.ink3 }, next && shakeStyle]} />; })}
      </GlassSurface>
      {dragging && <Text style={{ position: 'absolute', top: -35, left: (page - 1) / Math.max(1, pageCount - 1) * (barWidth - 36) + 8, color: palette.brassHi, fontSize: 22 }}>{page}</Text>}
    </Animated.View></GestureDetector>
  </Animated.View></GestureDetector>;
}
const styles = StyleSheet.create({ root: { flex: 1, alignItems: 'center', justifyContent: 'center' }, spine: { position: 'absolute', top: 0, bottom: 0, left: '48%', width: '4%', backgroundColor: 'rgba(0,0,0,0.35)' }, bar: { height: 52, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' } });
