import { SPACE } from '../theme/design';
import React, { useContext, useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Extrapolation,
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
import { bookPairWithCover, type BookStageMetrics, computeBookStage } from '../data/bookLayout';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';
import { BookDotBarVisual, BookPageFace, BookStacksAndSpine } from './BookView';
import { timing } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';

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
  const wallTop = height / 2 - (width < height ? 30 : 24) - wallH / 2;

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
    left: inPair
      ? interpolate(progress.value, [0, 1], [wallLeft, targetLeft], Extrapolation.CLAMP)
      : wallLeft,
    top: inPair
      ? interpolate(progress.value, [0, 1], [wallTop, targetTop], Extrapolation.CLAMP)
      : wallTop,
    width: inPair
      ? interpolate(progress.value, [0, 1], [wallW, targetW], Extrapolation.CLAMP)
      : wallW,
    height: inPair
      ? interpolate(progress.value, [0, 1], [wallH, targetH], Extrapolation.CLAMP)
      : wallH,
    opacity: inPair
      ? delta === 0
        ? 1
        : interpolate(progress.value, [0, 1], [0.56, 1], Extrapolation.CLAMP)
      : interpolate(progress.value, [0, 0.74, 1], [0.56, 0, 0], Extrapolation.CLAMP),
    zIndex: delta === 0 ? 30 : inPair ? 25 : 10,
  }));

  const sideDimStyle = useAnimatedStyle(() => ({
    opacity: delta === 0
      ? 0
      : inPair
        ? interpolate(progress.value, [0, 0.8], [0.58, 0], Extrapolation.CLAMP)
        : 0.58,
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
        spineProgress={progress}
      />
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.wallSideDim, sideDimStyle]}
      />
    </Animated.View>
  );
}

/**
 * 墙面三页 <-> 桌面摊开书本的连续形变过渡（支持双指跟手或 680ms 落位；中缝在 84%~100% 显现）。
 */
export function BookTransition({
  entering,
  page,
  count,
  opened,
  isRole,
  kind,
  hasCover = false,
  showingCover = false,
  width,
  height,
  centerWidth,
  centerHeight,
  sideOffset,
  externalProgress,
  onDone,
}: {
  entering: boolean;
  page: number;
  count: number;
  opened: number;
  isRole: boolean;
  kind: 'role' | 'handbook' | 'truth';
  hasCover?: boolean;
  showingCover?: boolean;
  width: number;
  height: number;
  centerWidth: number;
  centerHeight: number;
  sideOffset: number;
  externalProgress?: SharedValue<number>;
  onDone: () => void;
}) {
  const palette = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const closeTop = Math.max(36, insets.top > 0 ? insets.top : 36);
  const metrics = computeBookStage(width, height, insets.top);
  const effectiveHasCover = Boolean(isRole && hasCover);
  const effectivePage = effectiveHasCover && showingCover ? 0 : page;
  const minMorphPage = effectiveHasCover ? 0 : 1;
  const pair = bookPairWithCover(effectivePage, count, effectiveHasCover);

  const internalProgress = useSharedValue(entering ? 0 : 1);
  const activeProgress = externalProgress ?? internalProgress;

  useEffect(() => {
    if (externalProgress) return;
    let active = true;
    const finishIfActive = () => {
      if (active) onDone();
    };
    internalProgress.value = entering ? 0 : 1;
    internalProgress.value = withTiming(
      entering ? 1 : 0,
      timing('common.deal'),
      () => {
        'worklet';
        runOnJS(finishIfActive)();
      },
    );
    return () => {
      active = false;
    };
  }, [entering, externalProgress, internalProgress, onDone]);

  const dimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(activeProgress.value, [0, 1], [0, 0.76], Extrapolation.CLAMP),
  }));

  const stacksStyle = useAnimatedStyle(() => ({
    opacity: interpolate(activeProgress.value, [0.8, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const dotBarStyle = useAnimatedStyle(() => ({
    opacity: interpolate(activeProgress.value, [0.82, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(activeProgress.value, [0.82, 1], [24, 0], Extrapolation.CLAMP) }],
  }));

  const exitBtnStyle = useAnimatedStyle(() => ({
    opacity: interpolate(activeProgress.value, [0.82, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(activeProgress.value, [0.82, 1], [-10, 0], Extrapolation.CLAMP) }],
  }));

  const pagesToMorph = [effectivePage - 1, effectivePage, effectivePage + 1].filter((n) => n >= minMorphPage && n <= count);

  return (
    <View style={[styles.stage, { width, height }]} pointerEvents="none">
      {/* 对开深色衬底 .dim */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: palette.deep, zIndex: 5 }, dimStyle]}
      />

      {/* 余页堆与中缝 */}
      <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 15 }, stacksStyle]}>
        <BookStacksAndSpine
          metrics={metrics}
          pair={pair}
          pageCount={count}
          opened={opened}
          isRole={isRole}
          hasCover={effectiveHasCover}
          spineProgress={activeProgress}
        />
      </Animated.View>

      {/* 各页从墙面位形变落入对开位 */}
      {pagesToMorph.map((n) => (
        <MorphPage
          key={n}
          pageNum={n}
          current={effectivePage}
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
          progress={activeProgress}
        />
      ))}

      {/* 底部页点条 */}
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: metrics.barX,
            top: metrics.barTop,
            width: metrics.barWidth,
            height: metrics.barHeight,
            zIndex: 45,
          },
          dotBarStyle,
        ]}
      >
        <BookDotBarVisual
          metrics={metrics}
          page={effectivePage}
          pageCount={count}
          opened={opened}
          isRole={isRole}
          hasCover={effectiveHasCover}
          palette={palette}
        />
      </Animated.View>

      {/* 右上「退出书页」按钮 */}
      <Animated.View style={[styles.closeBtnWrap, { top: closeTop }, exitBtnStyle]}>
        <GlassSurface borderRadius={20} style={styles.closeBtnPill}>
          <Text style={[styles.closeBtnText, { color: palette.ink2 }]}>退出书页</Text>
        </GlassSurface>
      </Animated.View>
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
    backgroundColor: APP_COLORS.black,
    borderRadius: 4,
  },
  closeBtnWrap: {
    position: 'absolute',
    right: 36,
    zIndex: 50,
  },
  closeBtnPill: {
    height: 40,
    paddingHorizontal: SPACE[4],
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
