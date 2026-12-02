import React, { useContext, useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolate,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { bookPair, type BookStageMetrics, computeBookStage } from '../data/bookLayout';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';
import { BookDotBarVisual, BookPageFace, BookStacksAndSpine } from './BookView';

function MorphPage({
  pageNum,
  current,
  pair,
  opened,
  isRole,
  kind,
  width,
  height,
  centerWidth,
  centerHeight,
  sideOffset,
  metrics,
  progress,
}: {
  pageNum: number;
  current: number;
  pair: { left: number | null; right: number | null };
  opened: number;
  isRole: boolean;
  kind: 'role' | 'handbook' | 'truth';
  width: number;
  height: number;
  centerWidth: number;
  centerHeight: number;
  sideOffset: number;
  metrics: BookStageMetrics;
  progress: SharedValue<number>;
}) {
  const app = useAppState();
  const palette = useTheme();
  const delta = pageNum - current;
  const wallScale = delta === 0 ? 1 : 0.78;
  const wallW = centerWidth * wallScale;
  const wallH = centerHeight * wallScale;
  const wallLeft = width / 2 + delta * sideOffset - wallW / 2;
  const wallTop = height / 2 - 14 - wallH / 2;

  const isLeft = pageNum === pair.left;
  const isRight = pageNum === pair.right;
  const inPair = isLeft || isRight;

  const targetLeft = isLeft
    ? metrics.leftX
    : isRight
      ? metrics.rightX
      : delta < 0
        ? metrics.leftX - 80 * metrics.scale
        : metrics.rightX + 80 * metrics.scale;
  const targetTop = metrics.top;
  const targetW = metrics.pageWidth;
  const targetH = metrics.pageHeight;

  const boxStyle = useAnimatedStyle(() => ({
    left: interpolate(progress.value, [0, 1], [wallLeft, targetLeft]),
    top: interpolate(progress.value, [0, 1], [wallTop, targetTop]),
    width: interpolate(progress.value, [0, 1], [wallW, targetW]),
    height: interpolate(progress.value, [0, 1], [wallH, targetH]),
    opacity: inPair
      ? delta === 0
        ? 1
        : interpolate(progress.value, [0, 1], [0.85, 1])
      : interpolate(progress.value, [0, 0.7, 1], [0.85, 0, 0]),
    zIndex: delta === 0 ? 30 : inPair ? 25 : 10,
  }));

  const sideDimStyle = useAnimatedStyle(() => ({
    opacity: delta === 0 ? 0 : interpolate(progress.value, [0, 0.85], [0.58, 0]),
  }));

  return (
    <Animated.View style={[styles.morphPage, boxStyle]}>
      <BookPageFace
        pageNum={pageNum}
        pageKind={kind}
        opened={opened}
        isRole={isRole}
        focused={false}
        side={isLeft ? 'left' : 'right'}
        scale={metrics.scale}
        app={app}
        palette={palette}
      />
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.wallSideDim, sideDimStyle]}
      />
    </Animated.View>
  );
}

/**
 * 墙面三页 <-> 桌面摊开书本的 700ms 无缝形变过渡（stacks/spine/dots 500ms 渐显/渐隐）。
 */
export function BookTransition({
  entering,
  page,
  count,
  opened,
  isRole,
  kind,
  width,
  height,
  centerWidth,
  centerHeight,
  sideOffset,
  onDone,
}: {
  entering: boolean;
  page: number;
  count: number;
  opened: number;
  isRole: boolean;
  kind: 'role' | 'handbook' | 'truth';
  width: number;
  height: number;
  centerWidth: number;
  centerHeight: number;
  sideOffset: number;
  onDone: () => void;
}) {
  const palette = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const topPad = insets.top > 0 ? insets.top : 24;
  const metrics = computeBookStage(width, height);
  const pair = bookPair(page, count);

  const progress = useSharedValue(entering ? 0 : 1);
  const chromeFade = useSharedValue(entering ? 0 : 1);

  useEffect(() => {
    chromeFade.value = withTiming(entering ? 1 : 0, {
      duration: 500,
      easing: MOTION.easeIos,
    });
    progress.value = withTiming(
      entering ? 1 : 0,
      { duration: 700, easing: MOTION.easeIos },
      (done) => {
        if (done) runOnJS(onDone)();
      },
    );
  }, [entering, onDone, progress, chromeFade]);

  const chromeStyle = useAnimatedStyle(() => ({
    opacity: chromeFade.value,
  }));

  const pagesToMorph = [page - 1, page, page + 1].filter((n) => n >= 1 && n <= count);

  return (
    <View style={[styles.stage, { width, height }]} pointerEvents="none">
      {/* 余页堆、中缝、底部页点条、右上「× 合上」随 500ms 淡入/淡出 */}
      <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 15 }, chromeStyle]}>
        <BookStacksAndSpine
          metrics={metrics}
          pair={pair}
          pageCount={count}
          opened={opened}
          isRole={isRole}
        />

        <View
          style={{
            position: 'absolute',
            left: metrics.barX,
            top: metrics.barTop,
            width: metrics.barWidth,
            height: metrics.barHeight,
            zIndex: 45,
          }}
        >
          <BookDotBarVisual
            metrics={metrics}
            page={page}
            pageCount={count}
            opened={opened}
            isRole={isRole}
            palette={palette}
          />
        </View>

        <View style={[styles.closeBtnWrap, { top: topPad + 16 }]}>
          <GlassSurface borderRadius={18} style={styles.closeBtnPill}>
            <Text style={[styles.closeBtnText, { color: palette.ink2 }]}>退出书页</Text>
          </GlassSurface>
        </View>
      </Animated.View>

      {/* 各页从墙面位形变落入对开位 */}
      {pagesToMorph.map((n) => (
        <MorphPage
          key={n}
          pageNum={n}
          current={page}
          pair={pair}
          opened={opened}
          isRole={isRole}
          kind={kind}
          width={width}
          height={height}
          centerWidth={centerWidth}
          centerHeight={centerHeight}
          sideOffset={sideOffset}
          metrics={metrics}
          progress={progress}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    flex: 1,
    position: 'relative',
  },
  morphPage: {
    position: 'absolute',
  },
  wallSideDim: {
    backgroundColor: '#000',
    borderRadius: 4,
  },
  closeBtnWrap: {
    position: 'absolute',
    right: 20,
    zIndex: 50,
  },
  closeBtnPill: {
    height: 36,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 0,
  },
});
