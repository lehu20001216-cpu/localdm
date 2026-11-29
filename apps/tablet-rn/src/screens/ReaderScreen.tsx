import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { AppIcon } from '../components/AppIcon';
import { GlassModal } from '../components/GlassModal';
import { useAndroidBack } from '../components/androidSystemUi';
import { GlassSurface } from '../components/GlassSurface';
import { NativePencilCanvas } from '../components/NativePencilCanvas';
import { NightFilterImage } from '../components/NightFilterImage';
import { SegmentedControl } from '../components/SegmentedControl';
import { KINDS, pickKind, RING_COL, RING_GLOW, shakeAt, type UnsealKind } from '../components/unseal/kinds';
import { preloadUnsealSfx, startChargeSfx, stopChargeSfx } from '../components/unseal/sfx';
import { ChargeFx, UnsealFx } from '../components/unseal/UnsealFx';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { getNativeImageViewerModule, isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { openImageViewerTask } from '../data/imageViewerTask';
import type { InkTool, PenWidthPreset } from '../data/readerNotes';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const RING_RADIUS = 44;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_COLORS = KINDS.map((k) => RING_COL[k]);
const RING_GLOWS = KINDS.map((k) => RING_GLOW[k]);

export function ReaderScreen({ mode }: { mode: 'role' | 'manual' }) {
  const app = useAppState();
  const palette = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const topPad = insets.top > 0 ? insets.top : 24;
  const drag = useSharedValue(0);

  const [penBarOpen, setPenBarOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [viewerPage, setViewerPage] = useState<number | null>(null);
  const androidViewerCurrent = useRef<(() => boolean) | null>(null);
  useAndroidBack(90, viewerPage !== null, () => {
    setViewerPage(null);
    if (androidViewerCurrent.current?.()) app.toggleImmersive(false);
    androidViewerCurrent.current = null;
    return true;
  });
  useAndroidBack(50, penBarOpen, () => {
    setPenBarOpen(false);
    app.setPencilToolPickerVisible(false);
    return true;
  });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewerPending = useRef(false);
  const viewerMounted = useRef(true);
  useEffect(() => {
    viewerMounted.current = true;
    return () => { viewerMounted.current = false; };
  }, []);

  const isRole = mode === 'role';
  const hasTruth = app.truthUnlocked && app.truthPageCount > 0;
  const showTruth = !isRole && hasTruth && (app.viewingTruthInHandbook || app.handbookPageCount === 0);

  const pageKind: 'role' | 'handbook' | 'truth' = isRole
    ? 'role'
    : showTruth
      ? 'truth'
      : 'handbook';
  const pageCount = isRole
    ? Math.max(1, app.rolePageCount)
    : showTruth
      ? Math.max(1, app.truthPageCount)
      : Math.max(1, app.handbookPageCount);
  const currentPage = isRole
    ? app.page
    : showTruth
      ? app.truthPage
      : app.handbookPage;
  const openedPages = isRole ? app.openedPages : pageCount;
  const viewerKind = useRef(pageKind);
  viewerKind.current = pageKind;
  // 安卓 RN 浮层已打开后也要检查身份，不能把旧局的翻页/关闭写入新局。
  useEffect(() => {
    if (Platform.OS === 'android' && viewerPage !== null && !androidViewerCurrent.current?.()) {
      androidViewerCurrent.current = null;
      setViewerPage(null);
    }
  }, [viewerPage, app.api, app.sessionId, app.generation, app.myRoleId, app.taskIdentityEpoch, pageKind]);

  const setCurrentPage = (p: number) => {
    const clamped = Math.min(pageCount, Math.max(1, p));
    if (isRole) app.setPage(clamped);
    else if (showTruth) app.setTruthPage(clamped);
    else app.setHandbookPage(clamped);
  };

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2400);
  };

  useEffect(() => {
    if (isRole && Platform.OS !== 'web') preloadUnsealSfx();
  }, [isRole]);

  useEffect(() => {
    if (app.pendingToast) {
      showToast(app.pendingToast);
      app.pendingToast = null;
    }
  }, [app.pendingToast]);

  // 左侧笔工具条滑入动画
  const penBarX = useSharedValue(-120);
  useEffect(() => {
    penBarX.value = withSpring(penBarOpen && !app.immersive ? 0 : -120, MOTION.bounceSpring);
  }, [penBarOpen, app.immersive, penBarX]);

  const penBarStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: penBarX.value }],
    opacity: penBarOpen && !app.immersive ? 1 : 0,
  }));

  // 三页尺寸自适应窗口高度
  const effectiveW = app.scratchPanelOpen || app.readerNotes.notebookVisible ? winW * (1 - app.scratchPanelFraction) : winW;
  const centerH = Math.min(590, Math.max(380, winH - 224));
  const centerW = Math.round(centerH * 0.68);
  const sideScale = 0.645;
  const sideGap = Math.max(24, Math.min(44, (effectiveW - centerW * (1 + 2 * sideScale)) * 0.25));
  const sideOffset = centerW * 0.5 + sideGap + (centerW * sideScale) * 0.5;

  const pagesToShow = [currentPage - 1, currentPage, currentPage + 1].filter(
    (p) => p >= 1 && p <= pageCount,
  );

  const canGoTo = (p: number) => p >= 1 && p <= pageCount && (!isRole || p <= openedPages);

  const handleStep = (delta: number): boolean => {
    const target = currentPage + delta;
    if (target < 1 || target > pageCount) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      return false;
    }
    if (isRole && target > openedPages) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      showToast(`先拆第 ${openedPages + 1} 页`);
      return false;
    }
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    setCurrentPage(target);
    return true;
  };

  // 松手后：翻页成功则 drag 与各页 tx 同曲线归零（相加连续），否则弹回
  const finishSwipe = (delta: number) => {
    if (handleStep(delta)) drag.value = withTiming(0, { duration: 480, easing: MOTION.easeIos });
    else drag.value = withSpring(0, MOTION.springConfig);
  };

  // 左右滑翻页：三页跟手平移，到不了的方向橡皮筋阻尼（仅手指）
  const canNext = canGoTo(currentPage + 1);
  const canPrev = canGoTo(currentPage - 1);
  const swipeThreshold = sideOffset * 0.35;
  const swipeGesture = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-20, 20])
    .onUpdate((e) => {
      const ok = e.translationX < 0 ? canNext : canPrev;
      drag.value = ok ? e.translationX : e.translationX * 0.3;
    })
    .onEnd((e) => {
      if (e.translationX < -swipeThreshold || e.velocityX < -500) {
        if (canNext) runOnJS(finishSwipe)(1);
        else drag.value = withSpring(0, MOTION.springConfig);
      } else if (e.translationX > swipeThreshold || e.velocityX > 500) {
        if (canPrev) runOnJS(finishSwipe)(-1);
        else drag.value = withSpring(0, MOTION.springConfig);
      } else {
        drag.value = withSpring(0, MOTION.springConfig);
      }
    });

  const handleOpenFullscreen = (p: number) => {
    if (viewerPending.current || viewerPage !== null) return;
    if (isRole && p > openedPages) {
      showToast(`先拆第 ${openedPages + 1} 页`);
      return;
    }
    const identity = captureTaskIdentity(app);
    const isCurrent = () => viewerMounted.current && viewerKind.current === pageKind &&
      (identity ? isTaskIdentityCurrent(app, identity) : app.api === null);
    const maxReadable = isRole ? openedPages : pageCount;
    const fallback = () => {
      if (Platform.OS === 'android') androidViewerCurrent.current = isCurrent;
      app.toggleImmersive(true);
      setViewerPage(p);
    };
    const mod = getNativeImageViewerModule();
    const items = mod ? Array.from({ length: maxReadable }, (_, idx) => {
      const n = idx + 1;
      const src = app.imageSource(`/tablet/${pageKind}/source/${n}`, `${pageKind}_${n}`);
      return { uri: src.uri ?? '', headers: src.headers, aspectRatio: 0.68 };
    }) : [];
    viewerPending.current = true;
    void openImageViewerTask(
      isCurrent,
      mod && items.length > 0 && items.every((x) => x.uri.length > 0)
        ? () => mod.openGallery(items, p - 1, app.night)
        : null,
      (finalIdx) => {
        if (Number.isInteger(finalIdx) && finalIdx >= 0 && finalIdx < maxReadable) setCurrentPage(finalIdx + 1);
      },
      fallback,
    ).finally(() => { viewerPending.current = false; });
  };

  const pageUrlOf = (p: number) => {
    const apiPath = `/tablet/${pageKind}/source/${p}`;
    const local = app.localReaderUrl(apiPath);
    if (local) return local;
    const src = app.imageSource(apiPath, `${pageKind}_${p}`);
    return src.uri ?? null;
  };

  const fakeKeyOf = (p: number) => (pageKind === 'role' ? `role_${p}` : `handbook_${p}`);

  return (
    <View style={styles.root}>
      {/* 手册顶部分段切换：流程手册 / 真相复盘 */}
      {!isRole && hasTruth && !app.immersive ? (
        <View style={[styles.handbookSwitch, { top: topPad + 16 }]}>
          <GlassSurface borderRadius={22} style={{ padding: 2 }}>
            <SegmentedControl
              options={[
                { value: 'public', label: '流程手册' },
                { value: 'truth', label: '真相复盘' },
              ]}
              value={showTruth ? 'truth' : 'public'}
              onChange={(v) => app.setViewingTruthInHandbook(v === 'truth')}
            />
          </GlassSurface>
        </View>
      ) : null}

      {/* 三页并排舞台 */}
      <GestureDetector gesture={swipeGesture}>
        <View style={styles.stage}>
          {pagesToShow.map((p) => {
            const delta = p - currentPage;
            const isCenter = delta === 0;
            const sealed = isRole && p > openedPages;
            const isNextToOpen = isRole && p === openedPages + 1;
            const translateX = delta * sideOffset;
            const scale = isCenter ? 1 : sideScale;
            const baseOpacity = isCenter ? 1 : penBarOpen ? 0.12 : 0.5;
            const src = sealed ? null : resolveImageSource(
              app.imageSource(`/tablet/${pageKind}/source/${p}`, fakeKeyOf(p)),
            );

            return (
              <TrioPageSlot
                key={p}
                pageNum={p}
                width={centerW}
                height={centerH}
                translateX={translateX}
                drag={drag}
                scale={scale}
                opacity={baseOpacity}
                zIndex={isCenter ? 10 : 5}
                isCenter={isCenter}
                sealed={sealed}
                isNextToOpen={isNextToOpen}
                nextToOpenNum={openedPages + 1}
                source={src}
                nightMode={app.night}
                pageKey={`${pageKind}_${p}`}
                imageUrl={sealed ? null : pageUrlOf(p)}
                sessionKey={app.pencilSessionKey}
                roleId={app.pencilRoleKey}
                deviceHeader={app.api?.device}
                secretHeader={app.api?.secret}
                onUnseal={(onRejected) => {
                  const accepted = app.openPage(p, () => {
                    setCurrentPage(p);
                    if (Platform.OS !== 'web') {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    }
                  }, onRejected);
                  if (!accepted) showToast('这页暂时无法拆封，请重新长按');
                  return accepted;
                }}
                onPress={() => {
                  if (sealed) {
                    if (isNextToOpen) {
                      showToast(`长按拆开第 ${p} 页`);
                    } else {
                      showToast(`先拆第 ${openedPages + 1} 页`);
                    }
                    return;
                  }
                  if (isCenter) {
                    handleOpenFullscreen(p);
                  } else if (canGoTo(p)) {
                    setCurrentPage(p);
                  }
                }}
                onPencilTouch={() => {
                  if (isRole) setPenBarOpen(true);
                }}
              />
            );
          })}
        </View>
      </GestureDetector>

      {/* 底部页码 */}
      {!app.immersive ? (
        <View style={styles.pnoWrap} pointerEvents="none">
          <Text style={[styles.pnoText, { color: palette.ink3 }]}>
            {currentPage} / {pageCount}
          </Text>
        </View>
      ) : null}

      {/* 左侧笔工具条（角色本模式可用） */}
      {isRole ? (
        <Animated.View style={[styles.pensWrap, penBarStyle]} pointerEvents={penBarOpen && !app.immersive ? 'auto' : 'none'}>
          <GlassSurface borderRadius={26} style={styles.pensGlass}>
            <PensBar
              pageNum={currentPage}
              pageKey={`${pageKind}_${currentPage}`}
              onAskClear={() => setClearConfirmOpen(true)}
              onClose={() => {
                setPenBarOpen(false);
                app.setPencilToolPickerVisible(false);
              }}
            />
          </GlassSurface>
        </Animated.View>
      ) : null}

      {/* 右下笔工具唤出小按钮（非全屏、角色本时方便没有笔的设备也能唤出） */}
      {isRole && !app.immersive && !penBarOpen ? (
        <Pressable
          onPress={() => {
            if (isNativePencilKitAvailable()) {
              app.setPencilToolPickerVisible(true);
            }
            setPenBarOpen(true);
          }}
          style={styles.penEntryWrap}
        >
          <GlassSurface borderRadius={18} style={styles.penEntryBtn}>
            <AppIcon name="pen" size={16} color={palette.ink2} />
          </GlassSurface>
        </Pressable>
      ) : null}

      {/* 浮动提示 Toast */}
      {toastMsg ? (
        <View style={[styles.toastWrap, { top: topPad + 64, backgroundColor: palette.ink }]} pointerEvents="none">
          <Text style={[styles.toastText, { color: palette.bg }]}>{toastMsg}</Text>
        </View>
      ) : null}

      {/* 全屏看页浮层（RN 回落版，轻点页面退出） */}
      {viewerPage != null && (Platform.OS !== 'android' || androidViewerCurrent.current?.()) ? (
        <FullscreenReaderOverlay
          initialPage={viewerPage}
          maxPage={isRole ? openedPages : pageCount}
          pageKind={pageKind}
          onChangePage={(p) => {
            if (Platform.OS !== 'android' || androidViewerCurrent.current?.()) setCurrentPage(p);
          }}
          onClose={() => {
            setViewerPage(null);
            if (Platform.OS !== 'android' || androidViewerCurrent.current?.()) app.toggleImmersive(false);
            androidViewerCurrent.current = null;
          }}
        />
      ) : null}

      {/* 清空笔迹二次确认 */}
      <GlassModal
        visible={clearConfirmOpen}
        variant="dialog"
        onClose={() => setClearConfirmOpen(false)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>清空本页笔迹？</Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>
          仅清空当前第 {currentPage} 页的手写笔迹，不影响其他页。
        </Text>
        <View style={styles.dlgBtns}>
          <Pressable
            onPress={() => setClearConfirmOpen(false)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setClearConfirmOpen(false);
              app.readerNotes.clearPageStrokes(currentPage);
              void PencilKitBridge.clearPage(
                app.pencilSessionKey,
                app.pencilRoleKey,
                `${pageKind}_${currentPage}`,
              );
            }}
            style={[styles.dlgBtn, { backgroundColor: palette.warn }]}
          >
            <Text style={{ color: '#FFF', fontSize: 15, fontWeight: '600' }}>清空</Text>
          </Pressable>
        </View>
      </GlassModal>
    </View>
  );
}

function TrioPageSlot({
  pageNum,
  width,
  height,
  translateX,
  drag,
  scale,
  opacity,
  zIndex,
  isCenter,
  sealed,
  isNextToOpen,
  nextToOpenNum,
  source,
  nightMode,
  pageKey,
  imageUrl,
  sessionKey,
  roleId,
  deviceHeader,
  secretHeader,
  onUnseal,
  onPress,
  onPencilTouch,
}: {
  pageNum: number;
  width: number;
  height: number;
  translateX: number;
  drag: SharedValue<number>;
  scale: number;
  opacity: number;
  zIndex: number;
  isCenter: boolean;
  sealed: boolean;
  isNextToOpen: boolean;
  nextToOpenNum: number;
  source: ReturnType<typeof resolveImageSource>;
  nightMode: 'off' | 'dim' | 'invert';
  pageKey: string;
  imageUrl: string | null;
  sessionKey: string;
  roleId: string;
  deviceHeader?: string;
  secretHeader?: string | null;
  onUnseal: (onRejected: () => void) => boolean;
  onPress: () => void;
  onPencilTouch: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const holdProgress = useSharedValue(0);
  // 特效时钟(ms)，-1 表示没在播；kindIdx 为本次长按抽到的特效（-1 = 还没抽）
  const fxClock = useSharedValue(-1);
  const kindIdx = useSharedValue(-1);
  const coverOn = useSharedValue(sealed ? 1 : 0);
  const kindRef = useRef<UnsealKind>('fire');
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 长按拆封已触发：松手时不再当作单击（否则新翻开的中间页会被 onPress 送进全屏）
  const holdFired = useRef(false);
  // 服务端接受拆封后抽到的特效；播完置空
  const [unseal, setUnseal] = useState<UnsealKind | null>(null);
  const opening = unseal !== null && sealed;
  const fxOn = Platform.OS !== 'web';
  useEffect(() => () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
  }, []);
  useEffect(() => {
    if (sealed) coverOn.value = 1;
    else if (!unseal) coverOn.value = 0;
    // 特效播放中封面一直保留到画布接手
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sealed]);
  const finishFx = useCallback(() => {
    coverOn.value = 0;
    fxClock.value = -1;
    holdProgress.value = 0;
    setUnseal(null);
  }, [coverOn, fxClock, holdProgress]);

  const tx = useSharedValue(translateX);
  const sc = useSharedValue(scale);
  const op = useSharedValue(opacity);

  useEffect(() => {
    tx.value = withTiming(translateX, { duration: 480, easing: MOTION.easeIos });
    sc.value = withTiming(scale, { duration: 480, easing: MOTION.easeIos });
    op.value = withTiming(opacity, { duration: 380, easing: MOTION.easeIos });
  }, [translateX, scale, opacity, tx, sc, op]);

  const slotStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value + drag.value + shakeAt(fxClock.value, kindIdx.value).x },
      { translateY: shakeAt(fxClock.value, kindIdx.value).y },
      { scale: sc.value },
    ],
    opacity: op.value,
    zIndex,
  }));

  const ringProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRCUMFERENCE * (1 - holdProgress.value),
    stroke: RING_COLORS[kindIdx.value] ?? palette.brass,
  }));
  const ringGlowProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRCUMFERENCE * (1 - holdProgress.value),
    stroke: RING_GLOWS[kindIdx.value] ?? palette.brass,
  }));
  // 封面：画布接手前可见；蓄力越满抖得越厉害
  const sealedCoverStyle = useAnimatedStyle(() => {
    const amp = holdProgress.value * holdProgress.value * 2.2;
    return {
      opacity: coverOn.value === 1 && fxClock.value < 0 ? 1 : 0,
      transform: [{ translateX: (Math.random() * 2 - 1) * amp }, { translateY: (Math.random() * 2 - 1) * amp }],
    };
  });

  const startHold = () => {
    holdFired.current = false;
    if (!sealed || !isNextToOpen || opening) return;
    kindRef.current = pickKind();
    kindIdx.value = KINDS.indexOf(kindRef.current);
    startChargeSfx();
    holdProgress.value = withTiming(1, {
      duration: MOTION.holdToOpenMs,
      easing: Easing.linear,
    });
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      holdFired.current = true;
      stopChargeSfx();
      const accepted = onUnseal(() => {
        setUnseal(null);
        holdProgress.value = withTiming(0, { duration: 180 });
      });
      if (accepted) {
        if (fxOn) setUnseal(kindRef.current);
      } else {
        holdProgress.value = withTiming(0, { duration: 180 });
      }
    }, MOTION.holdToOpenMs);
  };

  const cancelHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
      stopChargeSfx();
      holdProgress.value = withTiming(0, { duration: 180 });
    }
  };

  return (
    <Animated.View
      style={[
        styles.pageSlot,
        {
          width,
          height,
          shadowColor: '#000',
          shadowOpacity: isCenter ? 0.5 : 0.3,
          shadowRadius: isCenter ? 32 : 16,
          shadowOffset: { width: 0, height: isCenter ? 20 : 10 },
        },
        slotStyle,
      ]}
    >
      <Pressable
        onPressIn={startHold}
        onPressOut={cancelHold}
        onPress={() => {
          if (holdFired.current) {
            holdFired.current = false;
            return;
          }
          if (!opening) onPress();
        }}
        style={StyleSheet.absoluteFill}
      >
        <View style={[styles.pagePaper, { borderColor: isCenter ? 'rgba(255,255,255,0.1)' : 'transparent' }]}>
          {!sealed && (isCenter && isNativePencilKitAvailable() ? (
            <NativePencilCanvas
              sessionKey={sessionKey}
              roleId={roleId}
              pageKey={pageKey}
              imageUrl={imageUrl}
              deviceHeader={deviceHeader}
              secretHeader={secretHeader}
              nightMode={nightMode}
              zoomEnabled={false}
              tapEnabled
              placeholderSource={source}
              fallbackStrokes={app.readerNotes.strokesFor(pageNum)}
              fallbackDraftStroke={app.readerNotes.draftFor(pageNum)}
              onTap={onPress}
              onPencilTouch={onPencilTouch}
            />
          ) : (
            <NightFilterImage
              source={source}
              nightMode={nightMode}
              contentFit="cover"
              style={StyleSheet.absoluteFill}
            />
          ))}
          <Animated.View
            pointerEvents={sealed ? 'auto' : 'none'}
            style={[StyleSheet.absoluteFill, styles.sealedWrap, { backgroundColor: palette.deep }, sealedCoverStyle]}
          >
              <View style={styles.sealedOverlay}>
                <View style={styles.ringWrap}>
                  <Svg width={108} height={108} viewBox="0 0 100 100" style={styles.ringSvg}>
                    <Circle
                      cx={50}
                      cy={50}
                      r={RING_RADIUS}
                      stroke="rgba(255,255,255,0.2)"
                      strokeWidth={4}
                      fill="none"
                    />
                    <AnimatedCircle
                      cx={50}
                      cy={50}
                      r={RING_RADIUS}
                      stroke={palette.brass}
                      strokeWidth={9}
                      strokeOpacity={0.35}
                      strokeDasharray={RING_CIRCUMFERENCE}
                      animatedProps={ringGlowProps}
                      fill="none"
                    />
                    <AnimatedCircle
                      cx={50}
                      cy={50}
                      r={RING_RADIUS}
                      stroke={palette.brass}
                      strokeWidth={4}
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      animatedProps={ringProps}
                      fill="none"
                    />
                  </Svg>
                  <AppIcon name="seal" size={24} color="#FFF6EC" />
                </View>
                <Text style={styles.sealedText}>
                  {opening
                    ? '正在确认拆封…'
                    : isNextToOpen
                      ? `长按拆开第 ${pageNum} 页`
                      : `先拆第 ${nextToOpenNum} 页`}
                </Text>
              </View>
          </Animated.View>
        </View>
      </Pressable>
      {fxOn && isNextToOpen && sealed && (
        <ChargeFx width={width} height={height} progress={holdProgress} kindIdx={kindIdx} />
      )}
      {fxOn && !sealed && unseal && (
        <UnsealFx
          kind={unseal}
          width={width}
          height={height}
          paperColor={palette.deep}
          clock={fxClock}
          onDone={finishFx}
        />
      )}
    </Animated.View>
  );
}

function PensBar({
  pageNum,
  pageKey,
  onAskClear,
  onClose,
}: {
  pageNum: number;
  pageKey: string;
  onAskClear: () => void;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const notes = app.readerNotes;
  const nativeAvailable = isNativePencilKitAvailable();
  const tools: Array<{ key: InkTool; icon: 'pen' | 'hl' | 'eraser' }> = [
    { key: 'pen', icon: 'pen' },
    { key: 'highlighter', icon: 'hl' },
    { key: 'eraser', icon: 'eraser' },
  ];
  const widths: Array<{ key: PenWidthPreset; size: number }> = [
    { key: 'thin', size: 4 },
    { key: 'medium', size: 8 },
    { key: 'thick', size: 13 },
  ];

  return (
    <View style={styles.pensInner}>
      {tools.map((t) => {
        const active = notes.tool === t.key;
        return (
          <Pressable
            key={t.key}
            onPress={() => {
              notes.selectTool(t.key);
              if (nativeAvailable) app.setPencilToolPickerVisible(true);
            }}
            style={[
              styles.penItem,
              active && { backgroundColor: palette.brass },
            ]}
          >
            <AppIcon
              name={t.icon}
              size={19}
              color={active ? palette.on : palette.ink2}
            />
          </Pressable>
        );
      })}
      <View style={[styles.penHr, { backgroundColor: palette.line }]} />
      {widths.map((w) => {
        const active = notes.widthPreset === w.key;
        return (
          <Pressable
            key={w.key}
            onPress={() => notes.setWidthPreset(w.key)}
            style={styles.penWidthBtn}
          >
            <View
              style={{
                width: w.size,
                height: w.size,
                borderRadius: w.size / 2,
                backgroundColor: active ? palette.brass : palette.ink2,
              }}
            />
          </Pressable>
        );
      })}
      <View style={[styles.penHr, { backgroundColor: palette.line }]} />
      <Pressable
        onPress={() => {
          notes.undoStroke(pageNum);
          void PencilKitBridge.undo(pageKey);
        }}
        style={styles.penItem}
      >
        <AppIcon name="undo" size={18} color={palette.ink2} />
      </Pressable>
      <Pressable
        onPress={() => {
          notes.redoStroke(pageNum);
          void PencilKitBridge.redo(pageKey);
        }}
        style={styles.penItem}
      >
        <AppIcon name="redo" size={18} color={palette.ink2} />
      </Pressable>
      <Pressable onPress={onAskClear} style={styles.penItem}>
        <AppIcon name="trash" size={18} color={palette.ink2} />
      </Pressable>
      <Pressable onPress={onClose} style={styles.penItem}>
        <AppIcon name="x" size={16} color={palette.ink3} />
      </Pressable>
    </View>
  );
}

function FullscreenReaderOverlay({
  initialPage,
  maxPage,
  pageKind,
  onChangePage,
  onClose,
}: {
  initialPage: number;
  maxPage: number;
  pageKind: 'role' | 'handbook' | 'truth';
  onChangePage: (p: number) => void;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const { width: winW } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(initialPage);
  const pageDrag = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.min(4, Math.max(1, savedScale.value * e.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1.02) {
        scale.value = withSpring(1);
        savedScale.value = 1;
        tx.value = withSpring(0);
        ty.value = withSpring(0);
        savedTx.value = 0;
        savedTy.value = 0;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (scale.value > 1.05) {
        tx.value = savedTx.value + e.translationX;
        ty.value = savedTy.value + e.translationY;
      } else {
        ty.value = e.translationY;
        const ok = e.translationX < 0 ? page < maxPage : page > 1;
        pageDrag.value = ok ? e.translationX : e.translationX * 0.3;
      }
    })
    .onEnd((e) => {
      if (scale.value > 1.05) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
      } else {
        if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) {
          runOnJS(onClose)();
          return;
        }
        const dir = e.translationX < -60 || e.velocityX < -500 ? 1 : e.translationX > 60 || e.velocityX > 500 ? -1 : 0;
        const next = page + dir;
        if (dir !== 0 && next >= 1 && next <= maxPage) {
          // 滑出 → 换页 → 从另一侧滑入
          pageDrag.value = withTiming(-dir * winW, { duration: 180 }, (finished) => {
            if (!finished) return;
            runOnJS(setPage)(next);
            runOnJS(onChangePage)(next);
            pageDrag.value = dir * winW;
            pageDrag.value = withTiming(0, { duration: 260, easing: MOTION.easeIos });
          });
        } else {
          pageDrag.value = withSpring(0, MOTION.springConfig);
        }
        ty.value = withSpring(0);
      }
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.value > 1.05) {
        scale.value = withSpring(1);
        savedScale.value = 1;
        tx.value = withSpring(0);
        ty.value = withSpring(0);
        savedTx.value = 0;
        savedTy.value = 0;
      } else {
        scale.value = withSpring(2.3);
        savedScale.value = 2.3;
      }
    });

  const singleTap = Gesture.Tap()
    .requireExternalGestureToFail(doubleTap)
    .onEnd(() => {
      if (scale.value <= 1.05) {
        runOnJS(onClose)();
      }
    });

  const composed = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  const imgAnim = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value + pageDrag.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  const fakeKey = pageKind === 'role' ? `role_${page}` : `handbook_${page}`;
  const src = resolveImageSource(app.imageSource(`/tablet/${pageKind}/source/${page}`, fakeKey));

  return (
    <View style={styles.fsRoot}>
      <GestureDetector gesture={composed}>
        <Animated.View style={[styles.fsStage, imgAnim]}>
          <NightFilterImage
            source={src}
            nightMode={app.night}
            contentFit="contain"
            style={styles.fsImage}
          />
        </Animated.View>
      </GestureDetector>

      <Pressable onPress={onClose} style={[styles.fsClose, { top: insets.top + 20 }]}>
        <GlassSurface borderRadius={18} style={styles.fsCloseGlass}>
          <AppIcon name="x" size={18} color={palette.ink} />
        </GlassSurface>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  handbookSwitch: {
    position: 'absolute',
    zIndex: 15,
    alignSelf: 'center',
  },
  stage: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 28,
    position: 'relative',
  },
  pageSlot: {
    position: 'absolute',
    borderRadius: 4,
  },
  pagePaper: {
    flex: 1,
    borderRadius: 4,
    overflow: 'hidden',
    borderWidth: 1,
  },
  sealedWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealedOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  ringWrap: {
    width: 108,
    height: 108,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringSvg: {
    position: 'absolute',
    transform: [{ rotate: '-90deg' }],
  },
  sealedText: {
    color: '#FFF6EC',
    fontSize: 15,
    fontWeight: '500',
    textAlign: 'center',
  },
  pnoWrap: {
    position: 'absolute',
    bottom: 88,
    alignSelf: 'center',
  },
  pnoText: {
    fontSize: 13,
    letterSpacing: 1.4,
    fontVariant: ['tabular-nums'],
  },
  pensWrap: {
    position: 'absolute',
    left: 20,
    top: '50%',
    marginTop: -175,
    zIndex: 20,
  },
  pensGlass: {
    padding: 6,
  },
  pensInner: {
    gap: 4,
    alignItems: 'center',
  },
  penItem: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penHr: {
    width: 28,
    height: 1,
    marginVertical: 3,
  },
  penWidthBtn: {
    width: 42,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penEntryWrap: {
    position: 'absolute',
    left: 20,
    bottom: 92,
    zIndex: 15,
  },
  penEntryBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastWrap: {
    position: 'absolute',
    alignSelf: 'center',
    height: 40,
    paddingHorizontal: 18,
    borderRadius: 20,
    justifyContent: 'center',
    zIndex: 35,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  toastText: {
    fontSize: 14,
    fontWeight: '500',
  },
  fsRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(10, 4, 6, 0.96)',
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsStage: {
    width: '92%',
    height: '92%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsImage: {
    width: '100%',
    height: '100%',
  },
  fsClose: {
    position: 'absolute',
    right: 20,
    zIndex: 55,
  },
  fsCloseGlass: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dlgTitle: {
    fontSize: 21,
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 8,
  },
  dlgBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },
  dlgBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  dlgBtn: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
