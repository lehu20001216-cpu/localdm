import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { GlassModal } from '../components/GlassModal';
import { HoldButton } from '../components/HoldButton';
import { useAndroidBack } from '../components/androidSystemUi';
import { GlassSurface } from '../components/GlassSurface';
import { readerDrawerWidth, readerInkPage } from '../utils/readerLayout';
import { NativePencilCanvas } from '../components/NativePencilCanvas';
import { NightFilterImage } from '../components/NightFilterImage';
import { FallbackInkPad, PensBar } from '../components/PensBar';
import { StylusInkOverlay } from '../components/StylusInkOverlay';
import { SegmentedControl } from '../components/SegmentedControl';
import { toggleDrawerTab } from '../data/drawerTab';
import { DEFAULT_PAGE_ASPECT, computeContainedPageRect, screenPointToNormalizedPagePoint } from '../data/inkGeometry';
import { roleIntroImageSource, pageImageSource, pageImageUri, prefetchAdjacentPages } from '../data/pageImages';
import { KINDS, shakeAt, type UnsealKind } from '../components/unseal/kinds';
import { preloadUnsealSfx, playOpenSfx } from '../components/unseal/sfx';
import { NumeralFill } from '../components/unseal/NumeralFill';
import { getMeteorPage } from '../data/meteorPage';
import { UnsealFx } from '../components/unseal/UnsealFx';
import { useAppState } from '../data/AppStateContext';
import { useAppReducedMotion } from '../theme/motion';
import { resolveImageSource } from '../data/fakeAssets';
import { getNativeImageViewerModule, isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { openImageViewerTask } from '../data/imageViewerTask';
import { useTheme } from '../theme/ThemeContext';
import { FONT, MOTION } from '../theme/tokens';
import { COLORS, alpha as designAlpha, dur } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { DesignGlowLayer } from '../components/DesignOverlayLayers';
import { BookView } from './BookView';
import { BookTransition } from './BookTransition';
import { playSfx } from '../utils/sfx';
import { APP_COLORS } from '../theme/appColors';

const STYLUS_POINTER_TYPE = (PointerType as unknown as { STYLUS?: number } | undefined)?.STYLUS ?? 1;

function attachStylusGuard<T>(gesture: T): T {
  const candidate = gesture as T & {
    onTouchesDown?: (cb: (e: { pointerType?: number }, mgr: { fail: () => void }) => void) => T;
  };
  if (typeof candidate.onTouchesDown === 'function') {
    candidate.onTouchesDown((e, mgr) => {
      'worklet';
      if (e.pointerType === STYLUS_POINTER_TYPE) {
        mgr.fail();
      }
    });
  }
  return gesture;
}

export function ReaderScreen({
  mode,
  modalBackdrop = false,
}: {
  mode: 'role' | 'manual';
  modalBackdrop?: boolean;
}) {
  const app = useAppState();
  const subscribeReaderNotes = useCallback(
    (listener: () => void) => typeof app.readerNotes?.subscribe === 'function'
      ? app.readerNotes.subscribe(listener)
      : () => {},
    [app.readerNotes],
  );
  const getReaderNotesClearRevision = useCallback(
    () => typeof app.readerNotes?.clearRevision === 'number' ? app.readerNotes.clearRevision : 0,
    [app.readerNotes],
  );
  const clearRevision = useSyncExternalStore(subscribeReaderNotes, getReaderNotesClearRevision, getReaderNotesClearRevision);
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < 900;
  const insets = useSafeAreaInsets();
  const topPad = insets.top > 0 ? insets.top : isPortrait ? 24 : 36;
  const drag = useSharedValue(0);

  const [meteorPage, setMeteorPage] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void getMeteorPage(app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount).then(page => { if (active) setMeteorPage(page); });
    return () => { active = false; };
  }, [app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount]);
  const [bookView, setBookView] = useState(app.bookViewOpen);
  const [bookTransition, setBookTransition] = useState<'enter' | 'exit' | null>(null);
  const [liveMorphMode, setLiveMorphMode] = useState<'enter' | 'exit' | null>(null);
  const morphProgressSV = useSharedValue(app.bookViewOpen ? 1 : 0);
  const morphPinchStarted = useSharedValue(0);
  const morphLastJsP = useSharedValue(-1);
  const syncMorphToApp = useCallback((p: number) => {
    app.setBookMorphProgress(p);
  }, [app]);
  const syncMorphProgress = useCallback((p: number) => {
    morphProgressSV.value = p;
    app.setBookMorphProgress(p);
  }, [app, morphProgressSV]);

  const finishBookTransition = useCallback((entered?: boolean) => {
    const nextEntered = entered ?? (bookTransition === 'enter');
    setBookView(nextEntered);
    app.setBookViewOpen(nextEntered);
    app.setBookMorphProgress(nextEntered ? 1 : 0);
    morphProgressSV.value = nextEntered ? 1 : 0;
    setBookTransition(null);
    setLiveMorphMode(null);
  }, [app, bookTransition, morphProgressSV]);

  const enterBookView = useCallback(() => {
    setLiveMorphMode('enter');
    setBookTransition('enter');
    morphProgressSV.value = 0;
    app.setBookMorphProgress(0);
    morphProgressSV.value = withTiming(
      1,
      timing('common.deal'),
      (done) => {
        if (done) {
          runOnJS(finishBookTransition)(true);
        }
      },
    );
  }, [app, finishBookTransition, morphProgressSV]);

  const exitBookView = useCallback(() => {
    app.setBookViewOpen(false);
    setLiveMorphMode('exit');
    setBookTransition('exit');
    morphProgressSV.value = 1;
    morphProgressSV.value = withTiming(
      0,
      timing('common.deal'),
      (done) => {
        if (done) {
          runOnJS(finishBookTransition)(false);
        }
      },
    );
  }, [app, finishBookTransition, morphProgressSV]);

  const beginLivePinchEnter = useCallback(() => {
    setLiveMorphMode('enter');
    setBookTransition(null);
  }, []);

  const endLivePinchEnter = useCallback((shouldEnter: boolean) => {
    const target = shouldEnter ? 1 : 0;
    setBookTransition(shouldEnter ? 'enter' : 'exit');
    morphProgressSV.value = withTiming(
      target,
      shouldEnter ? timing('common.deal') : timing('common.stackIn'),
      (done) => {
        if (done) {
          runOnJS(finishBookTransition)(shouldEnter);
        }
      },
    );
  }, [finishBookTransition, morphProgressSV]);

  const beginLivePinchExit = useCallback(() => {
    app.setBookViewOpen(false);
    setLiveMorphMode('exit');
    setBookTransition(null);
  }, [app]);

  const endLivePinchExit = useCallback((shouldExit: boolean) => {
    const target = shouldExit ? 0 : 1;
    setBookTransition(shouldExit ? 'exit' : 'enter');
    if (!shouldExit) app.setBookViewOpen(true);
    morphProgressSV.value = withTiming(
      target,
      shouldExit ? timing('common.deal') : timing('common.stackIn'),
      (done) => {
        if (done) {
          runOnJS(finishBookTransition)(!shouldExit);
        }
      },
    );
  }, [app, finishBookTransition, morphProgressSV]);

  useAndroidBack(80, bookView && bookTransition === null && liveMorphMode === null, () => {
    exitBookView();
    return true;
  });
  const [tickDragPage, setTickDragPage] = useState<number | null>(null);
  const [manualScrubbing, setManualScrubbing] = useState(false);
  const [msegW, setMsegW] = useState(156);
  const debugRafRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (debugRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(debugRafRef.current);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || !app.showDemoMode || typeof window === 'undefined') return;
    const bezierEval = (x1: number, y1: number, x2: number, y2: number, t: number) => {
      const sampleX = (u: number) => ((1 - 3 * x2 + 3 * x1) * u + 3 * (x2 - 2 * x1)) * u * u + 3 * x1 * u;
      const sampleDX = (u: number) => (3 * (1 - 3 * x2 + 3 * x1) * u + 6 * (x2 - 2 * x1)) * u + 3 * x1;
      const sampleY = (u: number) => ((1 - 3 * y2 + 3 * y1) * u + 3 * (y2 - 2 * y1)) * u * u + 3 * y1 * u;
      let u = t;
      for (let i = 0; i < 6; i++) {
        const dx = sampleDX(u);
        if (Math.abs(dx) < 1e-5) break;
        u = Math.max(0, Math.min(1, u - (sampleX(u) - t) / dx));
      }
      return sampleY(u);
    };
    (window as unknown as {
      __tabletBookDebug?: {
        enter: () => void;
        exit: () => void;
        setMorph: (p: number | null, mode?: 'enter' | 'exit') => void;
        animateMorph: (
          from: number,
          to: number,
          dur: number,
          mode: 'enter' | 'exit',
          endSpread: boolean | null,
          pinchEase?: boolean,
        ) => void;
        setSpread: (opened: boolean) => void;
        setScrub: (p: number | null) => void;
      };
    }).__tabletBookDebug = {
      enter: enterBookView,
      exit: exitBookView,
      setMorph: (p, m = 'enter') => {
        if (debugRafRef.current !== null) {
          cancelAnimationFrame(debugRafRef.current);
          debugRafRef.current = null;
        }
        if (p === null) {
          setLiveMorphMode(null);
          setBookTransition(null);
          syncMorphProgress(0);
          return;
        }
        if (m === 'exit' && app.bookViewOpen) {
          app.setBookViewOpen(false);
        }
        setLiveMorphMode(m);
        setBookTransition(null);
        syncMorphProgress(Math.max(0, Math.min(1, p)));
      },
      animateMorph: (from, to, dur, modeKind, endSpread, pinchEase = false) => {
        if (debugRafRef.current !== null) {
          cancelAnimationFrame(debugRafRef.current);
          debugRafRef.current = null;
        }
        if (modeKind === 'exit' && app.bookViewOpen) app.setBookViewOpen(false);
        setLiveMorphMode(modeKind);
        setBookTransition(null);
        syncMorphProgress(from);
        const tStart = performance.now();
        const step = (now: number) => {
          const raw = dur <= 0 ? 1 : Math.min(1, (now - tStart) / dur);
          const eased = pinchEase
            ? bezierEval(0.35, 0.1, 0.35, 1, raw)
            : bezierEval(0.3, 1.4, 0.45, 1, raw);
          const cur = Math.max(0, Math.min(1, from + (to - from) * eased));
          syncMorphProgress(cur);
          if (raw < 1) {
            debugRafRef.current = requestAnimationFrame(step);
          } else {
            debugRafRef.current = null;
            if (endSpread !== null) {
              finishBookTransition(endSpread);
            }
          }
        };
        debugRafRef.current = requestAnimationFrame(step);
      },
      setSpread: (opened) => {
        if (debugRafRef.current !== null) {
          cancelAnimationFrame(debugRafRef.current);
          debugRafRef.current = null;
        }
        setLiveMorphMode(null);
        setBookTransition(null);
        setBookView(opened);
        app.setBookViewOpen(opened);
        syncMorphProgress(opened ? 1 : 0);
      },
      setScrub: (p) => {
        if (p === null) {
          setManualScrubbing(false);
          setTickDragPage(null);
          return;
        }
        setManualScrubbing(true);
        setTickDragPage(p);
        if (mode === 'manual') {
          if (app.truthUnlocked && app.viewingTruthInHandbook) app.setTruthPage(p);
          else app.setHandbookPage(p);
        }
      },
    };
  }, [app, enterBookView, exitBookView, finishBookTransition, mode, morphProgressSV, syncMorphProgress]);
  const [penBarOpen, setPenBarOpen] = useState(app.readerPenOpen);
  const [jumpOpen, setJumpOpen] = useState(app.readerJumpOpen);
  const setJumpVisible = useCallback((open: boolean) => {
    setJumpOpen(open);
    app.setReaderJumpOpen(open);
  }, [app]);
  useEffect(() => {
    setPenBarOpen(app.readerPenOpen);
  }, [app.readerPenOpen]);
  useEffect(() => {
    setJumpOpen(app.readerJumpOpen);
  }, [app.readerJumpOpen]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [eraseProgress, setEraseProgress] = useState(0);
  const [pageClearedTick, setPageClearedTick] = useState(0);
  const lastClearRevisionRef = useRef(clearRevision);
  const [flashRimOn, setFlashRimOn] = useState(false);
  const flashRimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectiveEraseProgress = eraseProgress;
  const flashTick = app.readerNotes?.flashRimTick ?? 0;
  useEffect(() => {
    if (flashTick <= 0) return;
    setFlashRimOn(true);
    if (flashRimTimerRef.current) clearTimeout(flashRimTimerRef.current);
    flashRimTimerRef.current = setTimeout(() => setFlashRimOn(false), 2400);
    return () => {
      if (flashRimTimerRef.current) clearTimeout(flashRimTimerRef.current);
    };
  }, [flashTick, app]);
  const [reconnectStripLatched, setReconnectStripLatched] = useState(!app.online);
  const [reconnectLandOn, setReconnectLandOn] = useState(false);
  const previousReaderOnline = useRef(app.online);
  useEffect(() => {
    const reconnected = !previousReaderOnline.current && app.online;
    previousReaderOnline.current = app.online;
    if (!app.online) {
      setReconnectStripLatched(true);
      setReconnectLandOn(false);
      return undefined;
    }
    if (!reconnected) {
      setReconnectStripLatched(false);
      setReconnectLandOn(false);
      return undefined;
    }
    setReconnectStripLatched(true);
    setReconnectLandOn(true);
    const timer = setTimeout(() => {
      setReconnectStripLatched(false);
      setReconnectLandOn(false);
    }, 4000);
    return () => clearTimeout(timer);
  }, [app.online]);
  const t3LandMotion = useMemo(
    () => reconnectLandOn ? designAnimation('t3Land', null, { reducedMotion }) : null,
    [reconnectLandOn, reducedMotion],
  );
  const [viewerPage, setViewerPage] = useState<number | null>(null);
  const [teasePage, setTeasePage] = useState<number | null>(null);
  const teaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerTease = useCallback((p: number) => {
    playSfx('tap');
    setTeasePage(p);
    if (teaseTimerRef.current) clearTimeout(teaseTimerRef.current);
    teaseTimerRef.current = setTimeout(() => setTeasePage(null), 880);
  }, []);
  useEffect(() => () => {
    if (teaseTimerRef.current) clearTimeout(teaseTimerRef.current);
  }, []);
  const [expandTick, setExpandTick] = useState(0);
  const [expandFrom, setExpandFrom] = useState<{ dx: number; dy: number; sc: number }>({ dx: 0, dy: 0, sc: 1 });
  const [stripShakePage, setStripShakePage] = useState<number | null>(null);
  const stripShakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (stripShakeTimerRef.current) clearTimeout(stripShakeTimerRef.current);
  }, []);
  const androidViewerCurrent = useRef<(() => boolean) | null>(null);
  useAndroidBack(60, jumpOpen, () => {
    setJumpVisible(false);
    return true;
  });
  useAndroidBack(90, viewerPage !== null, () => {
    setViewerPage(null);
    if (androidViewerCurrent.current?.()) app.toggleImmersive(false);
    androidViewerCurrent.current = null;
    return true;
  });
  useAndroidBack(50, penBarOpen, () => {
    setPenBarOpen(false);
    app.setReaderPenOpen?.(false);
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
  useEffect(() => {
    setPageClearedTick(0);
  }, [currentPage]);
  useEffect(() => {
    const notes = app.readerNotes;
    if (!notes || clearRevision === lastClearRevisionRef.current) return;
    lastClearRevisionRef.current = clearRevision;
    if (notes.lastClearedPage === currentPage) setPageClearedTick((value) => value + 1);
  }, [app.readerNotes, clearRevision, currentPage]);
  const pageStrokesForCurrent = app.readerNotes?.strokesFor?.(currentPage) ?? [];
  const pageIsCleared =
    pageClearedTick > 0 && pageStrokesForCurrent.length === 0 && effectiveEraseProgress === 0;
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

  // 切换页码时后台静默预加载相邻页（page - 1 / +1 / +2）及角色本原生手写笔迹，受并发背压约束且翻页立即取消过期请求。
  useEffect(() => {
    const candidates = [currentPage - 1, currentPage + 1, currentPage + 2]
      .filter((p) => p >= 1 && p <= pageCount && (!isRole || p <= openedPages));
    if (isRole && typeof PencilKitBridge?.preloadDrawings === 'function') {
      const drawingKeys = [-2, -1, 0, 1, 2]
        .map((d) => currentPage + d)
        .filter((p) => p >= 1 && p <= pageCount && p <= openedPages)
        .map((p) => `${pageKind}_${p}`);
      if (drawingKeys.length > 0) {
        void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, drawingKeys);
      }
    }
    if (typeof prefetchAdjacentPages !== 'function') return undefined;
    return prefetchAdjacentPages(app, pageKind, candidates, { scope: `reader:${pageKind}` });
  }, [app, app.online, app.networkImageVersion, app.pencilSessionKey, app.pencilRoleKey, currentPage, isRole, openedPages, pageCount, pageKind]);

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
  const penBarX = useSharedValue(penBarOpen && !app.immersive ? 0 : -140);
  useEffect(() => {
    penBarX.value = withSpring(penBarOpen && !app.immersive ? 0 : -140, MOTION.bounceSpring);
  }, [penBarOpen, app.immersive, penBarX]);

  const penBarShown = penBarOpen && !app.immersive;
  const penBarStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: penBarX.value }],
    opacity: penBarShown ? 1 : 0,
  }));

  const drawerOpen = app.scratchPanelOpen || Boolean(app.readerNotes?.notebookVisible);
  const drawerTab: 'note' | 'draft' = app.scratchPanelOpen ? 'draft' : 'note';
  const drawerDesktopMode = drawerOpen && winW >= 960;
  const effectiveW = winW;
  const stageScale = Math.min(effectiveW / 1180, winH / 820);
  const drawerShiftTarget = drawerDesktopMode
    ? -Math.round(readerDrawerWidth(winW, app.scratchPanelFraction, drawerTab) / 2)
    : 0;
  const drawerShiftX = useSharedValue(drawerShiftTarget);
  useEffect(() => {
    drawerShiftX.value = withTiming(drawerShiftTarget, timing('common.settle420'));
  }, [drawerShiftTarget, drawerShiftX]);
  const drawerStageShiftStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: drawerShiftX.value }],
  }));
  const portraitScale = Math.min(effectiveW / 820, winH / 1180);
  const manualScale = isPortrait ? portraitScale : stageScale;

  const isPreviewSettings = isRole && app.readingSheetOpen && !bookView;
  const offlineStripShown = Boolean(
    isRole && !bookView && !isPreviewSettings && (!app.online || reconnectStripLatched),
  );
  const isPortraitRoleFull = isRole && isPortrait && !isPreviewSettings && !offlineStripShown && !bookView;

  const isModalBackdrop = isRole && modalBackdrop && !isPortrait && !bookView && !isPreviewSettings && !offlineStripShown;

  const centerH = isPreviewSettings
    ? Math.round(432 * stageScale)
    : offlineStripShown
      ? Math.round(476 * stageScale)
      : isModalBackdrop
        ? Math.round(540 * stageScale)
        : !isRole
          ? isPortrait
            ? Math.round(800 * manualScale)
            : Math.max(220, Math.min(Math.round(600 * manualScale), winH - 246))
          : isPortraitRoleFull
            ? winH - Math.round(238 * portraitScale)
            : Math.min(560, Math.max(380, winH - 260));

  const centerW = isPreviewSettings
    ? Math.round((app.readingLayout === 'fit' ? 480 : 316) * stageScale)
    : offlineStripShown
      ? Math.round(340 * stageScale)
      : isModalBackdrop
        ? Math.round(380 * stageScale)
        : !isRole
          ? isPortrait
            ? Math.round(560 * manualScale)
            : Math.round(centerH * (400 / 588))
          : isPortraitRoleFull
            ? effectiveW - Math.round(88 * portraitScale)
            : Math.round(centerH * (400 / 560));

  const sideScale = isPreviewSettings
    ? app.readingLayout === 'spread'
      ? 1
      : app.readingLayout === 'fit'
        ? 0.78
        : 0.8
    : offlineStripShown
      ? 0.78
      : isModalBackdrop
        ? 0.8
        : !isRole && isPortrait
          ? 0.542
          : !isRole
            ? 0.68
            : isPortraitRoleFull
              ? 1
              : 0.78;

  const sideGap = Math.max(24, Math.min(44, (effectiveW - centerW * (1 + 2 * sideScale)) * 0.25));
  const sideOffset = isPreviewSettings
    ? app.readingLayout === 'fit'
      ? Math.round(450 * stageScale)
      : Math.round(356 * stageScale)
    : offlineStripShown
      ? Math.round(386 * stageScale)
      : isModalBackdrop
        ? Math.round(420 * stageScale)
        : !isRole
          ? isPortrait
            ? Math.round(530 * manualScale)
            : effectiveW >= 1100
              ? Math.round(442 * manualScale)
              : centerW * 0.5 + sideGap + (centerW * sideScale) * 0.5
          : isPortraitRoleFull
            ? Math.round(centerW * 1.04)
            : !isPortrait && effectiveW >= 1100
              ? 440
              : centerW * 0.5 + sideGap + (centerW * sideScale) * 0.5;

  const pageRangeDelta = !isRole || offlineStripShown ? [-2, -1, 0, 1, 2] : [-1, 0, 1];
  const pagesToShow = pageRangeDelta
    .map((d) => currentPage + d)
    .filter((p) => p >= 1 && p <= pageCount);

  // 设计稿 t3x：进入手册时三页从底栏「手册」沿弧线发牌弹入（700ms，侧页延迟 90ms）
  const [dealOn, setDealOn] = useState(!isRole);
  useEffect(() => {
    if (isRole) {
      setDealOn(false);
      return undefined;
    }
    setDealOn(true);
    const timer = setTimeout(() => setDealOn(false), 900);
    return () => clearTimeout(timer);
  }, [isRole]);
  const dealDy = isPortrait ? Math.round(560 * manualScale) : Math.round(372 * manualScale);

  // 手册 <-> 真相 切栈垂直动画与入场（避免 React 刷新闪烁）
  const stackAnimY = useSharedValue(0);
  const stackAnimOpacity = useSharedValue(1);
  const prevShowTruth = useRef(showTruth);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tickTrackW, setTickTrackW] = useState(isPortrait ? 362 : 304);

  useEffect(() => () => {
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
  }, []);

  useEffect(() => {
    if (isRole) return;
    if (prevShowTruth.current !== showTruth) {
      prevShowTruth.current = showTruth;
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
      stackAnimOpacity.value = 0.2;
      stackAnimY.value = 32;
      stackAnimOpacity.value = withTiming(1, timing('common.stackOut'));
      stackAnimY.value = withTiming(0, timing('common.stackIn'));
    }
  }, [isRole, showTruth, stackAnimOpacity, stackAnimY]);

  useEffect(() => {
    if (isRole) return;
    const dealDy = isPortrait ? Math.round(560 * manualScale) : Math.round(372 * manualScale);
    stackAnimOpacity.value = 0.25;
    stackAnimY.value = dealDy;
    stackAnimOpacity.value = withTiming(1, timing('common.stackIn'));
    stackAnimY.value = withTiming(0, timing('common.deal'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRole]);

  const stackSwapStyle = useAnimatedStyle(() => ({
    opacity: stackAnimOpacity.value,
    transform: [{ translateX: drawerShiftX.value }, { translateY: stackAnimY.value }],
  }));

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
    if (handleStep(delta)) drag.value = withTiming(0, timing('common.settle200'));
    else drag.value = withSpring(0, MOTION.springConfig);
  };

  // 左右滑翻页：三页跟手平移，到不了的方向橡皮筋阻尼（仅手指；开笔工具绘图中暂禁滑动翻页）
  const penDrawingActiveOnStage =
    isRole && penBarOpen && (app.readerNotes?.tool ?? 'off') !== 'off';
  const penDrawingSV = useSharedValue(penDrawingActiveOnStage ? 1 : 0);
  useEffect(() => {
    penDrawingSV.value = penDrawingActiveOnStage ? 1 : 0;
  }, [penDrawingActiveOnStage, penDrawingSV]);

  const canNext = canGoTo(currentPage + 1);
  const canPrev = canGoTo(currentPage - 1);
  const swipeThreshold = Math.min(85, sideOffset * 0.22);
  const swipeGesture = attachStylusGuard(
    Gesture.Pan()
      .activeOffsetX([-7, 7])
      .failOffsetY([-20, 20])
      .onUpdate((e) => {
        if (penDrawingSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        const ok = e.translationX < 0 ? canNext : canPrev;
        drag.value = ok ? e.translationX : e.translationX * 0.3;
      })
      .onEnd((e, ok) => {
        if (ok === false) return;
        if (penDrawingSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        if (e.translationX < -swipeThreshold || e.velocityX < -500) {
          if (canNext) runOnJS(finishSwipe)(1);
          else drag.value = withSpring(0, MOTION.springConfig);
        } else if (e.translationX > swipeThreshold || e.velocityX > 500) {
          if (canPrev) runOnJS(finishSwipe)(-1);
          else drag.value = withSpring(0, MOTION.springConfig);
        } else {
          drag.value = withSpring(0, MOTION.springConfig);
        }
      })
      .onFinalize((_, ok) => {
        if (!ok) drag.value = withSpring(0, MOTION.springConfig);
      }),
  );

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

    // 角色本全部走升级版全屏批注器（不走纯看图的 LocalDmImageViewer），保证 1.0x-4.0x 缩放+手写+笔记/草稿三端互通
    if (isRole || Platform.OS === 'ios') {
      if (!isCurrent()) return;
      if (typeof PencilKitBridge?.preloadDrawings === 'function') {
        const drawingKeys = [-2, -1, 0, 1, 2]
          .map((d) => p + d)
          .filter((n) => n >= 1 && n <= maxReadable)
          .map((n) => `${pageKind}_${n}`);
        if (drawingKeys.length > 0) {
          void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, drawingKeys);
        }
      }
      if (Platform.OS === 'android') androidViewerCurrent.current = isCurrent;
      app.toggleImmersive(true);
      setViewerPage(p);
      return;
    }

    const fallback = () => {
      if (Platform.OS === 'android') androidViewerCurrent.current = isCurrent;
      app.toggleImmersive(true);
      setViewerPage(p);
    };
    const mod = getNativeImageViewerModule();
    const items = mod ? Array.from({ length: maxReadable }, (_, idx) => {
      const n = idx + 1;
      const src = pageImageSource(app, pageKind, n, { full: true });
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

  const pageUrlOf = (p: number) => pageImageUri(app, pageKind, p);

  const fakeKeyOf = (p: number) => (pageKind === 'role' ? `role_${p}` : `handbook_${p}`);

  const hideChrome = app.immersive || bookView || bookTransition !== null || liveMorphMode !== null;
  const msegPortraitLeft = Math.round(effectiveW * (492 / 820) - msegW / 2);

  const enterPinchGesture = attachStylusGuard(
    Gesture.Pinch()
      .onStart(() => {
        'worklet';
        morphPinchStarted.value = 0;
        morphLastJsP.value = -1;
      })
      .onUpdate((e) => {
        'worklet';
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        if (e.scale < 0.98 || morphPinchStarted.value === 1) {
          if (morphPinchStarted.value === 0) {
            morphPinchStarted.value = 1;
            runOnJS(beginLivePinchEnter)();
          }
          const nextP = Math.max(0, Math.min(1, (1 - e.scale) / 0.9));
          morphProgressSV.value = nextP;
          if (Math.abs(nextP - morphLastJsP.value) >= 0.025) {
            morphLastJsP.value = nextP;
            runOnJS(syncMorphToApp)(nextP);
          }
        }
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          if (morphPinchStarted.value === 1) {
            morphPinchStarted.value = 0;
            runOnJS(endLivePinchEnter)(false);
          }
          return;
        }
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        if (morphPinchStarted.value === 1) {
          morphPinchStarted.value = 0;
          // A coalesced reversal can end at neutral after a deeper last update.
          const shouldEnter = e.scale < 0.85 || e.velocity < -0.45;
          runOnJS(endLivePinchEnter)(shouldEnter);
        } else if (e.scale < 0.85) {
          runOnJS(enterBookView)();
        }
      }),
  );

  const stageBottomPad = isPreviewSettings
    ? Math.max(0, Math.round(winH - 2 * (84 + 216) * stageScale))
    : offlineStripShown
      ? Math.max(0, Math.round(winH - 2 * (98 + 241) * stageScale))
      : !isRole
        ? isPortrait
          ? Math.round(72 * manualScale)
          : 58
        : isPortraitRoleFull
          ? Math.round(34 * portraitScale)
          : (penBarOpen || drawerOpen || isModalBackdrop || (isRole && pageCount === 15 && !jumpOpen && !app.roleSheetOpen))
            ? 60
            : 48;

  const tbarTickCount = pageCount;
  const tbarWidth = isPortrait ? Math.round(420 * manualScale) : Math.round(360 * manualScale);
  const tbarLeftOffset = Math.max(0, Math.round((tickDragPage ? (tickDragPage - 1) : (currentPage - 1)) / Math.max(1, pageCount - 1) * tickTrackW));
  const stepManualScrub = useCallback((x: number, isStart: boolean) => {
    const ratio = Math.max(0, Math.min(1, x / Math.max(1, tickTrackW)));
    const nextP = pageCount <= 1 ? 1 : Math.round(ratio * (pageCount - 1)) + 1;
    setManualScrubbing(true);
    setTickDragPage(nextP);
    if (isStart) {
      playSfx('down');
      setCurrentPage(nextP);
    } else if (nextP !== currentPage) {
      playSfx('tap');
      setCurrentPage(nextP);
    }
  }, [currentPage, pageCount, setCurrentPage, tickTrackW]);
  const endManualScrub = useCallback(() => {
    setManualScrubbing(false);
    setTickDragPage(null);
    playSfx('land');
  }, []);
  const tickBarGesture = Gesture.Pan()
    .activeOffsetX([-2, 2])
    .onStart((e) => {
      'worklet';
      runOnJS(stepManualScrub)(e.x, true);
    })
    .onUpdate((e) => {
      'worklet';
      runOnJS(stepManualScrub)(e.x, false);
    })
    .onEnd(() => {
      'worklet';
      runOnJS(endManualScrub)();
    });

  return (
    <View style={styles.root}>
      {/* 手册顶部分段切换：流程手册 / 真相复盘 */}
      {!isRole && hasTruth && !hideChrome ? (
        <View
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 40 && Math.abs(w - msegW) > 1) setMsegW(w);
          }}
          style={[
            styles.handbookSwitch,
            isPortrait
              ? { top: Math.max(insets.top, 33), left: msegPortraitLeft, alignSelf: 'auto' }
              : { top: Math.max(insets.top, 36) },
          ]}
        >
          <GlassSurface borderRadius={22} style={{ padding: 3 }}>
            <SegmentedControl
              options={[
                { value: 'public', label: '流程手册' },
                { value: 'truth', label: '真相复盘' },
              ]}
              value={showTruth ? 'truth' : 'public'}
              compact={isPortrait}
              testIdPrefix="reader-manual-seg"
              onChange={(v) => {
                playSfx('tap');
                app.setViewingTruthInHandbook(v === 'truth');
              }}
            />
          </GlassSurface>
        </View>
      ) : null}

      {/* 桌面摊开书本层（exit 态保持挂载以便跟手捏出不断触；抽屉打开时让出右侧空间） */}
      {bookView || liveMorphMode === 'exit' || bookTransition === 'exit' ? (() => {
        const effectiveBookW = drawerDesktopMode ? Math.max(320, winW + drawerShiftTarget * 2) : effectiveW;
        return (
          <View
            style={[
              drawerDesktopMode
                ? { position: 'absolute', left: 0, top: 0, bottom: 0, width: effectiveBookW }
                : StyleSheet.absoluteFill,
              { opacity: liveMorphMode !== null || bookTransition !== null ? 0 : 1, zIndex: 12 },
            ]}
          >
            <BookView
              page={currentPage}
              pageCount={pageCount}
              opened={openedPages}
              isRole={isRole}
              pageKind={pageKind}
              width={effectiveBookW}
              height={winH}
              setPage={setCurrentPage}
              onExit={exitBookView}
              onZoomPage={(p) => handleOpenFullscreen(p)}
              morphProgressSV={morphProgressSV}
              onLivePinchStart={beginLivePinchExit}
              onLivePinchEnd={endLivePinchExit}
            />
          </View>
        );
      })() : null}

      {/* 三页并排舞台（enter 态保持挂载以便跟手捏入不断触） */}
      {!bookView && liveMorphMode !== 'exit' && bookTransition !== 'exit' ? (
      <GestureDetector gesture={Gesture.Simultaneous(swipeGesture, enterPinchGesture)}>
        <Animated.View
          style={[
            styles.stage,
            {
              paddingBottom: stageBottomPad,
              opacity: liveMorphMode !== null || bookTransition !== null ? 0 : 1,
            },
            !isRole && Platform.OS === 'web' ? ({ perspective: '1600px' } as unknown as Record<string, unknown>) : null,
            drawerStageShiftStyle,
            !isRole ? stackSwapStyle : null,
          ]}
        >
          {pagesToShow.map((p) => {
            const delta = p - currentPage;
            const isCenter = delta === 0;
            const sealed = isRole && p > openedPages;
            const isNextToOpen = isRole && p === openedPages + 1;
            const isSpreadPreview = isPreviewSettings && app.readingLayout === 'spread';
            const translateX = isSpreadPreview
              ? delta === 0
                ? Math.round(-159 * stageScale)
                : delta === 1
                  ? Math.round(159 * stageScale)
                  : delta < 0
                    ? Math.round(-620 * stageScale)
                    : Math.round(620 * stageScale)
              : delta * sideOffset;
            if (drawerOpen && !isCenter) return null;
            const baseOpacity = penBarOpen
              ? 0.55
              : isPortraitRoleFull
                ? 0
                : isSpreadPreview
                  ? delta === 1
                    ? 1
                    : 0
                  : isPreviewSettings && app.readingLayout === 'fit'
                    ? 0.4
                    : isPreviewSettings || offlineStripShown
                      ? 0.54
                      : 0.55;
            const src = resolveImageSource(
              pageImageSource(app, pageKind, p),
            );
            const apiPath = `/tablet/${pageKind}/source/${p}`;
            const cachedOnDevice = app.online
              || !offlineStripShown
              || (app.api
                ? Boolean(app.readerCache.fileUrl(apiPath) ?? app.readerCache.dataUri(apiPath))
                : true);

            return (
              <TrioPageSlot
                key={`${pageKind}_${p}`}
                pageNum={p}
                width={centerW}
                height={centerH}
                translateX={translateX}
                drag={drag}
                sideOffset={sideOffset}
                sideScale={isSpreadPreview && Math.abs(delta) === 1 ? 1 : sideScale}
                rotateSideDeg={!isRole ? 22 : 0}
                isManual={!isRole}
                dealDy={!isRole && dealOn ? dealDy : 0}
                dealDelayMs={Math.abs(delta) === 0 ? 0 : 90}
                isTruthPage={!isRole && showTruth}
                fastMove={manualScrubbing}
                opacity={baseOpacity}
                zIndex={Math.abs(delta) === 2 ? 1 : isCenter || (isSpreadPreview && delta === 1) ? 10 : 5}
                isCenter={isCenter}
                sealed={sealed}
                isNextToOpen={isNextToOpen}
                meteor={p === meteorPage}
                source={src}
                nightMode={app.night}
                paperTone={app.paperTone}
                borderRadius={isPortraitRoleFull ? Math.round(8 * portraitScale) : 6}
                spreadPreviewSide={isSpreadPreview ? (delta === 0 ? 'left' : delta === 1 ? 'right' : null) : null}
                previewFooter={isPreviewSettings ? `${p} / ${pageCount}` : null}
                offlineMissing={!cachedOnDevice}
                penDrawing={isRole && isCenter && !sealed && penBarOpen && (app.readerNotes?.tool ?? 'off') !== 'off'}
                eraseProgress={isCenter ? effectiveEraseProgress : 0}
                flashRim={isCenter && flashRimOn}
                flashRimKey={flashTick}
                expandAnimKey={isCenter ? expandTick : 0}
                expandFrom={isCenter ? expandFrom : undefined}
                pageKey={`${pageKind}_${p}`}
                imageUrl={sealed ? null : pageUrlOf(p)}
                sessionKey={app.pencilSessionKey}
                roleId={app.pencilRoleKey}
                deviceHeader={app.api?.device}
                secretHeader={app.api?.secret}
                onUnseal={(onConfirmed, onRejected) => {
                  const accepted = app.openPage(p, () => {
                    onConfirmed();
                    setCurrentPage(p);
                    if (Platform.OS !== 'web') {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    }
                  }, onRejected);
                  if (!accepted) showToast('这页暂时无法拆封，请重新长按');
                  return accepted;
                }}
                onPress={(locX) => {
                  if (sealed) {
                    if (isNextToOpen) {
                      showToast(`长按拆开第 ${p} 页`);
                    } else {
                      showToast(`先拆第 ${openedPages + 1} 页`);
                    }
                    return;
                  }
                  if (isCenter) {
                    const useTapFlip = app.flipMode === 'tap';
                    if (isPortraitRoleFull && useTapFlip && typeof locX === 'number') {
                      const dir = locX < centerW * 0.42 ? -1 : 1;
                      if (handleStep(dir)) playSfx('tap');
                      return;
                    }
                    handleOpenFullscreen(p);
                  } else if (canGoTo(p)) {
                    setCurrentPage(p);
                  }
                }}
                onPencilTouch={() => {
                  if (isNativePencilKitAvailable()) app.setPencilToolPickerVisible(true);
                  else if (isRole && Platform.OS !== 'ios') setPenBarOpen(true);
                }}
              />
            );
          })}
        </Animated.View>
      </GestureDetector>
      ) : null}

      {/* 离线阅读底部缩略条 .strip（t3s7：仅离线或恢复瞬态呈现） */}
      {offlineStripShown && !hideChrome ? (
        <View style={[styles.offlineStripWrap, { bottom: Math.round(124 * stageScale) }]}>
          <GlassSurface borderRadius={22} style={styles.offlineStripGlass}>
            <View style={styles.offlineStripRow}>
              {Array.from({ length: Math.min(8, pageCount) }, (_, idx) => {
                const n = idx + 1;
                const active = n === currentPage;
                const apiPath = `/tablet/${pageKind}/source/${n}`;
                const thCached = app.online
                  || (app.api
                    ? Boolean(app.readerCache.fileUrl(apiPath) ?? app.readerCache.dataUri(apiPath))
                    : true);
                const thShaking = stripShakePage === n;
                const landsOnReconnect = reconnectLandOn && n >= 6 && n <= 8 && thCached;
                return (
                  <MotionView
                    key={n}
                    testID={landsOnReconnect ? `offline-thumb-land-${n}` : undefined}
                    style={landsOnReconnect ? t3LandMotion : null}
                  >
                    <Pressable
                      testID={`offline-th-${n}`}
                      onPress={() => {
                        if (!thCached) {
                          playSfx('tap');
                          setStripShakePage(n);
                          if (stripShakeTimerRef.current) clearTimeout(stripShakeTimerRef.current);
                          stripShakeTimerRef.current = setTimeout(() => setStripShakePage(null), 280);
                          return;
                        }
                        playSfx('tap');
                        setCurrentPage(n);
                      }}
                      style={[
                        styles.offlineThumb,
                        {
                          backgroundColor: thCached ? palette.paper : 'transparent',
                          borderColor: active
                            ? palette.brass
                            : thCached
                              ? 'transparent'
                              : `${palette.ink}47`,
                          borderWidth: active ? 2 : thCached ? 0 : 1.5,
                          borderStyle: thCached || active ? 'solid' : 'dashed',
                          opacity: active ? 1 : thCached ? 0.62 : 0.85,
                          transform: [
                            { translateY: active ? -2 : 0 },
                            { translateX: thShaking ? -3 : 0 },
                          ],
                        },
                      ]}
                    >
                      {thCached ? (
                        <View style={styles.offlineThumbLines}>
                          <View style={[styles.offlineThumbLine, { width: '82%', backgroundColor: `${palette.paperInk}3D` }]} />
                          <View style={[styles.offlineThumbLine, { width: '92%', backgroundColor: `${palette.paperInk}3D` }]} />
                          <View style={[styles.offlineThumbLine, { width: '66%', backgroundColor: `${palette.paperInk}3D` }]} />
                          <View style={[styles.offlineThumbLine, { width: '86%', backgroundColor: `${palette.paperInk}3D` }]} />
                          <View style={[styles.offlineThumbLine, { width: '74%', backgroundColor: `${palette.paperInk}3D` }]} />
                        </View>
                      ) : null}
                      <Text
                        style={[
                          styles.offlineThumbNum,
                          thCached
                            ? { right: 4, bottom: 3, fontSize: 10, color: `${palette.paperInk}8C` }
                            : { fontSize: 12, color: palette.ink3 },
                          FONT.tabularNums,
                        ]}
                      >
                        {n}
                      </Text>
                    </Pressable>
                  </MotionView>
                );
              })}
            </View>
          </GlassSurface>
        </View>
      ) : null}

      {/* 双指连续捏合形变浮层 */}
      {liveMorphMode !== null || bookTransition !== null ? (
        <View style={[StyleSheet.absoluteFill, { zIndex: 40 }]} pointerEvents="none">
          <BookTransition
            entering={(liveMorphMode ?? bookTransition) === 'enter'}
            page={currentPage}
            count={pageCount}
            opened={openedPages}
            isRole={isRole}
            kind={pageKind}
            width={effectiveW}
            height={winH}
            centerWidth={centerW}
            centerHeight={centerH}
            sideOffset={sideOffset}
            externalProgress={morphProgressSV}
            onDone={() => finishBookTransition((liveMorphMode ?? bookTransition) === 'enter')}
          />
        </View>
      ) : null}

      {/* 底部页码（角色本纯页码；手册态可拖动刻度条；设置预览时隐去以防与抽屉叠字） */}
      {!hideChrome && !isPreviewSettings && pageCount > 0 ? (
        isRole ? (
          <Animated.View
            style={[
              styles.pnoWrap,
              { bottom: isPortrait ? Math.round(96 * portraitScale) : Math.round(98 * stageScale) },
              drawerStageShiftStyle,
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`当前第 ${currentPage} 页，共 ${pageCount} 页，点击跳转页码`}
              hitSlop={{ top: 14, bottom: 14, left: 24, right: 24 }}
              onPress={() => {
                playSfx('tap');
                setJumpVisible(true);
              }}
            >
              <Text
                style={[
                  styles.pnoText,
                  { color: palette.ink3, fontFamily: FONT.sans },
                  FONT.tabularNums,
                ]}
              >
                {currentPage} / {pageCount}
              </Text>
            </Pressable>
          </Animated.View>
        ) : (
          <Animated.View
            style={[
              styles.tbarWrap,
              { bottom: isPortrait ? Math.round(130 * manualScale) : 92, width: tbarWidth },
              drawerStageShiftStyle,
            ]}
          >
            <GestureDetector gesture={tickBarGesture}>
              <View
                testID="manual-tickbar"
                style={styles.tbarTicks}
                onLayout={(e) => {
                  const w = e.nativeEvent.layout.width;
                  if (w > 20 && Math.abs(w - tickTrackW) > 1) setTickTrackW(w);
                }}
              >
                {Array.from({ length: tbarTickCount }, (_, idx) => {
                  const p = idx + 1;
                  const active = p === currentPage;
                  return (
                    <Pressable
                      key={p}
                      hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                      onPress={() => {
                        playSfx('tap');
                        setCurrentPage(p);
                      }}
                      style={styles.tickHit}
                    >
                      <View
                        style={[
                          styles.tickLine,
                          {
                            height: active ? 18 : 10,
                            backgroundColor: active ? palette.brass : `${palette.ink}4D`,
                          },
                          active && Platform.OS === 'web'
                            ? ({ boxShadow: `0 0 10px ${palette.brass}CC` } as unknown as Record<string, unknown>)
                            : null,
                        ]}
                      />
                    </Pressable>
                  );
                })}

                {manualScrubbing && tickDragPage !== null ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.mthumb,
                      {
                        left: tbarLeftOffset,
                        backgroundColor: showTruth ? palette.panel : palette.paper,
                        borderColor: `${palette.brass}73`,
                      },
                    ]}
                  >
                    <View style={styles.mthumbLines}>
                      <View style={[styles.mthumbLine, { width: '62%', backgroundColor: `${palette.paperInk}42` }]} />
                      <View style={[styles.mthumbLine, { width: '92%', backgroundColor: `${palette.paperInk}42` }]} />
                      <View style={[styles.mthumbLine, { width: '78%', backgroundColor: `${palette.paperInk}42` }]} />
                    </View>
                    <Text style={[styles.mthumbNum, { color: palette.brass }, FONT.tabularNums]}>
                      {tickDragPage}
                    </Text>
                  </View>
                ) : null}
              </View>
            </GestureDetector>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`当前第 ${currentPage} 页，共 ${pageCount} 页，点击跳转页码`}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 12 }}
              onPress={() => {
                playSfx('tap');
                setJumpVisible(true);
              }}
              style={styles.tbarCountBtn}
            >
              <Text style={[styles.tbarCountText, { color: palette.ink3 }, FONT.tabularNums]}>
                {currentPage} / {pageCount}
              </Text>
            </Pressable>
          </Animated.View>
        )
      ) : null}

      {/* 左侧笔工具条 + 下方按住消融清空条（t4s1；角色本模式可用） */}
      {isRole && Platform.OS !== 'ios' ? (
        <Animated.View
          style={[
            styles.pensWrap,
            {
              left: isPortrait ? 20 : Math.round(36 * stageScale),
              top: Math.round(128 * stageScale),
            },
            penBarStyle,
          ]}
          pointerEvents={penBarOpen && !hideChrome ? 'auto' : 'none'}
        >
          <PensBar
            pageNum={currentPage}
            pageKey={`${pageKind}_${currentPage}`}
            onStartDrawing={() => setPageClearedTick(0)}
          />
          <View style={styles.clearBarWrap}>
            <HoldButton
              testID="reader-clear-ink-hold"
              variant="warn"
              durationMs={1200}
              height={42}
              borderRadius={999}
              label="清空本页笔迹"
              doneLabel="已清空本页"
              doneFillHidden
              isDone={pageIsCleared}
              externalProgress={undefined}
              onProgress={(p) => setEraseProgress(p)}
              onComplete={() => {
                setEraseProgress(0);
                app.readerNotes?.clearPageStrokes?.(currentPage);
                void PencilKitBridge.clearPage(
                  app.pencilSessionKey,
                  app.pencilRoleKey,
                  `${pageKind}_${currentPage}`,
                );
              }}
              leading={
                <AppIcon
                  name="trash"
                  size={15}
                  color={
                    pageIsCleared
                      ? palette.ink3
                      : palette.warn
                  }
                />
              }
              style={{ paddingLeft: 13, paddingRight: 16 }}
              textStyle={{ fontSize: 13 }}
            />
          </View>
        </Animated.View>
      ) : null}

      {/* 右下笔工具唤出小按钮（非全屏、非设置/跳页/t3/t4 顶部工具条时显示） */}
      {isRole &&
      !app.showDemoMode &&
      (Platform.OS !== 'ios' || isNativePencilKitAvailable()) &&
      !hideChrome &&
      !penBarOpen &&
      !jumpOpen &&
      !app.readingSheetOpen ? (
        <Pressable
          testID="reader-pen-entry-btn"
          accessibilityRole="button"
          accessibilityLabel="手写笔工具"
          hitSlop={6}
          onPress={() => {
            if (isNativePencilKitAvailable()) {
              app.setPencilToolPickerVisible(!app.pencilToolPickerVisible);
              return;
            }
            app.setReaderPenOpen?.(true);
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

      {/* 全屏看页 / 批注浮层 */}
      {viewerPage != null && (Platform.OS !== 'android' || androidViewerCurrent.current?.()) ? (
        <FullscreenReaderOverlay
          isRole={isRole}
          initialPage={viewerPage}
          externalPage={currentPage}
          maxPage={isRole ? openedPages : pageCount}
          pageKind={pageKind}
          flashRim={flashRimOn}
          flashRimKey={flashTick}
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

      {/* 跳页缩略图网格弹窗（t3s5：已拆高亮、未拆重模糊+「还没拆封」轻提示且保留 disabled 测试语义） */}
      <GlassModal
        visible={jumpOpen}
        variant="dialog"
        dialogMaxWidth={820}
        onClose={() => setJumpVisible(false)}
      >
        <View style={styles.jhead}>
          <View style={styles.jheadLeft}>
            <Text style={[styles.jtitle, { color: palette.ink, fontFamily: FONT.disp }]}>跳页</Text>
            <Text style={[styles.jsub, { color: palette.ink3 }, FONT.tabularNums]}>
              {isRole ? `已拆封 ${openedPages} / ${pageCount}` : `共 ${pageCount} 页`}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="取消跳页"
            testID="jump-close-btn"
            onPress={() => {
              playSfx('tap');
              setJumpVisible(false);
            }}
            style={[styles.jclose, { backgroundColor: palette.inkFaint }]}
          >
            <AppIcon name="x" size={16} color={palette.ink2} />
          </Pressable>
        </View>
        <ScrollView style={styles.jumpScroll} contentContainerStyle={styles.jumpThumbGrid}>
          {Array.from({ length: Math.max(0, pageCount) }, (_, idx) => {
            const p = idx + 1;
            const locked = isRole && p > openedPages;
            const active = p === currentPage;
            const teasing = teasePage === p;
            const src = resolveImageSource(pageImageSource(app, pageKind, p));

            if (locked) {
              return (
                <View
                  key={p}
                  testID={`jump-cell-${p}`}
                  onStartShouldSetResponder={() => true}
                  onResponderRelease={() => triggerTease(p)}
                  style={[
                    styles.jumpThumbCell,
                    { backgroundColor: palette.paper },
                  ]}
                >
                  <View style={[StyleSheet.absoluteFill, { opacity: 0.45 }]}>
                    <NightFilterImage
                      source={src}
                      nightMode={app.night}
                      blurRadius={Platform.OS === 'web' ? 0 : 6}
                      contentFit="cover"
                      style={[
                        StyleSheet.absoluteFill,
                        Platform.OS === 'web' ? ({ filter: 'blur(6px)' } as unknown as Record<string, unknown>) : null,
                      ]}
                    />
                  </View>
                  <View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFill,
                      styles.jseal,
                      { backgroundColor: `${palette.paper}75` },
                      Platform.OS === 'web'
                        ? ({ backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' } as unknown as Record<string, unknown>)
                        : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.jsealNum,
                        {
                          fontFamily: FONT.serif,
                          color: teasing ? palette.brass : `${palette.paperInk}57`,
                          transform: [{ scale: teasing ? 1.06 : 1 }],
                        },
                        FONT.tabularNums,
                      ]}
                    >
                      {p}
                    </Text>
                    <Text
                      style={[
                        styles.jsealHint,
                        {
                          color: `${palette.paperInk}9E`,
                          opacity: teasing ? 0.9 : 0,
                          transform: [{ translateY: teasing ? 0 : 3 }],
                        },
                      ]}
                    >
                      还没拆封
                    </Text>
                  </View>
                  <Pressable
                    disabled
                    pointerEvents="none"
                    accessibilityRole="button"
                    accessibilityLabel={`第 ${p} 页，尚未拆封`}
                    accessibilityState={{ disabled: true, selected: false }}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
              );
            }

            return (
              <Pressable
                key={p}
                testID={`jump-cell-${p}`}
                accessibilityRole="button"
                accessibilityLabel={`跳转到第 ${p} 页`}
                accessibilityState={{ disabled: false, selected: active }}
                onPress={() => {
                  const col = idx % 6;
                  const row = Math.floor(idx / 6);
                  const dx = (col - 2.5) * 124;
                  const dy = (row - 0.5) * 165;
                  setExpandFrom({ dx, dy, sc: 0.28 });
                  setExpandTick((k) => k + 1);
                  setCurrentPage(p);
                  setJumpVisible(false);
                  playSfx('land');
                }}
                style={[
                  styles.jumpThumbCell,
                  { backgroundColor: palette.paper },
                  active ? { borderWidth: 2.5, borderColor: palette.brass } : null,
                ]}
              >
                <NightFilterImage
                  source={src}
                  nightMode={app.night}
                  contentFit="cover"
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.jnumPill}>
                  <Text
                    style={[
                      styles.jnumText,
                      {
                        color: active ? palette.brass : `${palette.paperInk}8C`,
                        fontWeight: active ? '600' : '400',
                      },
                      FONT.tabularNums,
                    ]}
                  >
                    {p}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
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
  sideOffset,
  sideScale = 0.78,
  rotateSideDeg = 0,
  isManual = false,
  dealDy = 0,
  dealDelayMs = 0,
  isTruthPage = false,
  fastMove = false,
  opacity,
  zIndex,
  isCenter,
  sealed,
  isNextToOpen,
  meteor,
  source,
  nightMode,
  paperTone = 'orig',
  borderRadius = 4,
  spreadPreviewSide = null,
  previewFooter = null,
  offlineMissing = false,
  penDrawing = false,
  eraseProgress = 0,
  flashRim = false,
  flashRimKey = 0,
  expandAnimKey = 0,
  expandFrom,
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
  sideOffset: number;
  sideScale?: number;
  rotateSideDeg?: number;
  isManual?: boolean;
  dealDy?: number;
  dealDelayMs?: number;
  isTruthPage?: boolean;
  fastMove?: boolean;
  opacity: number;
  zIndex: number;
  isCenter: boolean;
  sealed: boolean;
  isNextToOpen: boolean;
  meteor: boolean;
  source: ReturnType<typeof resolveImageSource>;
  nightMode: 'off' | 'dim' | 'invert';
  paperTone?: 'orig' | 'eye' | 'dark';
  borderRadius?: number;
  spreadPreviewSide?: 'left' | 'right' | null;
  previewFooter?: string | null;
  offlineMissing?: boolean;
  penDrawing?: boolean;
  eraseProgress?: number;
  flashRim?: boolean;
  flashRimKey?: number;
  expandAnimKey?: number;
  expandFrom?: { dx: number; dy: number; sc: number };
  pageKey: string;
  imageUrl: string | null;
  sessionKey: string;
  roleId: string;
  deviceHeader?: string;
  secretHeader?: string | null;
  onUnseal: (onConfirmed: () => void, onRejected: () => void) => boolean;
  onPress: (locationX?: number) => void;
  onPencilTouch: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const holdProgress = useSharedValue(0);
  const reveal = useSharedValue(0);
  // 特效时钟(ms)，-1 表示没在播；kindIdx 为本次长按抽到的特效（-1 = 还没抽）
  const fxClock = useSharedValue(-1);
  const kindIdx = useSharedValue(-1);
  const coverOn = useSharedValue(sealed ? 1 : 0);
  const kindRef = useRef<UnsealKind>('meteor');
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [revealing, setRevealing] = useState(false);
  // 长按拆封已触发：松手时不再当作单击（否则新翻开的中间页会被 onPress 送进全屏）
  const holdFired = useRef(false);
  // 服务端接受拆封后抽到的特效；播完置空
  const [unseal, setUnseal] = useState<UnsealKind | null>(null);
  const opening = revealing || (unseal !== null && sealed);
  const fxOn = Platform.OS !== 'web';
  useEffect(() => () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    if (revealTimer.current) clearTimeout(revealTimer.current);
  }, []);
  useEffect(() => {
    if (sealed) { coverOn.value = 1; reveal.value = 0; }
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

  const dealP = useSharedValue(dealDy > 0 && !reducedMotion ? 0 : 1);
  useEffect(() => {
    if (dealDy <= 0 || reducedMotion) {
      dealP.value = 1;
      return;
    }
    dealP.value = 0;
    dealP.value = withDelay(
      dealDelayMs,
      withTiming(1, timing('common.deal')),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealDy, dealDelayMs, reducedMotion]);

  const tx = useSharedValue(translateX);
  const expandP = useSharedValue(1);
  const expandDx = useSharedValue(0);
  const expandDy = useSharedValue(0);
  const expandSc = useSharedValue(1);

  useEffect(() => {
    tx.value = fastMove ? translateX : withTiming(translateX, timing('common.settle200'));
  }, [translateX, tx, isManual, fastMove]);

  useEffect(() => {
    if (expandAnimKey > 0 && expandFrom) {
      expandDx.value = expandFrom.dx;
      expandDy.value = expandFrom.dy;
      expandSc.value = expandFrom.sc;
      expandP.value = 0;
      expandP.value = withTiming(1, timing('common.soft540'));
    }
  }, [expandAnimKey, expandDx, expandDy, expandFrom, expandP, expandSc]);

  const slotStyle = useAnimatedStyle(() => {
    const pos = (tx.value + drag.value) / Math.max(1, sideOffset);
    const distance = Math.abs(pos);
    const rotDeg = rotateSideDeg > 0
      ? interpolate(pos, [-1, 0, 1], [rotateSideDeg, 0, -rotateSideDeg], Extrapolation.CLAMP)
      : 0;
    const effectiveSideScale =
      rotateSideDeg > 0 && Platform.OS !== 'web' ? sideScale * (1600 / 1636) : sideScale;
    const baseScale = interpolate(
      distance,
      [0, 1, 2],
      [1, effectiveSideScale, Math.max(0.42, effectiveSideScale - 0.1)],
      Extrapolation.CLAMP,
    );
    const ex = interpolate(expandP.value, [0, 1], [expandDx.value, 0], Extrapolation.CLAMP);
    const ey = interpolate(expandP.value, [0, 1], [expandDy.value, 0], Extrapolation.CLAMP);
    const es = interpolate(expandP.value, [0, 1], [expandSc.value, 1], Extrapolation.CLAMP);
    // 发牌弹入：从底栏中心 scale(.2) 弹起（设计稿 keyframes 首帧），终点回到槽位
    const dp = dealP.value;
    const dealEnterY = (1 - dp) * dealDy;
    const dealScale = 0.2 + 0.8 * dp;
    const origin = rotateSideDeg > 0
      ? pos < -0.25
        ? '100% 50%'
        : pos > 0.25
          ? '0% 50%'
          : '50% 50%'
      : '50% 50%';
    const tz = rotateSideDeg > 0 && Platform.OS === 'web' ? -36 * Math.min(1, distance) : 0;
    return {
      transformOrigin: origin,
      transform: [
        ...(rotateSideDeg > 0 && Platform.OS !== 'web' ? [{ perspective: 1600 }] : []),
        { translateX: tx.value + drag.value + ex + shakeAt(fxClock.value, kindIdx.value).x },
        { translateY: ey + dealEnterY + shakeAt(fxClock.value, kindIdx.value).y },
        ...(rotateSideDeg > 0 && Platform.OS === 'web' ? ([{ translateZ: tz }] as unknown as never[]) : []),
        { scale: baseScale * es * dealScale },
        ...(rotateSideDeg > 0 ? [{ rotateY: `${rotDeg}deg` }] : []),
      ],
      opacity: interpolate(distance, [0, 1, 1.85], [1, opacity, 0], Extrapolation.CLAMP) *
        interpolate(expandP.value, [0, 1], [0.5, 1], Extrapolation.CLAMP) *
        Math.min(1, dp / 0.45),
      zIndex,
    };
  });

  const coverRole = sealed && pageNum === 1 ? app.catalog?.roles?.find(r => r.roleId === app.myRoleId) : undefined;
  const cover = coverRole?.publicImageUrl
    ? resolveImageSource(roleIntroImageSource(app, coverRole.roleId, coverRole.publicImageUrl)) : null;
  const inkPage = readerInkPage(isManual ? isTruthPage ? 'truth' : 'handbook' : 'role', pageNum);
  const sideDir = translateX < 0 ? 'left' : translateX > 0 ? 'right' : 'center';

  // 封面：画布接手前可见；蓄力越满抖得越厉害
  const sealedCoverStyle = useAnimatedStyle(() => {
    return { opacity: coverOn.value === 1 && fxClock.value < 0 ? 1 : 0 };
  });

  const startHold = () => {
    holdFired.current = false;
    if (!sealed || !isNextToOpen || opening) return;
    kindRef.current = 'meteor';
    kindIdx.value = KINDS.indexOf(kindRef.current);
    playSfx('down');
    const holdTotal = dur('sK.holdUnseal') / 2;
    const remaining = Math.max(0, holdTotal * (1 - holdProgress.value));
    holdProgress.value = withTiming(1, {
      duration: remaining,
      easing: EASE.linear,
    });
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      holdFired.current = true;
      setRevealing(true);
      if (reducedMotion) {
        playSfx('done');
        reveal.value = 1;
      } else if (Platform.OS === 'web') {
        playSfx('done');
        // 设计稿：径向 mask 1.3s cubic-bezier(.5,0,.2,1) 由中心化开
        reveal.value = withTiming(1, timing('sK.sealDissolve'));
      } else if (!meteor) {
        playOpenSfx();
        reveal.value = withTiming(1, timing('common.deal'));
      }
      revealTimer.current = setTimeout(() => {
        revealTimer.current = null;
        if (fxOn && meteor) setUnseal(kindRef.current);
        const accepted = onUnseal(() => setRevealing(false), () => {
          setUnseal(null);
          setRevealing(false);
          reveal.value = withTiming(0, timing('common.fadeFast'));
          holdProgress.value = withTiming(0, timing('common.holdDecay'));
        });
        if (!accepted) {
          setUnseal(null);
          setRevealing(false);
          reveal.value = withTiming(0, timing('common.fadeFast'));
          holdProgress.value = withTiming(0, timing('common.holdDecay'));
        }
      }, reducedMotion ? 0 : Platform.OS === 'web' ? 1400 : meteor ? 0 : 700);
    }, remaining);
  };

  const cancelHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
      holdProgress.value = withTiming(0, timing('common.holdDecay'));
    }
  };

  const paperBgResolved = offlineMissing
    ? `${palette.panel}73`
    : paperTone === 'eye'
      ? APP_COLORS.tintDCE7D3
      : paperTone === 'dark'
        ? APP_COLORS.tint2A1F22
        : isTruthPage
          ? (palette.isDark ? APP_COLORS.tintDFE1CE : APP_COLORS.tintF4ECE1)
          : palette.paper;
  const radiusStyle = spreadPreviewSide === 'left'
    ? { borderTopLeftRadius: 4, borderBottomLeftRadius: 4, borderTopRightRadius: 0, borderBottomRightRadius: 0 }
    : spreadPreviewSide === 'right'
      ? { borderTopLeftRadius: 0, borderBottomLeftRadius: 0, borderTopRightRadius: 4, borderBottomRightRadius: 4 }
      : { borderRadius };

  const slotWebShadow =
    Platform.OS === 'web'
      ? flashRim
        ? ({
            boxShadow: `0 0 0 3px ${palette.brass}, 0 0 42px 4px ${designAlpha(palette.brass, 0.65)}, 0 30px 60px -28px ${designAlpha(APP_COLORS.black, 0.78)}`,
          } as unknown as Record<string, unknown>)
        : offlineMissing
          ? null
          : spreadPreviewSide === 'left'
            ? ({
                boxShadow: `-12px 24px 44px -20px ${designAlpha(APP_COLORS.black, 0.78)}, inset -12px 0 18px -12px ${designAlpha(APP_COLORS.black, 0.18)}`,
              } as unknown as Record<string, unknown>)
            : spreadPreviewSide === 'right'
              ? ({
                  boxShadow: `12px 24px 44px -20px ${designAlpha(APP_COLORS.black, 0.78)}, inset 12px 0 18px -12px ${designAlpha(APP_COLORS.black, 0.18)}`,
                } as unknown as Record<string, unknown>)
              : ({
                  boxShadow: `0 30px 60px -28px ${designAlpha(APP_COLORS.black, 0.78)}`,
                } as unknown as Record<string, unknown>)
      : null;
  const flashRimMotion = useMemo(
    () => flashRim
      ? designAnimation('t4s3flash', '#t4s3 .pp.flash .flash-rim', { reducedMotion })
      : null,
    [flashRim, flashRimKey, reducedMotion],
  );

  return (
    <Animated.View
      style={[
        styles.pageSlot,
        {
          width,
          height,
          borderRadius,
          ...(Platform.OS !== 'web'
            ? {
                shadowColor: flashRim ? palette.brass : APP_COLORS.black,
                shadowOpacity: offlineMissing ? 0 : flashRim ? 0.65 : isCenter ? 0.5 : 0.3,
                shadowRadius: flashRim ? 28 : isCenter ? 32 : 16,
                shadowOffset: { width: 0, height: isCenter && !flashRim ? 20 : 10 },
              }
            : null),
        },
        slotWebShadow,
        slotStyle,
      ]}
    >
      <Pressable
        testID={`reader-page-seal-${pageNum}`}
        onPressIn={startHold}
        onPressOut={cancelHold}
        onPress={(e) => {
          if (holdFired.current) {
            holdFired.current = false;
            return;
          }
          if (penDrawing) return;
          const nev = e?.nativeEvent as { locationX?: number; offsetX?: number } | undefined;
          const locX = typeof nev?.locationX === 'number' ? nev.locationX : nev?.offsetX;
          if (!opening) onPress(locX);
        }}
        style={StyleSheet.absoluteFill}
      >
        <View
          style={[
            styles.pagePaper,
            radiusStyle,
            {
              backgroundColor: paperBgResolved,
              borderColor: flashRim && Platform.OS === 'web'
                ? 'transparent'
                : flashRim
                  ? palette.brass
                  : offlineMissing
                    ? `${palette.ink}42`
                    : isCenter && !spreadPreviewSide
                      ? designAlpha(APP_COLORS.white, 0.1)
                      : 'transparent',
              borderWidth: flashRim && Platform.OS === 'web' ? 0 : flashRim ? 2 : offlineMissing ? 1.5 : 1,
              borderStyle: offlineMissing ? 'dashed' : 'solid',
            },
          ]}
        >
          {offlineMissing ? (
            <View style={styles.offlinePageMissing}>
              <Text style={[styles.offlineMissingNum, { color: palette.ink3, fontFamily: FONT.serif }, FONT.tabularNums]}>
                {pageNum}
              </Text>
              <Text style={[styles.offlineMissingSub, { color: palette.ink3 }]}>离线未下载</Text>
            </View>
          ) : isCenter && !sealed ? (
            <NativePencilCanvas
              sessionKey={sessionKey}
              roleId={roleId}
              pageKey={pageKey}
              imageUrl={imageUrl}
              deviceHeader={deviceHeader}
              secretHeader={secretHeader}
              nightMode={paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : nightMode}
              paperTone={paperTone}
              eraseProgress={eraseProgress}
              zoomEnabled={false}
              tapEnabled
              interactive
              contentFit="cover"
              placeholderSource={source}
              fallbackStrokes={app.readerNotes?.strokesFor?.(inkPage) ?? []}
              inkNotes={app.readerNotes}
              inkPage={inkPage}
              onTap={onPress}
              onPencilTouch={onPencilTouch}
            />
          ) : !isManual && !sealed ? (
            <NativePencilCanvas
              sessionKey={sessionKey}
              roleId={roleId}
              pageKey={pageKey}
              imageUrl={imageUrl}
              deviceHeader={deviceHeader}
              secretHeader={secretHeader}
              nightMode={paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : nightMode}
              paperTone={paperTone}
              zoomEnabled={false}
              tapEnabled={false}
              interactive={false}
              contentFit="cover"
              placeholderSource={source}
              fallbackStrokes={app.readerNotes?.strokesFor?.(inkPage) ?? []}
              inkNotes={app.readerNotes}
              inkPage={inkPage}
            />
          ) : sealed ? null : (
            <NightFilterImage
              source={source}
              nightMode={nightMode}
              paperTone={paperTone}
              contentFit="cover"
              style={StyleSheet.absoluteFill}
            />
          )}
          {isCenter && (!isManual || Platform.OS === 'ios') && !offlineMissing && !sealed && ((Platform.OS !== 'web' && !isNativePencilKitAvailable()) || (Platform.OS === 'web' && penDrawing)) ? (
            <FallbackInkPad
              pageNum={inkPage}
              width={width}
              height={height}
              onPencilTouch={onPencilTouch}
            />
          ) : null}
          {spreadPreviewSide ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                Platform.OS === 'web'
                  ? ({
                      boxShadow:
                        spreadPreviewSide === 'left'
                          ? `inset -12px 0 18px -12px ${designAlpha(APP_COLORS.black, 0.18)}`
                          : `inset 12px 0 18px -12px ${designAlpha(APP_COLORS.black, 0.18)}`,
                    } as unknown as Record<string, unknown>)
                  : null,
              ]}
            />
          ) : null}
          {previewFooter && !offlineMissing ? (
            <View pointerEvents="none" style={styles.previewFootWrap}>
              <Text
                style={[
                  styles.previewFootText,
                  {
                    color: paperTone === 'eye'
                      ? designAlpha(APP_COLORS.tint2D3C28, 0.52)
                      : paperTone === 'dark'
                        ? designAlpha(APP_COLORS.tintD6C4B8, 0.52)
                        : `${palette.paperInk}7A`,
                  },
                  FONT.tabularNums,
                ]}
              >
                {previewFooter}
              </Text>
            </View>
          ) : null}
          {isManual && sideDir !== 'center' ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                Platform.OS === 'web'
                  ? ({
                      backgroundImage:
                        sideDir === 'left'
                          ? `linear-gradient(90deg, ${designAlpha(APP_COLORS.black, 0.32)}, ${designAlpha(APP_COLORS.black, 0.04)})`
                          : `linear-gradient(270deg, ${designAlpha(APP_COLORS.black, 0.32)}, ${designAlpha(APP_COLORS.black, 0.04)})`,
                    } as unknown as Record<string, unknown>)
                  : { backgroundColor: designAlpha(APP_COLORS.black, 0.18) },
              ]}
            />
          ) : null}
          {(sealed || opening) && Platform.OS !== 'web' ? (
            <Animated.View
              pointerEvents={sealed ? 'auto' : 'none'}
              style={[StyleSheet.absoluteFill, styles.sealedWrap, { backgroundColor: palette.deep }, sealedCoverStyle]}
            >
              <NumeralFill page={pageNum} width={width} height={height} source={cover} progress={holdProgress} reveal={reveal} canOpen={isNextToOpen} />
            </Animated.View>
          ) : (sealed || revealing) ? (
            <WebFrostedSeal
              pageNum={pageNum}
              holdProgress={holdProgress}
              reveal={reveal}
              opening={revealing}
            />
          ) : null}
        </View>
      </Pressable>
      {flashRim ? (
        <MotionView
          key={flashRimKey}
          testID="reader-page-flash-rim"
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.pageFlashRim,
            { borderColor: palette.brass, borderRadius },
            flashRimMotion,
          ]}
        />
      ) : null}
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

function WebFrostedSeal({
  pageNum,
  holdProgress,
  reveal,
  opening,
}: {
  pageNum: number;
  holdProgress: SharedValue<number>;
  reveal: SharedValue<number>;
  opening: boolean;
}) {
  const palette = useTheme();
  const [maskRadius, setMaskRadius] = useState(0);

  useAnimatedReaction(
    () => Math.round(reveal.value * 640),
    (next, prev) => {
      if (next !== prev) runOnJS(setMaskRadius)(next);
    },
  );

  const numFillStyle = useAnimatedStyle(() => ({
    height: `${Math.round(holdProgress.value * 100)}%`,
  }));

  const numPopStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, reveal.value * 1.4),
    transform: [{ scale: 1 + reveal.value * 0.3 }],
  }));

  const paperTint = palette.isDark ? designAlpha(COLORS.night.paper, 0.40) : designAlpha(COLORS.day.paper, 0.40);
  const dimInk = palette.isDark ? designAlpha(COLORS.night.paperInk, 0.28) : designAlpha(COLORS.night.paperInk, 0.28);

  const webMaskStyle: Record<string, unknown> =
    Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          ...(maskRadius > 0 || opening
            ? {
                WebkitMaskImage: `radial-gradient(circle at 50% 50%, transparent ${maskRadius}px, ${APP_COLORS.black} ${maskRadius + 90}px)`,
                maskImage: `radial-gradient(circle at 50% 50%, transparent ${maskRadius}px, ${APP_COLORS.black} ${maskRadius + 90}px)`,
              }
            : {}),
        }
      : {};

  return (
    <View
      pointerEvents={opening ? 'none' : 'auto'}
      style={[
        StyleSheet.absoluteFill,
        styles.sealedWrap,
        { backgroundColor: paperTint },
        webMaskStyle as never,
      ]}
    >
      <Animated.View style={[styles.webSealNumBox, numPopStyle]}>
        <Text
          style={[
            styles.webSealNum,
            { fontFamily: FONT.serif, color: dimInk },
          ]}
        >
          {pageNum}
        </Text>
        <Animated.View style={[styles.webSealNumClip, numFillStyle]}>
          <Text
            style={[
              styles.webSealNum,
              { fontFamily: FONT.serif, color: palette.brass },
            ]}
          >
            {pageNum}
          </Text>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

function FullscreenReaderOverlay({
  isRole,
  initialPage,
  externalPage,
  maxPage,
  pageKind,
  flashRim = false,
  flashRimKey = 0,
  onChangePage,
  onClose,
}: {
  isRole: boolean;
  initialPage: number;
  externalPage: number;
  maxPage: number;
  pageKind: 'role' | 'handbook' | 'truth';
  flashRim?: boolean;
  flashRimKey?: number;
  onChangePage: (p: number) => void;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const nativeAvailable = isNativePencilKitAvailable();
  const [page, setPage] = useState(() => Math.min(maxPage, Math.max(1, initialPage)));
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isZoomed, setIsZoomed] = useState(false);
  const [fsPenOpen, setFsPenOpen] = useState(() => Boolean(app.readerPenOpen));
  const [eraseProgress, setEraseProgress] = useState(0);
  const [clearedTick, setClearedTick] = useState(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stageContainerRef = useRef<any>(null);
  const transformRef = useRef({ scale: 1, tx: 0, ty: 0 });

  // 当从右侧「笔记」卡片跳转页码时，全屏视图直接同步切换到目标页（受 openedPages 上限约束）
  useEffect(() => {
    const clamped = Math.min(maxPage, Math.max(1, externalPage));
    setPage((prev) => (prev === clamped ? prev : clamped));
  }, [externalPage, maxPage]);

  const drawerOpen = Boolean(app.scratchPanelOpen || app.readerNotes?.notebookVisible);
  const drawerShiftDesktop = drawerOpen && winW >= 960;
  const drawerWidth = readerDrawerWidth(winW, app.scratchPanelFraction, app.scratchPanelOpen ? 'draft' : 'note');
  const fsAvailW = drawerShiftDesktop ? Math.max(320, winW - drawerWidth) : winW;
  const supportsInk = isRole || Platform.OS === 'ios';
  const useNativeRoleCanvas = supportsInk && nativeAvailable;
  const inkPage = readerInkPage(pageKind, page);
  const stageW = useNativeRoleCanvas ? fsAvailW : Math.round(fsAvailW * 0.92);
  const stageH = useNativeRoleCanvas ? winH : Math.round(winH * 0.88);

  const pageKey = `${pageKind}_${page}`;
  const paperTone = app.paperTone ?? 'orig';
  const resolvedNight = paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : app.night;
  const activeTool = app.readerNotes?.tool ?? 'off';
  const penActive = Platform.OS !== 'ios' && isRole && !nativeAvailable && fsPenOpen && activeTool !== 'off';

  const pageDrag = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const isZoomedSV = useSharedValue(0);
  const penActiveSV = useSharedValue(penActive ? 1 : 0);

  useEffect(() => {
    isZoomedSV.value = isZoomed ? 1 : 0;
  }, [isZoomed, isZoomedSV]);

  useEffect(() => {
    penActiveSV.value = penActive ? 1 : 0;
  }, [penActive, penActiveSV]);

  useEffect(() => {
    setClearedTick(0);
    setIsZoomed(false);
    scale.value = 1;
    savedScale.value = 1;
    tx.value = 0;
    ty.value = 0;
    savedTx.value = 0;
    savedTy.value = 0;
    dismissY.value = 0;
    transformRef.current = { scale: 1, tx: 0, ty: 0 };
  }, [page, scale, savedScale, tx, ty, savedTx, savedTy, dismissY]);

  useEffect(() => {
    if (!isRole || typeof PencilKitBridge?.preloadDrawings !== 'function') return;
    const keys = [-2, -1, 0, 1, 2]
      .map((d) => page + d)
      .filter((n) => n >= 1 && n <= maxPage)
      .map((n) => `${pageKind}_${n}`);
    if (keys.length > 0) {
      void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, keys);
    }
  }, [app.pencilSessionKey, app.pencilRoleKey, isRole, maxPage, page, pageKind]);

  const syncTransformToJs = useCallback((sVal: number, xVal: number, yVal: number) => {
    transformRef.current = { scale: sVal, tx: xVal, ty: yVal };
  }, []);

  useAnimatedReaction(
    () => [scale.value, tx.value, ty.value] as const,
    ([sVal, xVal, yVal]) => {
      runOnJS(syncTransformToJs)(sVal, xVal, yVal);
    },
  );

  // The notes drawer can select another page after the UI thread queued a turn.
  // Keep the token across unrelated renders, but not after a jump or unmount.
  const source = useMemo(() => ({ externalPage, maxPage }), [externalPage, maxPage]);
  const activeSource = useRef<typeof source | null>(null);
  React.useLayoutEffect(() => {
    activeSource.current = source;
    return () => { activeSource.current = null; };
  }, [source]);

  const stepPage = useCallback(
    (dir: number) => {
      if (source !== activeSource.current) return;
      const next = page + dir;
      if (next >= 1 && next <= maxPage) {
        if (Platform.OS !== 'web') void Haptics.selectionAsync();
        setPage(next);
        onChangePage(next);
      }
    },
    [maxPage, onChangePage, page, source],
  );

  const toggleControls = useCallback(() => {
    setControlsVisible((v) => !v);
  }, []);

  const resetZoomAll = useCallback(() => {
    playSfx('tap');
    setIsZoomed(false);
    scale.value = withSpring(1);
    savedScale.value = 1;
    tx.value = withSpring(0);
    ty.value = withSpring(0);
    savedTx.value = 0;
    savedTy.value = 0;
    if (useNativeRoleCanvas) {
      void PencilKitBridge.resetZoom(pageKey);
    }
  }, [pageKey, savedScale, savedTx, savedTy, scale, tx, ty, useNativeRoleCanvas]);

  const pinch = attachStylusGuard(
    Gesture.Pinch()
      .onUpdate((e) => {
        'worklet';
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        const nextScale = Math.min(4, Math.max(1, savedScale.value * e.scale));
        scale.value = nextScale;
        const zoomedNow = nextScale > 1.05 ? 1 : 0;
        if (zoomedNow !== isZoomedSV.value) {
          isZoomedSV.value = zoomedNow;
          runOnJS(setIsZoomed)(zoomedNow === 1);
        }
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          scale.value = savedScale.value;
          tx.value = savedTx.value;
          ty.value = savedTy.value;
          isZoomedSV.value = savedScale.value > 1.05 ? 1 : 0;
          runOnJS(setIsZoomed)(isZoomedSV.value === 1);
          return;
        }
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        savedScale.value = scale.value;
        if (scale.value <= 1.02) {
          scale.value = withSpring(1);
          savedScale.value = 1;
          tx.value = withSpring(0);
          ty.value = withSpring(0);
          savedTx.value = 0;
          savedTy.value = 0;
          isZoomedSV.value = 0;
          runOnJS(setIsZoomed)(false);
        }
      }),
  );

  // Resolve the easing on JS before the gesture worklet runs on the UI thread.
  const exitPageTiming = timing('common.fadeFast');
  const enterPageTiming = timing('common.settle200');
  const fallbackPanBase = Gesture.Pan()
    .activeOffsetX([-7, 7])
    .failOffsetY([-16, 16]);
  const pan = attachStylusGuard(
    (penActive && typeof (fallbackPanBase as { minPointers?: (n: number) => typeof fallbackPanBase }).minPointers === 'function'
      ? (fallbackPanBase as unknown as { minPointers: (n: number) => typeof fallbackPanBase }).minPointers(2)
      : fallbackPanBase
    )
      .onUpdate((e) => {
        'worklet';
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        if (scale.value > 1.05) {
          tx.value = savedTx.value + e.translationX;
          ty.value = savedTy.value + e.translationY;
        } else if (penActiveSV.value === 0) {
          ty.value = e.translationY;
          const ok = e.translationX < 0 ? page < maxPage : page > 1;
          pageDrag.value = ok ? e.translationX : e.translationX * 0.3;
        }
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          tx.value = savedTx.value;
          ty.value = savedTy.value;
          pageDrag.value = withSpring(0, MOTION.springConfig);
          return;
        }
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        if (scale.value > 1.05) {
          savedTx.value = tx.value;
          savedTy.value = ty.value;
        } else if (penActiveSV.value === 0) {
          if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) {
            runOnJS(onClose)();
            return;
          }
          const dir = e.translationX < -60 || e.velocityX < -500 ? 1 : e.translationX > 60 || e.velocityX > 500 ? -1 : 0;
          const next = page + dir;
          if (dir !== 0 && next >= 1 && next <= maxPage) {
            pageDrag.value = withTiming(-dir * fsAvailW, exitPageTiming, (finished) => {
              if (!finished) return;
              runOnJS(stepPage)(dir);
              pageDrag.value = dir * fsAvailW;
              pageDrag.value = withTiming(0, enterPageTiming);
            });
          } else {
            pageDrag.value = withSpring(0, MOTION.springConfig);
          }
          ty.value = withSpring(0);
        }
      }),
  );

  // 原生 iPad 全屏模式下，1.0x 时用外层 Pan 左右切页（放大后锁定，交给原生 UIScrollView 漫游）
  const nativePageSwipe = attachStylusGuard(
    Gesture.Pan()
      .activeOffsetX([-7, 7])
      .failOffsetY([-24, 24])
      .onUpdate((e) => {
        'worklet';
        if (isZoomedSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        const ok = e.translationX < 0 ? page < maxPage : page > 1;
        pageDrag.value = ok ? e.translationX : e.translationX * 0.3;
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          pageDrag.value = withSpring(0, MOTION.springConfig);
          return;
        }
        if (isZoomedSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        const dir = e.translationX < -64 || e.velocityX < -520 ? 1 : e.translationX > 64 || e.velocityX > 520 ? -1 : 0;
        const next = page + dir;
        if (dir !== 0 && next >= 1 && next <= maxPage) {
          pageDrag.value = withTiming(-dir * fsAvailW, exitPageTiming, (finished) => {
            if (!finished) return;
            runOnJS(stepPage)(dir);
            pageDrag.value = dir * fsAvailW;
            pageDrag.value = withTiming(0, enterPageTiming);
          });
        } else {
          pageDrag.value = withSpring(0, MOTION.springConfig);
        }
      }),
  );

  const doubleTap = attachStylusGuard(
    Gesture.Tap()
      .numberOfTaps(2)
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) return;
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        if (scale.value > 1.05) {
          scale.value = withSpring(1);
          savedScale.value = 1;
          tx.value = withSpring(0);
          ty.value = withSpring(0);
          savedTx.value = 0;
          savedTy.value = 0;
          isZoomedSV.value = 0;
          runOnJS(setIsZoomed)(false);
        } else {
          scale.value = withSpring(2.5);
          savedScale.value = 2.5;
          isZoomedSV.value = 1;
          runOnJS(setIsZoomed)(true);
        }
      }),
  );

  const containedRect = computeContainedPageRect(stageW, stageH, DEFAULT_PAGE_ASPECT);
  const pageHitLeft = (fsAvailW - stageW) / 2 + containedRect.x;
  const pageHitTop = (winH - stageH) / 2 + containedRect.y;
  const pageHitRight = pageHitLeft + containedRect.width;
  const pageHitBottom = pageHitTop + containedRect.height;

  const singleTapRaw = Gesture.Tap();
  const singleTap = attachStylusGuard(
    (typeof (singleTapRaw as { requireExternalGestureToFail?: (g: unknown) => typeof singleTapRaw }).requireExternalGestureToFail === 'function'
      ? singleTapRaw.requireExternalGestureToFail(doubleTap)
      : singleTapRaw
    ).onEnd((e, ok) => {
      'worklet';
      if (ok === false) return;
      if (e.pointerType === STYLUS_POINTER_TYPE) return;
      if (scale.value > 1.05) {
        runOnJS(resetZoomAll)();
        return;
      }
      const inPage =
        e.x >= pageHitLeft &&
        e.x <= pageHitRight &&
        e.y >= pageHitTop &&
        e.y <= pageHitBottom;
      if (inPage && supportsInk) {
        runOnJS(toggleControls)();
      } else {
        runOnJS(onClose)();
      }
    }),
  );

  const composed = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  const imgAnim = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value + pageDrag.value },
      { translateY: ty.value + dismissY.value },
      { scale: scale.value },
    ],
  }));

  const nativeStageAnim = useAnimatedStyle(() => ({
    transform: [
      { translateX: pageDrag.value },
      { translateY: dismissY.value },
    ],
  }));

  const fullDesc = pageImageSource(app, pageKind, page, { full: true });
  const stdDesc = pageImageSource(app, pageKind, page);
  const fullSrc = resolveImageSource(fullDesc);
  const stdSrc = resolveImageSource(stdDesc);
  const fullUri = fullDesc.kind === 'uri' ? (fullDesc.uri ?? null) : null;
  const stdUri = stdDesc.kind === 'uri' ? (stdDesc.uri ?? null) : null;

  const strokes = app.readerNotes?.strokesFor?.(inkPage) ?? [];
  const pageIsCleared = clearedTick > 0 && strokes.length === 0 && eraseProgress === 0;
  const topBarTop = Math.max(insets.top + 12, 20);
  const flashRimMotion = useMemo(
    () => (flashRim ? designAnimation('t4s3flash', '#t4s3 .pp.flash .flash-rim', { reducedMotion }) : null),
    [flashRim, flashRimKey, reducedMotion],
  );

  const mapPointToNorm = (x: number, y: number) => {
    const { scale: curS, tx: curTx, ty: curTy } = transformRef.current;
    return screenPointToNormalizedPagePoint({
      touchX: x,
      touchY: y,
      rootWidth: fsAvailW,
      rootHeight: winH,
      stageWidth: stageW,
      stageHeight: stageH,
      scale: curS,
      tx: curTx,
      ty: curTy,
      pageAspect: DEFAULT_PAGE_ASPECT,
    });
  };

  const handleFallbackInkStart = (x: number, y: number) => {
    if ((app.readerNotes?.tool ?? 'off') === 'off') {
      app.readerNotes?.selectTool?.('pen');
    }
    if (Platform.OS !== 'ios' && !fsPenOpen) setFsPenOpen(true);
    const norm = mapPointToNorm(x, y);
    setClearedTick(0);
    if (app.readerNotes?.tool === 'eraser') {
      app.readerNotes.eraseNear?.(inkPage, norm);
    } else {
      app.readerNotes?.beginStroke?.(inkPage, norm.x, norm.y, 1, 1);
    }
  };

  const handleFallbackInkMove = (x: number, y: number) => {
    const norm = mapPointToNorm(x, y);
    if (app.readerNotes?.tool === 'eraser') {
      app.readerNotes.eraseNear?.(inkPage, norm);
    } else {
      app.readerNotes?.extendStroke?.(norm.x, norm.y, 1, 1);
    }
  };

  const handleClearFullscreenPage = () => {
    setEraseProgress(0);
    setClearedTick((v) => v + 1);
    app.readerNotes?.clearPageStrokes?.(inkPage);
    void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, pageKey);
  };

  const handleNativeMarginPress = () => {
    if (isZoomed) {
      resetZoomAll();
    } else {
      onClose();
    }
  };

  return (
    <View
      style={styles.fsRoot}
      testID="fullscreen-reader-overlay"
      onAccessibilityEscape={onClose}
      accessibilityActions={[{ name: 'escape', label: '关闭全屏阅读' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'escape') {
          onClose();
        }
      }}
    >
      <View
        ref={stageContainerRef}
        style={[
          styles.fsStageContainer,
          drawerShiftDesktop ? { width: fsAvailW, left: 0 } : StyleSheet.absoluteFill,
        ]}
      >
        {useNativeRoleCanvas ? (
          <GestureDetector gesture={nativePageSwipe}>
            <Animated.View style={[styles.fsNativeWrap, { width: stageW, height: stageH }, nativeStageAnim]}>
              <NativePencilCanvas
                sessionKey={app.pencilSessionKey}
                roleId={app.pencilRoleKey}
                pageKey={pageKey}
                imageUrl={fullUri ?? stdUri}
                placeholderUrl={stdUri}
                deviceHeader={app.api?.device}
                secretHeader={app.api?.secret}
                nightMode={resolvedNight}
                paperTone={paperTone}
                eraseProgress={eraseProgress}
                zoomEnabled
                tapEnabled
                dismissEnabled
                interactive
                contentFit="contain"
                aspectRatio={DEFAULT_PAGE_ASPECT}
                showToolPicker={app.pencilToolPickerVisible}
                placeholderSource={stdSrc ?? fullSrc}
                onZoomChanged={(z) => setIsZoomed(z)}
                onTap={toggleControls}
                onPencilTouch={() => {
                  app.setPencilToolPickerVisible(true);
                }}
                onDismissDragUpdate={(dy) => {
                  dismissY.value = Math.max(0, dismissY.value + dy);
                }}
                onDismissDragEnd={(vy) => {
                  if (dismissY.value > 110 || vy > 800) {
                    onClose();
                  } else {
                    dismissY.value = withSpring(0, MOTION.springConfig);
                  }
                }}
              />
              {containedRect.y > 1 ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="关闭全屏阅读"
                    onPress={handleNativeMarginPress}
                    style={{ position: 'absolute', left: 0, right: 0, top: 0, height: containedRect.y }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="关闭全屏阅读"
                    onPress={handleNativeMarginPress}
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      top: containedRect.y + containedRect.height,
                      bottom: 0,
                    }}
                  />
                </>
              ) : null}
              {containedRect.x > 1 ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="关闭全屏阅读"
                    onPress={handleNativeMarginPress}
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: containedRect.y,
                      width: containedRect.x,
                      height: containedRect.height,
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="关闭全屏阅读"
                    onPress={handleNativeMarginPress}
                    style={{
                      position: 'absolute',
                      left: containedRect.x + containedRect.width,
                      right: 0,
                      top: containedRect.y,
                      height: containedRect.height,
                    }}
                  />
                </>
              ) : null}
            </Animated.View>
          </GestureDetector>
        ) : (
          <GestureDetector gesture={composed}>
            <View style={styles.fsGestureRoot}>
              <Animated.View style={[styles.fsStage, { width: stageW, height: stageH }, imgAnim]}>
              {supportsInk ? (
                <NativePencilCanvas
                  sessionKey={app.pencilSessionKey}
                  roleId={app.pencilRoleKey}
                  pageKey={pageKey}
                  imageUrl={fullUri ?? stdUri}
                  placeholderUrl={stdUri}
                  deviceHeader={app.api?.device}
                  secretHeader={app.api?.secret}
                  nightMode={resolvedNight}
                  paperTone={paperTone}
                  eraseProgress={eraseProgress}
                  zoomEnabled={false}
                  tapEnabled={false}
                  interactive={false}
                  contentFit="contain"
                  aspectRatio={DEFAULT_PAGE_ASPECT}
                  containerWidth={stageW}
                  containerHeight={stageH}
                  placeholderSource={fullSrc ?? stdSrc}
                  fallbackStrokes={strokes}
                  inkNotes={app.readerNotes}
                  inkPage={inkPage}
                />
              ) : (
                <NightFilterImage
                  source={fullSrc ?? stdSrc}
                  nightMode={app.night}
                  paperTone={paperTone}
                  contentFit="contain"
                  style={styles.fsImage}
                />
              )}
              {flashRim ? (
                <MotionView
                  key={flashRimKey}
                  testID="fs-page-flash-rim"
                  pointerEvents="none"
                  style={[
                    {
                      position: 'absolute',
                      left: containedRect.x,
                      top: containedRect.y,
                      width: containedRect.width,
                      height: containedRect.height,
                      borderColor: palette.brass,
                      borderWidth: 2.5,
                      borderRadius: 6,
                    },
                    flashRimMotion,
                  ]}
                />
              ) : null}
              </Animated.View>
            </View>
          </GestureDetector>
        )}

        {/* 非原生全屏手绘捕获层（置于 fsStageContainer 之上，原生端仅认笔，Web 端可用鼠标） */}
        {supportsInk && !useNativeRoleCanvas && ((Platform.OS !== 'web' && !nativeAvailable) || (Platform.OS === 'web' && penActive)) ? (
          <StylusInkOverlay
            testID="fs-fallback-ink-pad"
            allowWebMouse={penActive}
            onStrokeStart={handleFallbackInkStart}
            onStrokeMove={handleFallbackInkMove}
            onStrokeEnd={() => {
              app.readerNotes?.endStroke?.();
            }}
          />
        ) : null}

        {/* 非原生全屏左侧笔工具条 */}
        {isRole && Platform.OS !== 'ios' && !nativeAvailable && fsPenOpen ? (
          <View style={[styles.fsPensWrap, { top: topBarTop + 58, left: 20 }]}>
            <PensBar
              pageNum={page}
              pageKey={pageKey}
              testIdPrefix="fs-pen"
              onStartDrawing={() => setClearedTick(0)}
            />
          </View>
        ) : null}
      </View>

      {/* 顶部悬浮极简液态玻璃工具栏 */}
      {controlsVisible || !supportsInk || fsPenOpen ? (
        <View
          style={[
            styles.fsTopBar,
            {
              top: topBarTop,
              left: 20,
              right: drawerShiftDesktop ? drawerWidth + 12 : 20,
            },
          ]}
          pointerEvents="box-none"
        >
          <View style={styles.fsTopLeft}>
            <GlassSurface borderRadius={19} style={styles.fsPagePill}>
              <Text
                testID="fs-page-indicator"
                style={[styles.fsPageText, { color: palette.ink }, FONT.tabularNums]}
              >
                第 {page} / {maxPage} 页
              </Text>
            </GlassSurface>
            {isZoomed ? (
              <Pressable
                testID="fs-reset-zoom-btn"
                accessibilityRole="button"
                accessibilityLabel="复位页面缩放为 1.0 倍"
                hitSlop={6}
                onPress={resetZoomAll}
              >
                <GlassSurface borderRadius={19} style={styles.fsPagePill}>
                  <Text style={[styles.fsResetZoomText, { color: palette.brass }, FONT.tabularNums]}>
                    复位 1.0x
                  </Text>
                </GlassSurface>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.fsTopRight}>
            {supportsInk ? (
              <>
                {Platform.OS !== 'ios' || nativeAvailable ? <Pressable
                  testID="fs-pen-btn"
                  accessibilityRole="button"
                  accessibilityLabel={
                    nativeAvailable
                      ? app.pencilToolPickerVisible ? '收起笔盒' : '打开笔盒'
                      : fsPenOpen ? '收起手写笔工具' : '打开手写笔工具'
                  }
                  accessibilityState={{ selected: nativeAvailable ? app.pencilToolPickerVisible : fsPenOpen }}
                  hitSlop={6}
                  onPress={() => {
                    playSfx('tap');
                    if (nativeAvailable) {
                      const next = !app.pencilToolPickerVisible;
                      app.setPencilToolPickerVisible(next);
                      setFsPenOpen(next);
                    } else {
                      const next = !fsPenOpen;
                      setFsPenOpen(next);
                      if (next && (app.readerNotes?.tool ?? 'off') === 'off') {
                        app.readerNotes?.selectTool?.('pen');
                      } else if (!next && (app.readerNotes?.tool ?? 'off') !== 'off') {
                        app.readerNotes?.selectTool?.('off');
                      }
                    }
                  }}
                >
                  <GlassSurface
                    borderRadius={19}
                    tintColor={(nativeAvailable ? app.pencilToolPickerVisible : fsPenOpen) ? designAlpha(palette.brass, 0.22) : undefined}
                    style={[
                      styles.fsToolBtn,
                      (nativeAvailable ? app.pencilToolPickerVisible : fsPenOpen)
                        ? { borderColor: designAlpha(palette.brass, 0.55), borderWidth: 1 }
                        : null,
                    ]}
                  >
                    <AppIcon
                      name="pen"
                      size={16}
                      color={(nativeAvailable ? app.pencilToolPickerVisible : fsPenOpen) ? palette.brass : palette.ink}
                    />
                  </GlassSurface>
                </Pressable> : null}
                <Pressable
                  testID="fs-undo-btn"
                  accessibilityRole="button"
                  accessibilityLabel={`撤销第 ${page} 页笔画`}
                  hitSlop={6}
                  onPress={() => {
                    playSfx('tap');
                    app.readerNotes?.undoStroke?.(inkPage);
                    void PencilKitBridge.undo(pageKey);
                  }}
                >
                  <GlassSurface borderRadius={19} style={styles.fsToolBtn}>
                    <AppIcon name="undo" size={16} color={palette.ink} />
                  </GlassSurface>
                </Pressable>
                <Pressable
                  testID="fs-redo-btn"
                  accessibilityRole="button"
                  accessibilityLabel={`重做第 ${page} 页笔画`}
                  hitSlop={6}
                  onPress={() => {
                    playSfx('tap');
                    app.readerNotes?.redoStroke?.(inkPage);
                    void PencilKitBridge.redo(pageKey);
                  }}
                >
                  <GlassSurface borderRadius={19} style={styles.fsToolBtn}>
                    <AppIcon name="redo" size={16} color={palette.ink} />
                  </GlassSurface>
                </Pressable>
                <HoldButton
                  testID="fs-clear-ink-hold"
                  variant="warn"
                  durationMs={1100}
                  height={38}
                  borderRadius={19}
                  label="清空"
                  doneLabel="已清空"
                  doneFillHidden
                  isDone={pageIsCleared}
                  onProgress={setEraseProgress}
                  onComplete={handleClearFullscreenPage}
                  hitSlop={4}
                  style={{ paddingLeft: 12, paddingRight: 12 }}
                  textStyle={{ fontSize: 12 }}
                />
                {isRole ? <>
                <Pressable
                  testID="fs-note-btn"
                  accessibilityRole="button"
                  accessibilityLabel="打开笔记"
                  accessibilityState={{ selected: Boolean(app.readerNotes?.notebookVisible) }}
                  hitSlop={6}
                  onPress={() => {
                    playSfx('tap');
                    toggleDrawerTab(app, 'note');
                  }}
                >
                  <GlassSurface
                    borderRadius={19}
                    tintColor={app.readerNotes?.notebookVisible ? designAlpha(palette.brass, 0.22) : undefined}
                    style={[
                      styles.fsToolBtn,
                      app.readerNotes?.notebookVisible ? { borderColor: designAlpha(palette.brass, 0.55), borderWidth: 1 } : null,
                    ]}
                  >
                    <AppIcon name="note" size={16} color={app.readerNotes?.notebookVisible ? palette.brass : palette.ink} />
                  </GlassSurface>
                </Pressable>
                <Pressable
                  testID="fs-draft-btn"
                  accessibilityRole="button"
                  accessibilityLabel="打开草稿"
                  accessibilityState={{ selected: Boolean(app.scratchPanelOpen) }}
                  hitSlop={6}
                  onPress={() => {
                    playSfx('tap');
                    toggleDrawerTab(app, 'draft');
                  }}
                >
                  <GlassSurface
                    borderRadius={19}
                    tintColor={app.scratchPanelOpen ? designAlpha(palette.brass, 0.22) : undefined}
                    style={[
                      styles.fsToolBtn,
                      app.scratchPanelOpen ? { borderColor: designAlpha(palette.brass, 0.55), borderWidth: 1 } : null,
                    ]}
                  >
                    <AppIcon name="draft" size={16} color={app.scratchPanelOpen ? palette.brass : palette.ink} />
                  </GlassSurface>
                </Pressable>
                </> : null}
              </>
            ) : null}
          </View>
        </View>
      ) : null}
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
    paddingBottom: 60,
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
  pnoWrap: {
    position: 'absolute',
    bottom: 88,
    alignSelf: 'center',
  },
  pnoText: {
    fontSize: 13,
    letterSpacing: 2.6,
    paddingLeft: 2.6,
    fontVariant: ['tabular-nums'],
  },
  webSealNumBox: {
    height: 190,
    minWidth: 160,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  pageFlashRim: {
    borderWidth: 2,
    zIndex: 60,
  },
  webSealNum: {
    fontSize: 190,
    lineHeight: 190,
    fontWeight: '200',
    textAlign: 'center',
  },
  webSealNumClip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  pensWrap: {
    position: 'absolute',
    left: 36,
    zIndex: 20,
    alignItems: 'flex-start',
    overflow: 'visible',
  },
  clearBarWrap: {
    marginTop: 12,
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
    shadowColor: APP_COLORS.black,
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
    backgroundColor: designAlpha(APP_COLORS.tint0A0406, 0.96),
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsStageContainer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsGestureRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsNativeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsStage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsImage: {
    width: '100%',
    height: '100%',
  },
  fsPensWrap: {
    position: 'absolute',
    zIndex: 56,
  },
  fsTopBar: {
    position: 'absolute',
    zIndex: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  fsTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fsTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fsPagePill: {
    height: 38,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fsPageText: {
    fontSize: 13,
    fontWeight: '500',
  },
  fsResetZoomText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  fsToolBtn: {
    width: 38,
    height: 38,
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
  jumpScroll: {
    maxHeight: 380,
  },
  jhead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  jheadLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 12,
  },
  jtitle: {
    fontSize: 22,
    letterSpacing: 3,
  },
  jsub: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  jclose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpThumbGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    paddingVertical: 2,
  },
  jumpThumbCell: {
    width: '15.05%',
    aspectRatio: 5 / 7,
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.75,
    shadowRadius: 13,
    shadowOffset: { width: 0, height: 6 },
  },
  jseal: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  jsealNum: {
    fontSize: 50,
    fontWeight: '200',
    lineHeight: 54,
  },
  jsealHint: {
    fontSize: 11,
    letterSpacing: 0.9,
  },
  jnumPill: {
    position: 'absolute',
    right: 8,
    bottom: 6,
  },
  jnumText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  offlinePageMissing: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  offlineMissingNum: {
    fontSize: 72,
    fontWeight: '200',
    lineHeight: 76,
  },
  offlineMissingSub: {
    fontSize: 12,
    letterSpacing: 2,
  },
  previewFootWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 14,
    alignItems: 'center',
  },
  previewFootText: {
    fontSize: 11,
    letterSpacing: 2,
    fontVariant: ['tabular-nums'],
  },
  offlineStripWrap: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 18,
  },
  offlineStripGlass: {
    height: 76,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  offlineStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  offlineThumb: {
    width: 46,
    height: 56,
    borderRadius: 7,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineThumbLines: {
    position: 'absolute',
    top: 8,
    left: 6,
    right: 6,
    gap: 4,
  },
  offlineThumbLine: {
    height: 2.5,
    borderRadius: 1.5,
  },
  offlineThumbNum: {
    position: 'absolute',
    fontVariant: ['tabular-nums'],
  },
  tbarWrap: {
    position: 'absolute',
    alignSelf: 'center',
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    zIndex: 18,
  },
  tbarTicks: {
    flex: 1,
    height: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'relative',
  },
  tickHit: {
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  tickLine: {
    width: 2,
    borderRadius: 1,
  },
  tbarCountBtn: {
    minWidth: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  tbarCountText: {
    fontSize: 12,
    letterSpacing: 1,
    fontVariant: ['tabular-nums'],
  },
  mthumb: {
    position: 'absolute',
    bottom: 46,
    width: 54,
    height: 76,
    marginLeft: -27,
    borderRadius: 4,
    borderWidth: 1,
    paddingTop: 9,
    paddingBottom: 6,
    paddingHorizontal: 8,
    justifyContent: 'space-between',
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.78,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
  },
  mthumbLines: {
    gap: 5,
  },
  mthumbLine: {
    height: 3,
    borderRadius: 2,
  },
  mthumbNum: {
    fontSize: 10,
    lineHeight: 11,
    fontWeight: '600',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});

