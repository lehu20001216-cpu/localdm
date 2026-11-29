import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { AppState } from '../data/appState';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';
import { GlassSurface } from './GlassSurface';
import { NotebookPanel } from './NotebookPanel';
import { ScratchpadPanel } from './ScratchpadPanel';
import { SegmentedControl } from './SegmentedControl';

type DrawerTab = 'note' | 'draft';

const EDGE = 14;
const TABS = [
  { value: 'note', label: '笔记' },
  { value: 'draft', label: '草稿' },
] as const;

/** 切到某一页（null = 收起）。两个 flag 保持互斥：先关另一边再开这一边。 */
export function setDrawerTab(app: AppState, tab: DrawerTab | null) {
  const notes = app.readerNotes;
  if (tab !== 'note' && notes.notebookVisible) notes.setNotebookVisible(false);
  if ((tab === 'draft') !== app.scratchPanelOpen) app.toggleScratchPanel();
  if (tab !== 'note') return;
  if (notes.isBound) notes.setNotebookVisible(true);
  else void app.bindReaderNotes().then(() => notes.setNotebookVisible(true));
}

/** 工具栏图标：已在该页则收起，否则打开并停在该页。 */
export function toggleDrawerTab(app: AppState, tab: DrawerTab) {
  const current = app.readerNotes.notebookVisible ? 'note' : app.scratchPanelOpen ? 'draft' : null;
  setDrawerTab(app, current === tab ? null : tab);
}

/**
 * 右侧浮起的玻璃抽屉：笔记 / 草稿共用，宽度统一取 app.scratchPanelFraction。
 * 左缘一根把手：往左拖 = 拉宽，往右拖 = 带着抽屉滑出并收起。点抽屉外不关闭。
 * reserve 回写抽屉当前占用的右侧宽度，供顶部工具栏让位。
 */
export function SideDrawer({ reserve }: { reserve: SharedValue<number> }) {
  const app = useAppState();
  const palette = useTheme();
  const { width: winW } = useWindowDimensions();

  const open = app.readerNotes.notebookVisible || app.scratchPanelOpen;
  const lastTab = useRef<DrawerTab>('note');
  const tab: DrawerTab = app.readerNotes.notebookVisible
    ? 'note'
    : app.scratchPanelOpen
      ? 'draft'
      : lastTab.current;
  lastTab.current = tab;

  const [mounted, setMounted] = useState(open);
  const width = useSharedValue(winW * app.scratchPanelFraction);
  const slide = useSharedValue(winW);
  const dragX = useSharedValue(0);
  const grab = useSharedValue(0);
  const startW = useSharedValue(0);

  useEffect(() => {
    width.value = winW * app.scratchPanelFraction;
  }, [winW, app.scratchPanelFraction, width]);

  useEffect(() => {
    if (open) {
      if (!mounted) slide.value = width.value + EDGE;
      dragX.value = 0;
      setMounted(true);
      slide.value = withTiming(0, { duration: 360, easing: MOTION.easeIos });
    } else {
      slide.value = withTiming(
        width.value + EDGE,
        { duration: 300, easing: MOTION.easeIos },
        (finished) => {
          if (finished) runOnJS(setMounted)(false);
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useAnimatedReaction(
    () => (mounted ? Math.max(0, width.value + EDGE - slide.value - dragX.value) : 0),
    (v) => {
      reserve.value = v;
    },
    [mounted],
  );

  const minW = winW * AppState.scratchPanelMin;
  const maxW = winW * AppState.scratchPanelMax;
  const commitWidth = (w: number) => {
    app.setScratchPanelFraction(w / winW);
    app.saveScratchPanelFraction();
  };
  const close = () => setDrawerTab(app, null);

  const pan = Gesture.Pan()
    .onBegin(() => {
      startW.value = width.value;
      grab.value = withTiming(1, { duration: 120 });
    })
    .onUpdate((e) => {
      width.value = Math.min(maxW, Math.max(minW, startW.value - Math.min(e.translationX, 0)));
      dragX.value = Math.max(e.translationX, 0);
    })
    .onEnd((e) => {
      if (e.translationX > 0 && (e.translationX > width.value / 2 || e.velocityX > 900)) {
        dragX.value = withTiming(
          width.value + EDGE,
          { duration: 220, easing: MOTION.easeIos },
          (finished) => {
            if (finished) runOnJS(close)();
          },
        );
        return;
      }
      dragX.value = withSpring(0, MOTION.springConfig);
      if (e.translationX < 0) runOnJS(commitWidth)(width.value);
    })
    .onFinalize((_e, success) => {
      grab.value = withTiming(0, { duration: 160 });
      if (!success) dragX.value = withSpring(0, MOTION.springConfig);
    });

  const hostStyle = useAnimatedStyle(() => ({
    width: width.value,
    transform: [{ translateX: slide.value + dragX.value }],
  }));
  const grabStyle = useAnimatedStyle(() => ({
    height: 52 + 22 * grab.value,
    opacity: 0.35 + 0.5 * grab.value,
  }));

  if (!mounted) return null;

  return (
    <Animated.View style={[styles.host, hostStyle]}>
      <GlassSurface borderRadius={32} style={styles.glass}>
        <View style={styles.inner}>
          <View style={styles.switch}>
            <SegmentedControl
              compact
              options={TABS}
              value={tab}
              onChange={(v) => setDrawerTab(app, v)}
            />
          </View>
          <View style={styles.body}>{tab === 'note' ? <NotebookPanel /> : <ScratchpadPanel />}</View>
        </View>
      </GlassSurface>
      <GestureDetector gesture={pan}>
        <View style={styles.grabHit}>
          <Animated.View style={[styles.grab, { backgroundColor: palette.ink }, grabStyle]} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    top: EDGE,
    right: EDGE,
    bottom: EDGE,
    zIndex: 24,
  },
  glass: {
    flex: 1,
  },
  inner: {
    flex: 1,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 18,
  },
  switch: {
    marginBottom: 14,
  },
  body: {
    flex: 1,
  },
  grabHit: {
    position: 'absolute',
    left: -14,
    top: '50%',
    marginTop: -60,
    width: 28,
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grab: {
    width: 5,
    borderRadius: 3,
  },
});
