import React, { useEffect } from 'react';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import Animated, { interpolate, runOnJS, type SharedValue, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { GlassSurface } from '../components/GlassSurface';
import { bookLayers, bookPair } from '../data/bookLayout';
import { resolveImageSource } from '../data/fakeAssets';
import { pageImageSource } from '../data/pageImages';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';

function MovingPage({ page, current, count, opened, isRole, kind, width, height, centerWidth, centerHeight, sideOffset, progress }: {
  page: number; current: number; count: number; opened: number; isRole: boolean; kind: 'role' | 'handbook' | 'truth';
  width: number; height: number; centerWidth: number; centerHeight: number; sideOffset: number; progress: SharedValue<number>;
}) {
  const app = useAppState();
  const palette = useTheme();
  const delta = page - current;
  const pair = bookPair(current, count);
  const inPair = page === pair.left || page === pair.right;
  const left = page < (pair.right ?? count + 1);
  const bookWidth = width * 0.36;
  const wallScale = delta === 0 ? 1 : 0.78;
  const targetX = left ? -bookWidth : 0;
  const style = useAnimatedStyle(() => {
    const w = interpolate(progress.value, [0, 1], [centerWidth * wallScale, bookWidth]);
    const h = interpolate(progress.value, [0, 1], [centerHeight * wallScale, height * 0.75]);
    const wallLeft = delta * sideOffset - centerWidth * wallScale / 2;
    return {
      width: w, height: h,
      left: width / 2 + interpolate(progress.value, [0, 1], [wallLeft, targetX]),
      top: height / 2 + interpolate(progress.value, [0, 1], [-14 - centerHeight * wallScale / 2, -41 - height * 0.75 / 2]),
      opacity: interpolate(progress.value, [0, 1], [delta === 0 ? 1 : 0.5, inPair ? 1 : 0]),
    };
  });
  const source = resolveImageSource(pageImageSource(app, kind, page));
  return <Animated.View style={[styles.page, { backgroundColor: palette.deep }, style]}>
    {isRole && page > opened ? <View style={StyleSheet.absoluteFill} /> : <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" />}
  </Animated.View>;
}

export function BookTransition({ entering, page, count, opened, isRole, kind, width, height, centerWidth, centerHeight, sideOffset, onDone }: {
  entering: boolean; page: number; count: number; opened: number; isRole: boolean; kind: 'role' | 'handbook' | 'truth';
  width: number; height: number; centerWidth: number; centerHeight: number; sideOffset: number; onDone: () => void;
}) {
  const palette = useTheme();
  const progress = useSharedValue(entering ? 0 : 1);
  useEffect(() => { progress.value = withTiming(entering ? 1 : 0, { duration: 700, easing: MOTION.easeIos }, done => { if (done) runOnJS(onDone)(); }); }, [entering, onDone, progress]);
  const chrome = useAnimatedStyle(() => ({ opacity: progress.value }));
  const layers = bookLayers(page, count);
  const sheetW = width * 0.36;
  return <View style={[styles.stage, { width }]} pointerEvents="none">
    <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 20 }, chrome]}>
      {(['left', 'right'] as const).map(side => Array.from({ length: layers[side] }, (_, i) => <View key={`${side}${i}`} style={{ position: 'absolute', top: height / 2 - 41 - height * 0.375 + i * 0.5, height: height * 0.75 - i, width: 4, left: width / 2 + (side === 'left' ? -sheetW - 4 * (i + 1) : sheetW + 4 * i), backgroundColor: side === 'right' && isRole && page + i >= opened ? '#28151a' : palette.ink3 }} />))}
      <View style={{ position: 'absolute', left: width / 2 - sheetW * 0.04, top: height / 2 - 41 - height * 0.375, width: sheetW * 0.08, height: height * 0.75, backgroundColor: 'rgba(0,0,0,0.35)' }} />
      <View style={{ position: 'absolute', width: Math.min(width * 0.75, 600), alignSelf: 'center', top: height / 2 - 41 + height * 0.375 + 30 }}>
        <GlassSurface borderRadius={26} style={styles.bar}>{Array.from({ length: count }, (_, i) => <View key={i} style={{ width: i + 1 === page ? 20 : 10, height: i + 1 === page ? 20 : 10, borderRadius: 10, backgroundColor: isRole && i + 1 > opened ? 'transparent' : palette.brass, borderWidth: isRole && i + 1 > opened ? 1 : 0, borderColor: palette.ink3 }} />)}</GlassSurface>
      </View>
    </Animated.View>
    {[page - 1, page, page + 1].filter(n => n >= 1 && n <= count).map(n => <MovingPage key={n} page={n} current={page} count={count} opened={opened} isRole={isRole} kind={kind} width={width} height={height} centerWidth={centerWidth} centerHeight={centerHeight} sideOffset={sideOffset} progress={progress} />)}
  </View>;
}
const styles = StyleSheet.create({ stage: { flex: 1, position: 'relative' }, page: { position: 'absolute', borderRadius: 4, overflow: 'hidden' }, bar: { height: 52, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' } });
