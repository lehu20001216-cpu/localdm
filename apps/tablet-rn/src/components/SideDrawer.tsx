import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useAppState } from '../data/AppStateContext';
import { setDrawerTab, shouldDismissDrawerSwipe, toggleDrawerTab, type DrawerTab } from '../data/drawerTab';
import { useTheme } from '../theme/ThemeContext';
import { FONT, MOTION } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { NotebookPanel } from './NotebookPanel';
import { ScratchpadPanel } from './ScratchpadPanel';
import { SegmentedControl } from './SegmentedControl';
import { APP_MOTION } from '../theme/appMotion';
import { alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

export { setDrawerTab, shouldDismissDrawerSwipe, toggleDrawerTab, type DrawerTab };

const STYLUS_POINTER_TYPE =
  (PointerType as unknown as { STYLUS?: number } | undefined)?.STYLUS ?? 1;

const TABS: { value: DrawerTab; label: string }[] = [
  { value: 'note', label: '笔记' },
  { value: 'draft', label: '草稿' },
];

/**
 * 右侧浮起玻璃抽屉（t4s2 草稿 / t4s3 笔记）：
 * - 草稿默认 390px（顶部含「手写专用」提示胶囊），笔记默认 416px
 * - 左侧抓取条支持 330..580px 无级拖拽（竖屏自动限制在 winW - 48 内）
 */
export function SideDrawer({ reserve }: { reserve: SharedValue<number> }) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const isCompactDrawer = winW < 960;
  const portraitTop = (insets.top > 0 ? insets.top + 14 : winW < 900 ? 32 : 36) + 50;

  const open = Boolean(app.readerNotes.notebookVisible || app.scratchPanelOpen);
  const lastTab = useRef<DrawerTab>('note');
  const tab: DrawerTab = app.readerNotes.notebookVisible
    ? 'note'
    : app.scratchPanelOpen
      ? 'draft'
      : lastTab.current;
  if (open) lastTab.current = tab;

  const maxAllowedW = winW < 960 ? Math.max(300, winW - 48) : 580;
  const minAllowedW = winW < 960 ? 280 : 330;

  const [draggedWidthPx, setDraggedWidthPx] = useState<number | null>(null);

  const defaultTabW = tab === 'note' ? 416 : 390;
  const fractionModified = Math.abs(app.scratchPanelFraction - 1 / 3) > 0.004;
  const resolvedWidthPx = Math.max(
    minAllowedW,
    Math.min(
      maxAllowedW,
      draggedWidthPx !== null
        ? draggedWidthPx
        : fractionModified
          ? Math.round(winW * app.scratchPanelFraction)
          : defaultTabW,
    ),
  );

  const widthSV = useSharedValue(resolvedWidthPx);
  const startW = useSharedValue(resolvedWidthPx);
  const dragging = useSharedValue(0);
  const offset = useSharedValue(open ? 0 : resolvedWidthPx + 48);
  const swipeCloseX = useSharedValue(0);

  useEffect(() => {
    if (dragging.value === 0) {
      widthSV.value = resolvedWidthPx;
    }
  }, [resolvedWidthPx, widthSV, dragging]);

  useEffect(() => {
    if (open) {
      swipeCloseX.value = 0;
      offset.value = withSpring(0, MOTION.bounceSpring);
      reserve.value = resolvedWidthPx;
    } else {
      offset.value = withTiming(widthSV.value + 48, APP_MOTION.drawerSettle);
      reserve.value = 0;
    }
  }, [open, resolvedWidthPx, offset, reserve, widthSV, swipeCloseX]);

  const closeDrawer = useCallback(() => {
    setDrawerTab(app, null);
  }, [app]);

  const commitDragWidth = useCallback(
    (w: number, finalize: boolean) => {
      const clamped = Math.max(minAllowedW, Math.min(maxAllowedW, Math.round(w)));
      setDraggedWidthPx(clamped);
      reserve.value = open ? clamped : 0;
      if (finalize) {
        app.setScratchPanelFraction(clamped / Math.max(1, winW));
        app.saveScratchPanelFraction();
      }
    },
    [app, maxAllowedW, minAllowedW, open, reserve, winW],
  );

  const pan = Gesture.Pan()
    .activeOffsetX([-3, 3])
    .onStart(() => {
      'worklet';
      startW.value = widthSV.value;
      dragging.value = 1;
    })
    .onUpdate((e) => {
      'worklet';
      const next = Math.max(minAllowedW, Math.min(maxAllowedW, startW.value - e.translationX));
      widthSV.value = next;
      runOnJS(commitDragWidth)(next, false);
    })
    .onEnd((e) => {
      'worklet';
      const finalW = Math.max(minAllowedW, Math.min(maxAllowedW, startW.value - e.translationX));
      widthSV.value = finalW;
      dragging.value = 0;
      runOnJS(commitDragWidth)(finalW, true);
    });

  const closePan = Gesture.Pan()
    .activeOffsetX(18)
    .failOffsetY([-14, 14])
    .onTouchesDown((e, stateManager) => {
      'worklet';
      const touch = e.allTouches[0] as unknown as { pointerType?: number } | undefined;
      const ptrType = touch?.pointerType ?? (e as unknown as { pointerType?: number }).pointerType;
      if (ptrType === STYLUS_POINTER_TYPE) {
        stateManager.fail();
      }
    })
    .onUpdate((e) => {
      'worklet';
      swipeCloseX.value = Math.max(0, e.translationX);
    })
    .onEnd((e) => {
      'worklet';
      if (shouldDismissDrawerSwipe(e.translationX, e.velocityX, widthSV.value)) {
        swipeCloseX.value = withTiming(
          widthSV.value + 48,
          APP_MOTION.drawerSettle,
          (finished) => {
            if (finished) runOnJS(closeDrawer)();
          },
        );
        return;
      }
      swipeCloseX.value = withSpring(0, MOTION.springConfig);
    })
    .onFinalize((_e, success) => {
      'worklet';
      if (!success) {
        swipeCloseX.value = withSpring(0, MOTION.springConfig);
      }
    });

  const hostStyle = useAnimatedStyle(() => ({
    width: widthSV.value,
    transform: [{ translateX: offset.value + swipeCloseX.value }],
    ...(Platform.OS === 'web'
      ? { opacity: offset.value + swipeCloseX.value > widthSV.value + 24 ? 0 : 1 }
      : null),
  }));

  const grabStyle = useAnimatedStyle(() => ({
    backgroundColor: dragging.value === 1 ? palette.brass : palette.ink3,
    opacity: dragging.value === 1 ? 0.95 : 0.45,
    transform: [{ scaleY: dragging.value === 1 ? 1.15 : 1 }],
  }));

  const [rendered, setRendered] = useState(open);
  useEffect(() => {
    if (open) {
      setRendered(true);
      return;
    }
    const id = setTimeout(() => setRendered(false), 300);
    return () => clearTimeout(id);
  }, [open]);

  if (!rendered) return null;

  return (
    <Animated.View
      style={[
        styles.host,
        isCompactDrawer ? { top: portraitTop, bottom: 100 } : null,
        hostStyle,
      ]}
      pointerEvents={open ? 'auto' : 'none'}
    >
      <GestureDetector gesture={closePan}>
        <View style={styles.glass} collapsable={false}>
          <GlassSurface
            borderRadius={26}
            style={[styles.glass, { backgroundColor: designAlpha(palette.panel, 0.94) }]}
          >
          <View style={[styles.inner, tab === 'note' ? styles.innerNote : null]}>
          <View style={styles.dhead}>
            <SegmentedControl
              size="sheet"
              indicatorShadow={false}
              options={TABS}
              value={tab}
              onChange={(v) => {
                playSfx('tap');
                setDraggedWidthPx(null);
                setDrawerTab(app, v);
              }}
            />
            {tab === 'draft' ? (
              <View
                style={[
                  styles.penOnlyPill,
                  {
                    borderColor: palette.line,
                    backgroundColor: palette.inkFaint,
                  },
                ]}
              >
                <AppIcon name="pen" size={11} color={palette.ink3} />
                <Text style={[styles.penOnlyText, { color: palette.ink3, fontFamily: FONT.sans }]}>
                  手写专用
                </Text>
              </View>
            ) : null}
          </View>
          <View style={styles.body}>
            {tab === 'note' ? (
              <NotebookPanel />
            ) : (
              <ScratchpadPanel drawerWidthPx={resolvedWidthPx} />
            )}
          </View>
        </View>
        </GlassSurface>
        </View>
      </GestureDetector>
      {tab === 'draft' ? (
        <GestureDetector gesture={pan}>
          <View style={styles.grabHit}>
            <Animated.View style={[styles.grab, grabStyle]} />
          </View>
        </GestureDetector>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    top: 24,
    bottom: 24,
    right: 24,
    zIndex: 60,
  },
  glass: {
    flex: 1,
  },
  inner: {
    flex: 1,
    paddingTop: 18,
    paddingBottom: 18,
    paddingLeft: 24,
    paddingRight: 20,
  },
  innerNote: {
    paddingLeft: 20,
  },
  dhead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  penOnlyPill: {
    height: 28,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  penOnlyText: {
    fontSize: 11.5,
    fontWeight: '400',
  },
  body: {
    flex: 1,
  },
  grabHit: {
    position: 'absolute',
    left: -10,
    top: '25%',
    bottom: '25%',
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grab: {
    width: 4,
    height: 48,
    borderRadius: 2,
    marginLeft: 10,
  },
});
