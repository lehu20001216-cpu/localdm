import { ActionPressable } from '../components/ActionPressable';
import { toggleButtonA11y } from '../components/webAria';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { hitArea, targetFor } from '../theme/touch';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Image,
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
import { friction } from '../data/friction';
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
import { RoleCoverFace } from '../components/RoleCoverFace';
import {
  computeFittedPageDimensions,
  computeJumpAutoScrollY,
  computeJumpGridLayout,
  computeReaderStageLayout,
  readerInkPage,
  resolveInitialCoverState,
  setCoverPosition,
} from '../utils/readerLayout';
import { readerDecision } from '../utils/readerDecision';
import { readerDrag } from '../utils/readerDrag';
import { useNativePencilHistory } from '../utils/useNativePencilHistory';
import { NativePencilCanvas } from '../components/NativePencilCanvas';
import { NightFilterImage } from '../components/NightFilterImage';
import { FallbackInkPad, PensBar } from '../components/PensBar';
import { ReaderCaptureOverlay, type ReaderCaptureAction } from '../components/ReaderCaptureOverlay';
import { StylusInkOverlay } from '../components/StylusInkOverlay';
import { executeReaderCaptureAction } from '../data/readerCapture';
import type { NotebookCropRect } from '../data/readerNotes';
import { DEFAULT_PAGE_ASPECT, computeContainedPageRect, screenPointToNormalizedPagePoint } from '../data/inkGeometry';
import { readerPaging } from '../data/readerPaging';
import { roleIntroImageSource, pageImageSource, pageImageUri, prefetchAdjacentPages } from '../data/pageImages';
import { KINDS, shakeAt, type UnsealKind } from '../components/unseal/kinds';
import { preloadUnsealSfx, playOpenSfx } from '../components/unseal/sfx';
import { NumeralFill } from '../components/unseal/NumeralFill';
import { getMeteorPage } from '../data/meteorPage';
import { UnsealFx } from '../components/unseal/UnsealFx';
import { useAppState } from '../data/AppStateContext';
import { rubberPosition, swipeSpring, swipeTarget, usePagedPosition } from '../utils/pagedPosition';
import {
  carouselOffsetX,
  carouselOpacityAt,
  computeCarouselMetrics,
} from '../utils/carouselLayout';
import { useAppReducedMotion } from '../theme/motion';
import { resolveImageSource } from '../data/fakeAssets';
import { getNativeImageViewerModule, isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { openImageViewerTask } from '../data/imageViewerTask';
import { useTheme } from '../theme/ThemeContext';
import { FONT, MOTION, SHAPE } from '../theme/tokens';
import { SPACE, TYPE_SCALE, LEADING, COLORS, alpha as designAlpha, dur } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { DesignGlowLayer } from '../components/DesignOverlayLayers';
import type { ReaderBinding } from './ReaderPort';
import { BookView } from './BookView';
import { BookTransition } from './BookTransition';
import { playSfx } from '../utils/sfx';
import { APP_COLORS } from '../theme/appColors';

const STYLUS_POINTER_TYPE = (PointerType as unknown as { STYLUS?: number } | undefined)?.STYLUS ?? 1;

function attachStylusGuard<T>(gesture: T, maxTouches?: number): T {
  const candidate = gesture as T & {
    onTouchesDown?: (cb: (e: { pointerType?: number; numberOfTouches?: number }, mgr: { fail: () => void }) => void) => T;
  };
  if (typeof candidate.onTouchesDown === 'function') {
    candidate.onTouchesDown((e, mgr) => {
      'worklet';
      if (e.pointerType === STYLUS_POINTER_TYPE || (maxTouches && (e.numberOfTouches ?? 1) > maxTouches)) {
        mgr.fail();
      }
    });
  }
  return gesture;
}

/** A visual window on the current page; taps still belong to the existing jump action. */
function PageLocator({ active, count, opened }: { active: number; count: number; opened: number }) {
  const palette = useTheme();
  const visible = Math.min(count, 9);
  const first = Math.max(0, Math.min(active - 4, count - visible));
  return (
    <View pointerEvents="none" style={styles.locator}>
      {Array.from({ length: visible }, (_, index) => {
        const page = first + index;
        const edge = (first > 0 && index === 0) || (first + visible < count && index === visible - 1);
        return (
          <View key={page} style={[styles.pageDot, {
            backgroundColor: page === active ? palette.brass : palette.ink,
            opacity: page === active ? 1 : page < opened ? 0.46 : 0.17,
            transform: [{ scale: edge ? 0.55 : 1 }],
          }]} />
        );
      })}
    </View>
  );
}

export function ReaderScreen({
  mode,
  renderFrame,
  modalBackdrop = false,
}: {
  mode: 'role' | 'manual';
  modalBackdrop?: boolean;
  renderFrame?: (binding: ReaderBinding) => React.ReactNode;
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
  const isPortrait = winW < winH;
  const insets = useSafeAreaInsets();
  const topPad = insets.top > 0 ? insets.top : isPortrait ? 24 : 36;

  const [meteorPage, setMeteorPage] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void getMeteorPage(app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount).then(page => { if (active) setMeteorPage(page); });
    return () => { active = false; };
  }, [app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount]);
  const restoreSplitOnCloseRef = useRef(false);
  const bookView = app.readingLayout === 'spread';
  const [bookTransition, setBookTransition] = useState<'enter' | 'exit' | null>(null);
  const [liveMorphMode, setLiveMorphMode] = useState<'enter' | 'exit' | null>(null);
  const morphProgressSV = useSharedValue(app.readingLayout === 'spread' ? 1 : 0);
  const morphPinchStarted = useSharedValue(0);
  const morphLastJsP = useSharedValue(-1);
  const syncMorphToApp = useCallback((p: number) => {
    app.setBookMorphProgress(p);
  }, [app]);
  const syncMorphProgress = useCallback((p: number) => {
    morphProgressSV.value = p;
    app.setBookMorphProgress(p);
  }, [app, morphProgressSV]);

  const useFrame = !!renderFrame;
  const morphEpochRef = useRef(0);
  const livePinchSessionRef = useRef<'enter' | 'exit' | null>(null);
  const finishBookTransition = useCallback((entered?: boolean) => {
    livePinchSessionRef.current = null;
    morphEpochRef.current += 1;
    const nextEntered = entered ?? (bookTransition === 'enter');
    if (nextEntered) {
      app.setReadingLayout('spread');
    } else if (app.readingLayout === 'spread') {
      app.setReadingLayout('orig');
    }
    app.setBookMorphProgress(nextEntered ? 1 : 0);
    morphProgressSV.value = nextEntered ? 1 : 0;
    setBookTransition(null);
    setLiveMorphMode(null);
  }, [app, bookTransition, morphProgressSV]);

  const finishBookTransitionForEpoch = useCallback((epoch: number, entered: boolean) => {
    if (!viewerMounted.current || epoch !== morphEpochRef.current) return;
    finishBookTransition(entered);
  }, [finishBookTransition]);

  const enterBookView = useCallback(() => {
    livePinchSessionRef.current = null;
    const epoch = ++morphEpochRef.current;
    setLiveMorphMode('enter');
    setBookTransition('enter');
    morphProgressSV.value = 0;
    app.setBookMorphProgress(0);
    morphProgressSV.value = withTiming(
      1,
      timing('common.deal'),
      (done) => {
        'worklet';
        runOnJS(finishBookTransitionForEpoch)(epoch, Boolean(done));
      },
    );
  }, [app, finishBookTransitionForEpoch, morphProgressSV]);

  const exitBookView = useCallback(() => {
    livePinchSessionRef.current = null;
    const epoch = ++morphEpochRef.current;
    app.setBookViewOpen(false);
    setLiveMorphMode('exit');
    setBookTransition('exit');
    morphProgressSV.value = 1;
    morphProgressSV.value = withTiming(
      0,
      timing('common.deal'),
      () => {
        'worklet';
        runOnJS(finishBookTransitionForEpoch)(epoch, false);
      },
    );
  }, [app, finishBookTransitionForEpoch, morphProgressSV]);

  const beginLivePinchEnter = useCallback(() => {
    livePinchSessionRef.current = 'enter';
    morphEpochRef.current += 1;
    setLiveMorphMode('enter');
    setBookTransition(null);
  }, []);

  const endLivePinchEnter = useCallback((shouldEnter: boolean) => {
    if (livePinchSessionRef.current !== 'enter') return;
    livePinchSessionRef.current = null;
    const epoch = ++morphEpochRef.current;
    const target = shouldEnter ? 1 : 0;
    setBookTransition('enter');
    morphProgressSV.value = withTiming(
      target,
      shouldEnter ? timing('common.deal') : timing('common.stackIn'),
      (done) => {
        'worklet';
        runOnJS(finishBookTransitionForEpoch)(epoch, done ? shouldEnter : false);
      },
    );
  }, [finishBookTransitionForEpoch, morphProgressSV]);

  const beginLivePinchExit = useCallback(() => {
    livePinchSessionRef.current = 'exit';
    morphEpochRef.current += 1;
    app.setBookViewOpen(false);
    setLiveMorphMode('exit');
    setBookTransition(null);
  }, [app]);

  const endLivePinchExit = useCallback((shouldExit: boolean) => {
    if (livePinchSessionRef.current !== 'exit') return;
    livePinchSessionRef.current = null;
    const epoch = ++morphEpochRef.current;
    const target = shouldExit ? 0 : 1;
    setBookTransition('exit');
    if (!shouldExit) app.setBookViewOpen(true);
    morphProgressSV.value = withTiming(
      target,
      shouldExit ? timing('common.deal') : timing('common.stackIn'),
      () => {
        'worklet';
        runOnJS(finishBookTransitionForEpoch)(epoch, !shouldExit);
      },
    );
  }, [app, finishBookTransitionForEpoch, morphProgressSV]);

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
  const viewerCurrent = useRef<(() => boolean) | null>(null);
  useAndroidBack(60, jumpOpen, () => {
    setJumpVisible(false);
    return true;
  });
  const closeFullscreen = useCallback(() => {
    setViewerPage(null);
    if (viewerCurrent.current?.()) app.toggleImmersive(false);
    viewerCurrent.current = null;
    if (restoreSplitOnCloseRef.current) {
      restoreSplitOnCloseRef.current = false;
      app.setPersonalBoardOpen?.(true);
    }
  }, [app]);
  useAndroidBack(90, viewerPage !== null, () => {
    closeFullscreen();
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
  const { count, opened, current, sourcePage } = readerPaging(app, pageKind);
  const pageCount = isRole
    ? Math.max(1, count)
    : showTruth
      ? Math.max(1, app.truthPageCount)
      : Math.max(1, app.handbookPageCount);
  const currentPage = isRole
    ? current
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
    if (notes.lastClearedPage === sourcePage(currentPage)) setPageClearedTick((value) => value + 1);
  }, [app.readerNotes, clearRevision, currentPage, sourcePage]);
  const pageStrokesForCurrent = app.readerNotes?.strokesFor?.(sourcePage(currentPage)) ?? [];
  const pageIsCleared =
    pageClearedTick > 0 && pageStrokesForCurrent.length === 0 && effectiveEraseProgress === 0;
  const openedPages = isRole ? opened : pageCount;
  const coverRole = isRole
    ? (app.myRole ?? app.catalog?.roles?.find((r) => r.roleId === app.myRoleId) ?? null)
    : null;
  const hasRoleCover = Boolean(isRole && coverRole?.publicImageUrl);
  // 带会话凭据的封面图按来源对象触发下载；不要在每次控场刷新时重取旧局图片。
  const coverId = coverRole?.roleId;
  const coverImage = coverRole?.publicImageUrl;
  const { api, online, readerAuthorizationPending, readerCache, networkImageVersion } = app;
  const coverSrc = useMemo(() => {
    if (!coverId || !coverImage || readerAuthorizationPending) return null;
    return resolveImageSource(roleIntroImageSource(
      { api, online, readerAuthorizationPending, readerCache, networkImageVersion }, coverId, coverImage,
    ));
  }, [api, online, readerAuthorizationPending, readerCache, networkImageVersion, coverId, coverImage]);
  const coverScopeKey = isRole
    ? `${app.sessionId ?? app.pencilSessionKey ?? ''}|${app.generation ?? app.catalog?.generation ?? 0}|${app.myRoleId ?? app.pencilRoleKey ?? ''}|${app.taskIdentityEpoch ?? 0}`
    : '';
  const [showingCover, setShowingCoverState] = useState<boolean>(() =>
    resolveInitialCoverState(coverScopeKey, hasRoleCover, currentPage, openedPages),
  );
  const setCoverVisible = useCallback(
    (next: boolean) => {
      const resolved = Boolean(hasRoleCover && next);
      setShowingCoverState(resolved);
      if (coverScopeKey) setCoverPosition(coverScopeKey, resolved);
    },
    [coverScopeKey, hasRoleCover],
  );
  useEffect(() => {
    setShowingCoverState(
      resolveInitialCoverState(coverScopeKey, hasRoleCover, currentPage, openedPages),
    );
    // Re-evaluate initial cover state when switching role/session or cover availability.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverScopeKey, hasRoleCover, openedPages]);
  useEffect(() => {
    if (!hasRoleCover) {
      setShowingCoverState(false);
      return;
    }
    if (currentPage > 1) {
      setShowingCoverState(false);
      if (coverScopeKey) setCoverPosition(coverScopeKey, false);
    }
  }, [coverScopeKey, currentPage, hasRoleCover]);
  const prevFlashTickRef = useRef(flashTick);
  useEffect(() => {
    if (flashTick > prevFlashTickRef.current) {
      prevFlashTickRef.current = flashTick;
      setCoverVisible(false);
    }
  }, [flashTick, setCoverVisible]);
  const effectiveShowingCover = Boolean(isRole && hasRoleCover && showingCover && currentPage <= 1);
  const minPage = isRole && hasRoleCover ? 0 : 1;
  // 跳到下一张封页只移动视口；绝不能把尚未拆开的页码报给电脑。
  const [sealVisit, setSealVisit] = useState<{ scope: string; at: number; n: number } | null>(null);
  const nextSeal = isRole && sealVisit?.scope === coverScopeKey && sealVisit.at === currentPage
    && sealVisit.n === openedPages + 1 && sealVisit.n <= pageCount ? sealVisit.n : null;
  const displayPage = effectiveShowingCover ? 0 : (nextSeal ?? currentPage);
  const { position: pagePosition, settle: settlePage } = usePagedPosition(displayPage, pageKind, manualScrubbing);
  const viewerKind = useRef(pageKind);
  viewerKind.current = pageKind;
  // A late fullscreen action must not update a replacement session or role.
  useEffect(() => {
    if (viewerPage !== null && !viewerCurrent.current?.()) {
      viewerCurrent.current = null;
      setViewerPage(null);
    }
  }, [viewerPage, app.api, app.sessionId, app.generation, app.myRoleId, app.taskIdentityEpoch, pageKind]);

  const setCurrentPage = (p: number) => {
    if (renderFrame) setSealVisit(null);
    const clamped = Math.min(pageCount, Math.max(1, p));
    if (isRole) {
      // 门页只移动视口，不把尚未拆开的正文写成阅读进度。
      if (clamped <= readerPaging(app).opened) app.setPage(sourcePage(clamped));
    }
    else if (showTruth) app.setTruthPage(clamped);
    else app.setHandbookPage(clamped);
  };

  // 切换页码时后台静默预加载相邻页（page - 1 / +1 / +2）及角色本原生手写笔迹，受并发背压约束且翻页立即取消过期请求。
  useEffect(() => {
    const maxImagePage = pageKind === 'handbook' ? app.handbookImagePageCount : pageCount;
    const candidates = [currentPage - 1, currentPage + 1, currentPage + 2]
      .filter((p) => p >= 1 && p <= maxImagePage && (!isRole || p <= openedPages));
    if (isRole && typeof PencilKitBridge?.preloadDrawings === 'function') {
      const drawingKeys = [-2, -1, 0, 1, 2]
        .map((d) => currentPage + d)
        .filter((p) => p >= 1 && p <= pageCount && p <= openedPages)
        .map((p) => `${pageKind}_${sourcePage(p)}`);
      if (drawingKeys.length > 0) {
        void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, drawingKeys);
      }
    }
    if (typeof prefetchAdjacentPages !== 'function') return undefined;
    return prefetchAdjacentPages(app, pageKind, candidates.map(sourcePage), { scope: `reader:${pageKind}` });
  }, [app, app.online, app.networkImageVersion, app.pencilSessionKey, app.pencilRoleKey, currentPage, isRole, openedPages, pageCount, pageKind, sourcePage]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = (msg: string) => {
    if (!mountedRef.current) return;
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      if (mountedRef.current) setToastMsg(null);
    }, 2400);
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
    const target = penBarOpen && !app.immersive ? 0 : -140;
    penBarX.value = reducedMotion ? target : withSpring(target, MOTION.springConfig);
  }, [penBarOpen, app.immersive, penBarX, reducedMotion]);

  const penBarShown = penBarOpen && !app.immersive;
  const penBarStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: penBarX.value }],
    opacity: penBarShown ? 1 : 0,
  }));

  const splitPersonalBoard = Boolean(isRole && app.personalBoardOpen && !isPortrait);
  const effectiveW = splitPersonalBoard ? Math.round(winW / 2) : winW;
  const stageScale = Math.min(effectiveW / 1180, winH / 820);
  const portraitScale = Math.min(effectiveW / 820, winH / 1180);
  const manualScale = isPortrait ? portraitScale : stageScale;

  const isPreviewSettings = isRole && app.readingSheetOpen && !bookView;
  const offlineStripShown = Boolean(
    isRole && !bookView && !isPreviewSettings && (!app.online || reconnectStripLatched),
  );
  const isPortraitRoleFull = !renderFrame && isRole && isPortrait && !isPreviewSettings && !offlineStripShown && !bookView;

  const isModalBackdrop = isRole && modalBackdrop && !isPortrait && !bookView && !isPreviewSettings && !offlineStripShown;

  const resolveSourceAspectRatio = (src: ReturnType<typeof resolveImageSource>): number | null => {
    if (!src) return null;
    if (typeof src === 'number') {
      const resolved = typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(src) : null;
      if (
        resolved &&
        typeof resolved.width === 'number' &&
        typeof resolved.height === 'number' &&
        resolved.width > 0 &&
        resolved.height > 0
      ) {
        return resolved.width / resolved.height;
      }
      return null;
    }
    if (
      typeof src === 'object' &&
      typeof src.width === 'number' &&
      typeof src.height === 'number' &&
      src.width > 0 &&
      src.height > 0
    ) {
      return src.width / src.height;
    }
    return null;
  };

  const [manualPageAspects, setManualPageAspects] = useState<Record<string, number>>({});
  const recordManualPageAspect = useCallback((aspectKey: string, imgW: number, imgH: number) => {
    if (!(imgW > 0 && imgH > 0)) return;
    const ratio = imgW / imgH;
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    setManualPageAspects((prev) => {
      const existing = prev[aspectKey];
      if (existing !== undefined && Math.abs(existing - ratio) < 0.002) return prev;
      return { ...prev, [aspectKey]: ratio };
    });
  }, []);

  const activeManualAspect = useMemo(() => {
    if (isRole) return null;
    const activeSrcNum = sourcePage(displayPage);
    const key = `${pageKind}_${activeSrcNum}`;
    if (manualPageAspects[key] !== undefined) return manualPageAspects[key]!;
    const activeSrc = resolveImageSource(pageImageSource(app, pageKind, activeSrcNum));
    return resolveSourceAspectRatio(activeSrc);
  }, [app, displayPage, isRole, manualPageAspects, pageKind, sourcePage]);

  const fit = !!renderFrame && app.readingLayout === 'fit';
  const size = Math.max(0.6, Math.min(1.25, isPortrait
    ? Math.min(winW / 834, winH / 1194) : Math.min(winW / 1194, winH / 834)));
  const frameStageLayout = computeReaderStageLayout({
    width: effectiveW,
    height: winH,
    dt: Math.max(0, insets.top - 12),
    db: Math.max(0, insets.bottom - 8),
    dl: Math.max(0, insets.left),
    dr: Math.max(0, insets.right),
    layout: fit ? 'fit' : 'one',
    penBarOpen: !isNativePencilKitAvailable() && penBarOpen,
    hasStageUnsealBar: isRole && Boolean(app.currentStageUnsealInfo),
    scale: size,
    pageAspectRatio: activeManualAspect,
  });
  const centerH = renderFrame && !offlineStripShown
    ? fit ? frameStageLayout.fitHeight : frameStageLayout.pageHeight
    : isPreviewSettings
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

  const centerW = renderFrame && !offlineStripShown
    ? fit ? frameStageLayout.fitWidth : frameStageLayout.pageWidth
    : isPreviewSettings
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

  const sideScale = renderFrame && !offlineStripShown ? 0.82 : isPreviewSettings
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

  const sideGap = Math.max(20, Math.min(44, Math.round(centerW * 0.06)));
  const carouselMetrics = computeCarouselMetrics({
    centerW,
    sideScale,
    minGap: sideGap,
    maxVisibleSide: 1,
    dark: palette.isDark,
  });
  const sideOffset = renderFrame && !offlineStripShown
    ? fit
      ? carouselOffsetX(1, computeCarouselMetrics({ centerW, sideScale, minGap: Math.max(24, Math.round(centerW * 0.1)), maxVisibleSide: 1, dark: palette.isDark }))
      : carouselMetrics.stepX
    : isPreviewSettings
    ? app.readingLayout === 'fit'
      ? Math.round(450 * stageScale)
      : Math.round(356 * stageScale)
    : offlineStripShown
      ? Math.round(386 * stageScale)
      : isModalBackdrop
        ? Math.round(420 * stageScale)
        : !isRole
          ? isPortrait
            ? Math.max(Math.round(530 * manualScale), carouselMetrics.stepX)
            : effectiveW >= 1100
              ? Math.max(Math.round(442 * manualScale), carouselMetrics.stepX)
              : carouselMetrics.stepX
          : isPortraitRoleFull
            ? carouselMetrics.stepX
            : !isPortrait && effectiveW >= 1100
              ? Math.max(440, carouselMetrics.stepX)
              : carouselMetrics.stepX;

  // 仅挂载当前页及前后各一页（共 3 页），减少翻页时的解码与重渲染开销；
  // 角色本停在最后一张已拆封页时多备一张未拆封页（+2），确保后两张盖着的页模糊图已就绪；
  // 横屏打开个人黑板时隐藏前后露边页，保证当前页居中在左半边
  const atLastOpenedRolePage = isRole && openedPages > 0 && displayPage === openedPages;
  const pageRangeDelta = splitPersonalBoard ? [0] : atLastOpenedRolePage ? [-1, 0, 1, 2] : [-1, 0, 1];
  const pagesToShow = pageRangeDelta
    .map((d) => displayPage + d)
    .filter((p) => p >= minPage && p <= pageCount);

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
    transform: [{ translateY: stackAnimY.value }],
  }));

  const canGoTo = (p: number) =>
    p >= minPage &&
    p <= pageCount &&
    (!isRole || p === 0 || p <= openedPages || (p === 1 && hasRoleCover && displayPage === 0));

  const handleStep = (delta: number): boolean => {
    const target = displayPage + delta;
    if (target < minPage || target > pageCount) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      return false;
    }
    if (target === 0) {
      if (Platform.OS !== 'web') void Haptics.selectionAsync();
      setCoverVisible(true);
      return true;
    }
    const allowCoverToFirst = displayPage === 0 && target === 1 && hasRoleCover;
    if (isRole && target > openedPages && !allowCoverToFirst) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      showToast(`先拆第 ${openedPages + 1} 页`);
      return false;
    }
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    if (effectiveShowingCover) setCoverVisible(false);
    setCurrentPage(target);
    return true;
  };

  // 松手时界面线程已经滑向目标页，这里只同步页码；翻不过去才滑回来
  const finishSwipe = (target: number) => {
    settlePage(target);
    if (handleStep(target - displayPage)) return;
    settlePage(null);
    pagePosition.value = withSpring(displayPage, swipeSpring());
  };

  // 左右滑翻页：三页跟手平移，到不了的方向橡皮筋阻尼（仅手指；开笔工具绘图中暂禁滑动翻页）
  const penDrawingActiveOnStage =
    !isNativePencilKitAvailable() &&
    !effectiveShowingCover &&
    !(isRole && displayPage > openedPages) &&
    penBarOpen &&
    (app.readerNotes?.tool ?? 'off') !== 'off';
  const penDrawingSV = useSharedValue(penDrawingActiveOnStage ? 1 : 0);
  useEffect(() => {
    penDrawingSV.value = penDrawingActiveOnStage ? 1 : 0;
  }, [penDrawingActiveOnStage, penDrawingSV]);

  const swipeHi = isRole ? Math.max(1, Math.min(openedPages, pageCount)) : pageCount;
  const swipeThreshold = Math.min(85, sideOffset * 0.22);
  const swipeStart = useSharedValue(displayPage);
  const swiping = useSharedValue(0);
  const swipeGesture = attachStylusGuard(
    Gesture.Pan()
      .activeOffsetX([-7, 7])
      .failOffsetY([-20, 20])
      .onStart((e) => {
        if (penDrawingSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        swiping.value = 1;
        swipeStart.value = pagePosition.value;
      })
      .onUpdate((e) => {
        if (swiping.value === 0 || e.pointerType === STYLUS_POINTER_TYPE) return;
        pagePosition.value = rubberPosition(swipeStart.value - e.translationX / Math.max(1, sideOffset), minPage, swipeHi);
      })
      .onEnd((e, ok) => {
        if (ok === false) return;
        if (penDrawingSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        const from = Math.round(swiping.value === 1 ? swipeStart.value : pagePosition.value);
        swiping.value = 0;
        const target = swipeTarget(from, e.translationX, e.velocityX, swipeThreshold, minPage, swipeHi);
        pagePosition.value = withSpring(target, swipeSpring(-e.velocityX / Math.max(1, sideOffset)));
        if (target !== displayPage) runOnJS(finishSwipe)(target);
      })
      .onFinalize((_, ok) => {
        if (ok || swiping.value === 0) return;
        swiping.value = 0;
        pagePosition.value = withSpring(displayPage, swipeSpring());
      }),
    1,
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
      if (isRole && app.personalBoardOpen && !isPortrait) {
        restoreSplitOnCloseRef.current = true;
        app.setPersonalBoardOpen?.(false);
      }
      if (typeof PencilKitBridge?.preloadDrawings === 'function') {
        const drawingKeys = [-2, -1, 0, 1, 2]
          .map((d) => p + d)
          .filter((n) => n >= 1 && n <= maxReadable)
          .map((n) => `${pageKind}_${sourcePage(n)}`);
        if (drawingKeys.length > 0) {
          void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, drawingKeys);
        }
      }
      viewerCurrent.current = isCurrent;
      if (bookView && currentPage !== p) setCurrentPage(p);
      app.toggleImmersive(true);
      setViewerPage(p);
      return;
    }

    const fallback = () => {
      viewerCurrent.current = isCurrent;
      app.toggleImmersive(true);
      setViewerPage(p);
    };
    const mod = getNativeImageViewerModule();
    const items = mod ? Array.from({ length: maxReadable }, (_, idx) => {
      const n = idx + 1;
      const src = pageImageSource(app, pageKind, sourcePage(n), { full: true });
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

  const pageUrlOf = (p: number) => pageImageUri(app, pageKind, sourcePage(p));

  const fakeKeyOf = (p: number) => (pageKind === 'role' ? `role_${p}` : `handbook_${p}`);

  const hideChrome = app.immersive || bookView || bookTransition !== null || liveMorphMode !== null;
  const msegPortraitLeft = Math.round(effectiveW * (492 / 820) - msegW / 2);

  const leaf = readerDecision({
    mode: effectiveShowingCover ? 'cover' : bookView ? 'spread' : 'single',
    portrait: isPortrait, finger: false, zoom: false, network: app.connectionHealth,
  }, isNativePencilKitAvailable());
  const expandSinglePage = () => {
    if (leaf.pinchOut === 'expand' && displayPage > 0 && displayPage <= openedPages) handleOpenFullscreen(displayPage);
  };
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
        } else if (e.scale > 1.10) {
          runOnJS(expandSinglePage)();
        }
      })
      .onFinalize(() => {
        'worklet';
        if (morphPinchStarted.value === 1) {
          morphPinchStarted.value = 0;
          runOnJS(endLivePinchEnter)(false);
        }
      }),
  );

  const stageTopPad = renderFrame && !offlineStripShown && !fit ? frameStageLayout.stageTop : 0;
  const stageBottomPad = renderFrame && !offlineStripShown
    ? fit ? 0 : frameStageLayout.stageBottomReserve
    : isPreviewSettings
    ? Math.max(0, Math.round(winH - 2 * (84 + 216) * stageScale))
    : offlineStripShown
      ? Math.max(0, Math.round(winH - 2 * (98 + 241) * stageScale))
      : !isRole
        ? isPortrait
          ? Math.round(72 * manualScale)
          : 58
        : isPortraitRoleFull
          ? Math.round(34 * portraitScale)
          : (penBarOpen || isModalBackdrop || (isRole && pageCount === 15 && !jumpOpen && !app.roleSheetOpen))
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

  const [jumpGridMeasuredW, setJumpGridMeasuredW] = useState<number | null>(null);
  const jumpScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const jumpTotalItems = pageCount + (isRole && hasRoleCover ? 1 : 0);
  const rounds = isRole ? (app.availableBookRounds ?? []) : [];
  const hasRoundActions = rounds.length > 0;
  const [openingRound, setOpeningRound] = useState(false);
  const jumpLayout = useMemo(
    () =>
      computeJumpGridLayout({
        winWidth: winW,
        winHeight: winH - (hasRoundActions ? 56 : 0),
        insetTop: insets.top,
        insetBottom: insets.bottom,
        insetLeft: insets.left,
        insetRight: insets.right,
        totalItems: jumpTotalItems,
        measuredContentWidth: jumpGridMeasuredW,
      }),
    [winW, winH, insets.top, insets.bottom, insets.left, insets.right, jumpTotalItems, jumpGridMeasuredW, hasRoundActions],
  );
  const jumpActiveIndex = isRole && hasRoleCover
    ? (effectiveShowingCover ? 0 : currentPage)
    : Math.max(0, currentPage - 1);
  const scrollJumpToActive = useCallback(() => {
    const y = computeJumpAutoScrollY(jumpLayout, jumpActiveIndex);
    jumpScrollRef.current?.scrollTo?.({ y, animated: false });
  }, [jumpActiveIndex, jumpLayout]);
  useEffect(() => {
    if (!jumpOpen) return undefined;
    const rafId = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => scrollJumpToActive())
      : null;
    const timerId = setTimeout(() => scrollJumpToActive(), 16);
    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      clearTimeout(timerId);
    };
  }, [jumpOpen, scrollJumpToActive]);

  const jumpItems = useMemo(() => {
    const items: Array<{ kind: 'cover' } | { kind: 'page'; page: number }> = [];
    if (isRole && hasRoleCover) {
      items.push({ kind: 'cover' });
    }
    for (let p = 1; p <= pageCount; p++) {
      items.push({ kind: 'page', page: p });
    }
    return items;
  }, [hasRoleCover, isRole, pageCount]);

  const jumpRows = useMemo(() => {
    const rows: Array<Array<{ item: { kind: 'cover' } | { kind: 'page'; page: number }; itemIdx: number }>> = [];
    for (let i = 0; i < jumpItems.length; i += jumpLayout.cols) {
      rows.push(
        jumpItems.slice(i, i + jumpLayout.cols).map((item, offset) => ({
          item,
          itemIdx: i + offset,
        })),
      );
    }
    return rows;
  }, [jumpItems, jumpLayout.cols]);

  // 共用同一棵手势树。切换工具层时不复制原生画布，不改拆封策略或阅读进度。
  const readingStage = (
    <>
      {/* 桌面摊开书本层（exit 态保持挂载以便跟手捏出不断触） */}
      {viewerPage === null && (bookView || liveMorphMode === 'exit' || bookTransition === 'exit') ? (() => {
        const effectiveBookW = effectiveW;
        return (
          <View
            style={[
              StyleSheet.absoluteFill,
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
              hasCover={hasRoleCover}
              showingCover={effectiveShowingCover}
              onSetShowingCover={setCoverVisible}
              morphProgressSV={morphProgressSV}
              onLivePinchStart={beginLivePinchExit}
              onLivePinchEnd={endLivePinchExit}
            />
          </View>
        );
      })() : null}

      {/* 三页并排舞台（enter 态保持挂载以便跟手捏入不断触） */}
      {viewerPage === null && !bookView && liveMorphMode !== 'exit' && bookTransition !== 'exit' ? (
      <View
        testID="reader-trio-stage"
        style={{
          flex: 1,
          width: splitPersonalBoard ? effectiveW : '100%',
          alignSelf: splitPersonalBoard ? 'flex-start' : 'center',
        }}
      >
      <GestureDetector gesture={Gesture.Simultaneous(swipeGesture, enterPinchGesture)}>
        <Animated.View
          style={[
            styles.stage,
            {
              width: splitPersonalBoard ? effectiveW : '100%',
              alignSelf: splitPersonalBoard ? 'flex-start' : 'center',
              paddingTop: stageTopPad,
              paddingBottom: stageBottomPad,
              opacity: liveMorphMode !== null || bookTransition !== null ? 0 : 1,
            },
            Platform.OS === 'web' ? ({ perspective: '1600px' } as unknown as Record<string, unknown>) : null,
            !isRole ? stackSwapStyle : null,
          ]}
        >
          {pagesToShow.map((p) => {
            const delta = p - displayPage;
            const isCenter = delta === 0;
            const isCoverSlot = isRole && p === 0;
            const sealed = !isCoverSlot && isRole && p > openedPages;
            const isNextToOpen = !isCoverSlot && isRole && p === openedPages + 1;
            // 站在最后翻开的一页时，下下页也提前备好模糊图，拆完这页它才不会空一下再冒出来
            const sealReady = (isNextToOpen && Math.abs(delta) < 2) ||
              (p === openedPages + 2 && displayPage >= openedPages);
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
            const baseOpacity = splitPersonalBoard
              ? 0
              : penBarOpen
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
                      : carouselOpacityAt(1, carouselMetrics);
            const errataPage = pageKind === 'handbook' && p > app.handbookImagePageCount
              ? (app.handbookErrata[p - app.handbookImagePageCount - 1] ?? null)
              : null;
            const src = isCoverSlot
              ? coverSrc
              : errataPage || (sealed && !sealReady && app.api)
                ? null
                : resolveImageSource(pageImageSource(app, pageKind, sourcePage(p)));
            const aspectKey = `${pageKind}_${sourcePage(p)}`;
            const pageAspect = !isRole && !errataPage
              ? (manualPageAspects[aspectKey] ?? resolveSourceAspectRatio(src))
              : null;
            let slotW = centerW;
            let slotH = centerH;
            if (!isRole && pageAspect !== null) {
              if (renderFrame && !offlineStripShown) {
                if (fit) {
                  slotW = frameStageLayout.fitWidth;
                  slotH = Math.max(100, Math.round(slotW / pageAspect));
                } else {
                  const fitted = computeFittedPageDimensions(
                    frameStageLayout.availableWidth,
                    frameStageLayout.availableHeight,
                    pageAspect,
                  );
                  slotW = fitted.width;
                  slotH = fitted.height;
                }
              } else {
                const fitted = computeFittedPageDimensions(
                  Math.max(220, effectiveW - 48),
                  Math.max(220, winH - 246),
                  pageAspect,
                );
                slotW = fitted.width;
                slotH = fitted.height;
              }
            }
            const apiPath = `/tablet/${pageKind}/source/${sourcePage(p)}`;
            const cachedOnDevice = isCoverSlot
              || Boolean(errataPage)
              || app.online
              || !offlineStripShown
              || (app.api
                ? Boolean(app.readerCache.fileUrl(apiPath) ?? app.readerCache.dataUri(apiPath))
                : true);

            return (
              <TrioPageSlot
                key={`${pageKind}_${p}`}
                pageNum={p}
                isCover={isCoverSlot}
                errataPage={errataPage}
                coverRoleName={coverRole?.displayName}
                coverStoryTitle={app.catalog?.storyTitle}
                coverOnline={app.online}
                coverHint={!renderFrame ? 'normal' : toastMsg ? 'suppressed' : 'raised'}
                width={slotW}
                height={slotH}
                aspectRatio={pageAspect ?? undefined}
                onImageSize={!isRole ? (imgW, imgH) => recordManualPageAspect(aspectKey, imgW, imgH) : undefined}
                translateX={translateX}
                position={pagePosition}
                pinned={isSpreadPreview}
                far={Math.abs(delta) === 2}
                sideOffset={sideOffset}
                sideScale={isSpreadPreview && Math.abs(delta) === 1 ? 1 : sideScale}
                rotateSideDeg={isSpreadPreview || isPortraitRoleFull ? 0 : 22}
                isManual={!isRole}
                dealDy={!isRole && dealOn ? dealDy : 0}
                dealDelayMs={Math.abs(delta) === 0 ? 0 : 90}
                isTruthPage={!isRole && showTruth}
                opacity={baseOpacity}
                zIndex={Math.abs(delta) === 2 ? 1 : isCenter || (isSpreadPreview && delta === 1) ? 10 : 5}
                isCenter={isCenter}
                sealed={sealed}
                isNextToOpen={isNextToOpen}
                meteor={!isCoverSlot && sourcePage(p) === meteorPage}
                source={src}
                nightMode={app.night}
                paperTone={app.paperTone}
                borderRadius={isPortraitRoleFull ? Math.round(8 * portraitScale) : 5}
                spreadPreviewSide={isSpreadPreview ? (delta === 0 ? 'left' : delta === 1 ? 'right' : null) : null}
                previewFooter={isPreviewSettings ? `${p} / ${pageCount}` : null}
                offlineMissing={!cachedOnDevice}
                penDrawing={!isNativePencilKitAvailable() && !isCoverSlot && isCenter && !sealed && penBarOpen && (app.readerNotes?.tool ?? 'off') !== 'off'}
                eraseProgress={isCenter && !isCoverSlot ? effectiveEraseProgress : 0}
                flashRim={isCenter && !isCoverSlot && flashRimOn}
                flashRimKey={flashTick}
                expandAnimKey={isCenter && !isCoverSlot ? expandTick : 0}
                expandFrom={isCenter && !isCoverSlot ? expandFrom : undefined}
                pageKey={`${pageKind}_${sourcePage(p)}`}
                imageUrl={isCoverSlot || sealed || errataPage ? null : pageUrlOf(p)}
                sessionKey={app.pencilSessionKey}
                roleId={app.pencilRoleKey}
                deviceHeader={app.api?.device}
                secretHeader={app.api?.secret}
                onHoldComplete={() => { pagePosition.value = withSpring(p, swipeSpring()); }}
                onUnseal={(onConfirmed, onRejected) => {
                  if (isCoverSlot) return false;
                  const goBack = () => { pagePosition.value = withSpring(displayPage, swipeSpring()); };
                  const accepted = app.openPage(p, () => {
                    onConfirmed();
                    setCoverVisible(false);
                    setCurrentPage(p);
                    if (Platform.OS !== 'web') {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    }
                  }, () => {
                    goBack();
                    onRejected();
                  });
                  if (!accepted) {
                    goBack();
                    showToast('这页暂时无法拆封，请重新长按');
                  }
                  return accepted;
                }}
                onPress={(locX) => {
                  if (isCoverSlot) {
                    playSfx('tap');
                    if (isCenter) {
                      setCoverVisible(false);
                      if (currentPage !== 1) setCurrentPage(1);
                    } else {
                      setCoverVisible(true);
                    }
                    return;
                  }
                  if (p === 1 && displayPage === 0 && !isCenter) {
                    playSfx('tap');
                    setCoverVisible(false);
                    if (currentPage !== 1) setCurrentPage(1);
                    return;
                  }
                  if (sealed) {
                    friction.tap('sealed', false);
                    if (isNextToOpen) {
                      showToast(`长按拆开第 ${p} 页`);
                    } else {
                      showToast(`先拆第 ${openedPages + 1} 页`);
                    }
                    return;
                  }
                  if (isCenter) {
                    const useTapFlip = app.flipMode === 'tap';
                    const edge = renderFrame ? 0.28 : 0.32;
                    if ((renderFrame || (leaf.sideTapIfEnabled === 'turn' && isPortraitRoleFull)) && useTapFlip && typeof locX === 'number' &&
                        (locX < centerW * edge || locX > centerW * (1 - edge))) {
                      const dir = locX < centerW / 2 ? -1 : 1;
                      if (handleStep(dir)) playSfx('tap');
                      return;
                    }
                    handleOpenFullscreen(p);
                  } else if (canGoTo(p)) {
                    setCurrentPage(p);
                  }
                }}
                onPencilTouch={() => {
                  if (isCoverSlot) return;
                  if (isNativePencilKitAvailable()) app.setPencilToolPickerVisible(true);
                  else {
                    app.setReaderPenOpen?.(true);
                    setPenBarOpen(true);
                  }
                }}
              />
            );
          })}
        </Animated.View>
      </GestureDetector>
      </View>
      ) : null}

      {/* 离线阅读底部缩略条 .strip（t3s7：仅离线或恢复瞬态呈现） */}
      {offlineStripShown && !hideChrome ? (
        <View style={[styles.offlineStripWrap, { bottom: Math.round(124 * stageScale) }]}>
          <GlassSurface borderRadius={22} style={styles.offlineStripGlass}>
            <View style={styles.offlineStripRow}>
              {Array.from({ length: Math.min(8, pageCount) }, (_, idx) => {
                const n = idx + 1;
                const active = n === currentPage;
                const apiPath = `/tablet/${pageKind}/source/${sourcePage(n)}`;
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
                    <ActionPressable
                      testID={`offline-th-${n}`}
                      accessibilityRole="button"
                      accessibilityLabel={thCached ? `第 ${n} 页` : `第 ${n} 页，尚未缓存`}
                      onPress={() => {
                        if (!thCached) {
                          playSfx('tap');
                          setStripShakePage(n);
                          if (stripShakeTimerRef.current) clearTimeout(stripShakeTimerRef.current);
                          stripShakeTimerRef.current = setTimeout(() => setStripShakePage(null), 280);
                          return;
                        }
                        playSfx('tap');
                        setCoverVisible(false);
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
                    </ActionPressable>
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
            hasCover={hasRoleCover}
            showingCover={effectiveShowingCover}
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
    </>
  );
  const zoomLayer = (
    <>
      {/* 全屏看页 / 批注浮层 */}
      {viewerPage != null && (viewerCurrent.current?.()) ? (
        <FullscreenReaderOverlay
          isRole={isRole}
          initialPage={viewerPage}
          externalPage={currentPage}
          maxPage={isRole ? openedPages : pageCount}
          totalPages={pageCount}
          pageKind={pageKind}
          fromSplit={restoreSplitOnCloseRef.current}
          flashRim={flashRimOn}
          flashRimKey={flashTick}
          onChangePage={(p) => {
            if (viewerCurrent.current?.()) setCurrentPage(p);
          }}
          onClose={closeFullscreen}
        />
      ) : null}
    </>
  );
  if (renderFrame) {
    if (viewerPage !== null && !app.personalBoardOpen) return zoomLayer;
    const go = (n: number) => {
      if (n < minPage || n > pageCount || n > openedPages + 1) return;
      if (n === 0) {
        setSealVisit(null);
        setCoverVisible(true);
        if (currentPage !== 1) setCurrentPage(1);
      } else {
        setCoverVisible(false);
        if (n > openedPages) setSealVisit({ scope: coverScopeKey, at: currentPage, n });
        else if (app.pageAvailable(sourcePage(n), pageKind)) setCurrentPage(n);
        else showToast('离线未下载这一页');
      }
    };
    return renderFrame({
      pageKind, stage: viewerPage !== null ? zoomLayer : readingStage, hideChrome, pageCount, displayPage, hasCover: hasRoleCover, cover: typeof coverSrc === 'number' ? null : coverSrc,
      pageAspectRatio: activeManualAspect,
      onNavigate: go,
      onUnseal: n => {
        if (isRole && n === openedPages + 1 && n <= pageCount) {
          const accepted = app.openPage(
            n,
            () => {
              if (!mountedRef.current) return;
              setCoverVisible(false);
              setCurrentPage(n);
            },
            () => {
              if (!mountedRef.current) return;
              showToast('拆封失败，请重新长按');
            },
          );
          if (!accepted) {
            showToast(app.online ? '这页暂时无法拆封，请重新长按' : '离线状态下无法拆封新页，请连上主机后重试');
          }
        }
      },
      jumpOpen, onJump: setJumpVisible, penOpen: penBarOpen,
      onPen: open => { app.setReaderPenOpen(open); setPenBarOpen(open); },
      onSpread: open => { if (open !== bookView) finishBookTransition(open); },
      tip: toastMsg, dismiss: () => setToastMsg(null),
    });
  }

  return (
    <View style={styles.root}>
      {/* 手册顶部分段切换：流程手册 / 真相复盘 */}
      {!isRole && hasTruth && !hideChrome ? (
        <View
          accessibilityRole="tablist"
          accessibilityLabel="手册切换"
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
          {([['public', '流程手册'], ['truth', '真相复盘']] as const).map(([value, label]) => {
            const selected = (showTruth ? 'truth' : 'public') === value;
            return (
              <ActionPressable
                key={value}
                testID={'reader-manual-seg-' + value}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                style={[styles.manualTab, { borderColor: selected ? palette.brass : 'transparent' }]}
                onPress={() => {
                  playSfx('tap');
                  if (Platform.OS !== 'web') void Haptics.selectionAsync();
                  app.setViewingTruthInHandbook(value === 'truth');
                }}
              >
                <Text style={{ fontFamily: FONT.serif, fontSize: isPortrait ? TYPE_SCALE.prose : TYPE_SCALE.section,
                  color: selected ? palette.ink : palette.ink2, fontWeight: selected ? '700' : '500' }}>
                  {label}
                </Text>
              </ActionPressable>
            );
          })}
        </View>
      ) : null}

      {readingStage}
      {/* 底部页码（角色本点列与页码同属跳页入口；手册态可拖动刻度条；设置预览时隐去以防与抽屉叠字） */}
      {!hideChrome && !isPreviewSettings && pageCount > 0 ? (
        isRole ? (
          <Animated.View
            style={[
              styles.pnoWrap,
              { bottom: isPortrait ? Math.round(96 * portraitScale) : Math.round(98 * stageScale) },
            ]}
          >
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={
                effectiveShowingCover
                  ? `当前在封面，共 ${pageCount} 页，点击跳转页码`
                  : `当前第 ${currentPage} 页，共 ${pageCount} 页，点击跳转页码`
              }
              hitSlop={hitArea(SPACE[8])}
              style={styles.pageAction}
              onPress={() => {
                playSfx('tap');
                setJumpVisible(true);
              }}
            >
              {!offlineStripShown && effectiveW >= 480 ? (
                <GlassSurface borderRadius={SHAPE.chip}>
                  <PageLocator active={jumpActiveIndex} count={jumpItems.length} opened={openedPages + Number(hasRoleCover)} />
                </GlassSurface>
              ) : null}
              <Text
                style={[
                  styles.pnoText,
                  { color: palette.ink2, fontFamily: FONT.serif },
                  FONT.tabularNums,
                ]}
              >
                {effectiveShowingCover ? `封面 / ${pageCount}` : `${currentPage} / ${pageCount}`}
              </Text>
            </ActionPressable>
          </Animated.View>
        ) : (
          <Animated.View
            style={[
              styles.tbarWrap,
              { bottom: (isPortrait ? Math.round(130 * manualScale) : 92) - (targetFor(Platform.OS) - 28) / 2, width: tbarWidth },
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
                <View pointerEvents="none" style={[styles.tickRail, { backgroundColor: palette.inkFaint }]} />
                {Array.from({ length: tbarTickCount }, (_, idx) => {
                  const p = idx + 1;
                  const active = p === currentPage;
                  return (
                    <Pressable
                      key={p}
                      {...toggleButtonA11y(active)}
                      accessibilityLabel={`第 ${p} 页`}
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
                            width: active ? SPACE[2] : Math.min(SPACE[2], tickTrackW / Math.max(1, tbarTickCount) * 0.6),
                            height: active ? SPACE[2] : Math.min(SPACE[2], tickTrackW / Math.max(1, tbarTickCount) * 0.6),
                            backgroundColor: active ? palette.brass : designAlpha(palette.ink, 0.36),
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
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={`当前第 ${currentPage} 页，共 ${pageCount} 页，点击跳转页码`}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 12 }}
              onPress={() => {
                playSfx('tap');
                setJumpVisible(true);
              }}
              style={styles.tbarCountBtn}
            >
              <Text style={[styles.tbarCountText, { color: palette.ink2 }, FONT.tabularNums]}>
                {currentPage} / {pageCount}
              </Text>
            </ActionPressable>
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
            inkPage={sourcePage(currentPage)}
            pageKey={`${pageKind}_${sourcePage(currentPage)}`}
            onStartDrawing={() => setPageClearedTick(0)}
          />
          <View style={styles.clearBarWrap}>
            <HoldButton
              testID="reader-clear-ink-hold"
              variant="warn"
              durationMs={1200}
              height={44}
              borderRadius={999}
              label="清空本页笔迹"
              doneLabel="已清空本页"
              doneFillHidden
              isDone={pageIsCleared}
              externalProgress={undefined}
              onProgress={(p) => setEraseProgress(p)}
              onComplete={() => {
                setEraseProgress(0);
                app.readerNotes?.clearPageStrokes?.(sourcePage(currentPage));
                void PencilKitBridge.clearPage(
                  app.pencilSessionKey,
                  app.pencilRoleKey,
                  `${pageKind}_${sourcePage(currentPage)}`,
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
              style={{ paddingLeft: SPACE[3], paddingRight: 16 }}
              textStyle={{ fontSize: 13 }}
            />
          </View>
        </Animated.View>
      ) : null}

      {/* 右下笔工具唤出小按钮（非全屏、非封面、非设置/跳页/t3/t4 顶部工具条时显示） */}
      {isRole &&
      !effectiveShowingCover &&
      !app.showDemoMode &&
      (Platform.OS !== 'ios' || isNativePencilKitAvailable()) &&
      !hideChrome &&
      !penBarOpen &&
      !jumpOpen &&
      !app.readingSheetOpen ? (
        <ActionPressable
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
          <GlassSurface borderRadius={20} style={styles.penEntryBtn}>
            <AppIcon name="pen" size={16} color={palette.ink2} />
          </GlassSurface>
        </ActionPressable>
      ) : null}

      {/* 浮动提示 Toast */}
      {toastMsg ? (
        <View style={[styles.toastWrap, { top: topPad + 64, backgroundColor: palette.ink }]} pointerEvents="none">
          <Text style={[styles.toastText, { color: palette.bg }]}>{toastMsg}</Text>
        </View>
      ) : null}

      {zoomLayer}
      {/* 跳页缩略图网格弹窗（t3s5：已拆高亮、未拆重模糊+「还没拆封」轻提示且保留 disabled 测试语义） */}
      <GlassModal
        visible={jumpOpen}
        variant="dialog"
        dialogMaxWidth={jumpLayout.dialogMaxWidth}
        onClose={() => setJumpVisible(false)}
      >
        <View
          style={styles.jhead}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w >= 180 && Math.abs((jumpGridMeasuredW ?? 0) - w) >= 2) {
              setJumpGridMeasuredW(w);
            }
          }}
        >
          <View style={styles.jheadLeft}>
            <Text style={[styles.jtitle, { color: palette.ink, fontFamily: FONT.serif }]}>跳页</Text>
            <Text style={[styles.jsub, { color: palette.ink3 }, FONT.tabularNums]}>
              {isRole ? `已拆封 ${openedPages} / ${pageCount}` : `共 ${pageCount} 页`}
            </Text>
          </View>
          <ActionPressable
            hitSlop={hitArea(36)}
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
          </ActionPressable>
        </View>
        {hasRoundActions && (
          <View style={{ flexDirection: 'row', gap: 8, width: jumpLayout.contentWidth, marginBottom: 8 }}>
            {rounds.map((id) => {
              const label = id === 'round-1' ? '拆到第一回合末' : '拆到第二回合末';
              return (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ disabled: openingRound, busy: openingRound }}
                  disabled={openingRound}
                  style={{ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center',
                    borderRadius: 12, backgroundColor: palette.inkFaint, opacity: openingRound ? 0.6 : 1 }}
                  onPress={async () => {
                    setOpeningRound(true);
                    try {
                      if (!(await app.openRound(id))) showToast('本次未确认拆封，请同步后重试');
                    } finally {
                      setOpeningRound(false);
                    }
                  }}
                >
                  <Text style={{ color: palette.ink, fontSize: 15 }}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <ScrollView
          ref={jumpScrollRef}
          testID="jump-scroll"
          showsVerticalScrollIndicator
          onLayout={() => scrollJumpToActive()}
          onContentSizeChange={() => scrollJumpToActive()}
          style={{ width: jumpLayout.contentWidth, height: jumpLayout.scrollHeight }}
          contentContainerStyle={{ width: jumpLayout.contentWidth, paddingVertical: 2 }}
        >
          {jumpRows.map((rowItems, rowIdx) => (
            <View
              key={`jrow-${rowIdx}`}
              style={[
                styles.jumpThumbRow,
                {
                  gap: jumpLayout.gap,
                  marginBottom: rowIdx < jumpRows.length - 1 ? jumpLayout.gap : 0,
                },
              ]}
            >
              {rowItems.map(({ item, itemIdx }) => {
                const cellSizeStyle = {
                  width: jumpLayout.cellWidth,
                  height: jumpLayout.cellHeight,
                };
                if (item.kind === 'cover') {
                  const active = effectiveShowingCover;
                  return (
                    <ActionPressable
                      key="cover"
                      testID="jump-cell-cover"
                      {...toggleButtonA11y(active, { disabled: false })}
                      accessibilityLabel="跳转到封面"
                      onPress={() => {
                        const col = itemIdx % jumpLayout.cols;
                        const row = Math.floor(itemIdx / jumpLayout.cols);
                        const dx = (col - (jumpLayout.cols - 1) / 2) * (jumpLayout.cellWidth + jumpLayout.gap);
                        const dy = (row - 0.5) * (jumpLayout.cellHeight + jumpLayout.gap);
                        setExpandFrom({ dx, dy, sc: 0.28 });
                        setExpandTick((k) => k + 1);
                        setCoverVisible(true);
                        if (currentPage !== 1) setCurrentPage(1);
                        setJumpVisible(false);
                        playSfx('land');
                      }}
                      style={[
                        styles.jumpThumbCell,
                        cellSizeStyle,
                        { backgroundColor: palette.deep ?? APP_COLORS.nightDeep },
                        active ? { borderWidth: 2.5, borderColor: palette.brass } : null,
                      ]}
                    >
                      <RoleCoverFace
                        compact
                        source={coverSrc}
                        roleName={coverRole?.displayName}
                        online={app.online}
                        palette={palette}
                      />
                    </ActionPressable>
                  );
                }

                const p = item.page;
                const locked = isRole && p > openedPages;
                const active = !effectiveShowingCover && p === currentPage;
                const teasing = teasePage === p;
                const src = locked && app.api
                  ? null
                  : resolveImageSource(pageImageSource(app, pageKind, sourcePage(p)));

                if (locked) {
                  return (
                    <View
                      key={p}
                      testID={`jump-cell-${p}`}
                      onStartShouldSetResponder={() => true}
                      onResponderRelease={() => triggerTease(p)}
                      style={[
                        styles.jumpThumbCell,
                        cellSizeStyle,
                        { backgroundColor: palette.deep ?? APP_COLORS.nightDeep },
                      ]}
                    >
                      {src && !app.api ? (
                        <View style={[cellSizeStyle, { opacity: 0.45 }]}>
                          <NightFilterImage
                            source={src}
                            nightMode={app.night}
                            blurRadius={Platform.OS === 'web' ? 0 : 14}
                            contentFit="cover"
                            style={[
                              cellSizeStyle,
                              Platform.OS === 'web' ? ({ filter: 'blur(10px)' } as unknown as Record<string, unknown>) : null,
                            ]}
                          />
                        </View>
                      ) : null}
                      <View
                        pointerEvents="none"
                        style={[
                          StyleSheet.absoluteFill,
                          styles.jseal,
                          {
                            backgroundColor: src && !app.api
                              ? designAlpha(palette.deep ?? APP_COLORS.nightDeep, 0.68)
                              : (palette.deep ?? APP_COLORS.nightDeep),
                          },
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
                              fontSize: Math.max(28, Math.round(jumpLayout.cellWidth * 0.42)),
                              lineHeight: Math.max(32, Math.round(jumpLayout.cellWidth * 0.46)),
                              color: teasing ? palette.brass : palette.ink3,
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
                              color: designAlpha(palette.ink, 0.88),
                              opacity: teasing ? 1 : 0.8,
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
                        {...toggleButtonA11y(false, { disabled: true })}
                        accessibilityLabel={`第 ${p} 页，尚未拆封`}
                        style={StyleSheet.absoluteFill}
                      />
                    </View>
                  );
                }

                return (
                  <ActionPressable
                    key={p}
                    testID={`jump-cell-${p}`}
                    {...toggleButtonA11y(active, { disabled: false })}
                    accessibilityLabel={`跳转到第 ${p} 页`}
                    onPress={() => {
                      const col = itemIdx % jumpLayout.cols;
                      const row = Math.floor(itemIdx / jumpLayout.cols);
                      const dx = (col - (jumpLayout.cols - 1) / 2) * (jumpLayout.cellWidth + jumpLayout.gap);
                      const dy = (row - 0.5) * (jumpLayout.cellHeight + jumpLayout.gap);
                      setExpandFrom({ dx, dy, sc: 0.28 });
                      setExpandTick((k) => k + 1);
                      setCoverVisible(false);
                      setCurrentPage(p);
                      setJumpVisible(false);
                      playSfx('land');
                    }}
                    style={[
                      styles.jumpThumbCell,
                      cellSizeStyle,
                      { backgroundColor: palette.paper },
                      active ? { borderWidth: 2.5, borderColor: palette.brass } : null,
                    ]}
                  >
                    <NightFilterImage
                      source={src}
                      nightMode={app.night}
                      paperTone={app.paperTone}
                      contentFit="cover"
                      style={cellSizeStyle}
                    />
                    <View
                      style={[
                        styles.jnumPill,
                        {
                          backgroundColor: active
                            ? palette.brass
                            : designAlpha(APP_COLORS.nightDeep, 0.72),
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.jnumText,
                          {
                            color: active ? palette.on : APP_COLORS.tintFFF6E2,
                            fontWeight: active ? '600' : '500',
                          },
                          FONT.tabularNums,
                        ]}
                      >
                        {p}
                      </Text>
                    </View>
                  </ActionPressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </GlassModal>
    </View>
  );
}

const TrioPageSlot = React.memo(function TrioPageSlot({
  pageNum,
  isCover = false,
  errataPage = null,
  coverRoleName,
  coverStoryTitle,
  coverOnline = true,
  coverHint = 'normal',
  width,
  height,
  aspectRatio,
  onImageSize,
  translateX,
  position,
  pinned = false,
  far = false,
  sideOffset,
  sideScale = 0.78,
  rotateSideDeg = 0,
  isManual = false,
  dealDy = 0,
  dealDelayMs = 0,
  isTruthPage = false,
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
  onHoldComplete,
  onUnseal,
  onPress,
  onPencilTouch,
}: {
  pageNum: number;
  isCover?: boolean;
  errataPage?: { title: string; text: string } | null;
  coverRoleName?: string;
  coverStoryTitle?: string;
  coverOnline?: boolean;
  coverHint?: 'normal' | 'raised' | 'suppressed';
  width: number;
  height: number;
  aspectRatio?: number;
  onImageSize?: (width: number, height: number) => void;
  translateX: number;
  /** 连续的当前页位置，各页按（页码 - 位置）排开 */
  position: SharedValue<number>;
  /** 设置里的对开预览：两页固定摆位，不按页距排 */
  pinned?: boolean;
  /** 隔一页的槽位：只放轻量图片 */
  far?: boolean;
  sideOffset: number;
  sideScale?: number;
  rotateSideDeg?: number;
  isManual?: boolean;
  dealDy?: number;
  dealDelayMs?: number;
  isTruthPage?: boolean;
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
  /** 长按满了就先移到正中，不等服务端；拆封被拒再移回去。 */
  onHoldComplete: () => void;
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
    else if (!unseal && !revealing) coverOn.value = 0;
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

  const pinnedX = useSharedValue(translateX);
  const pinnedP = useSharedValue(pinned ? 1 : 0);
  const gap = useSharedValue(sideOffset);
  const expandP = useSharedValue(1);
  const expandDx = useSharedValue(0);
  const expandDy = useSharedValue(0);
  const expandSc = useSharedValue(1);

  useEffect(() => {
    pinnedP.value = withTiming(pinned ? 1 : 0, timing('common.settle200'));
    if (pinned) pinnedX.value = withTiming(translateX, timing('common.settle200'));
  }, [pinned, pinnedP, pinnedX, translateX]);
  useEffect(() => {
    gap.value = withTiming(sideOffset, timing('common.settle200'));
  }, [gap, sideOffset]);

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
    const flowX = (pageNum - position.value) * gap.value;
    const slotX = flowX + (pinnedX.value - flowX) * pinnedP.value;
    const pos = slotX / Math.max(1, gap.value);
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
    // 固定以中心为缩放原点，保证与相邻页的中心距计算严格不重叠，并避免每帧新建数组
    const tz = rotateSideDeg > 0 && Platform.OS === 'web' ? -36 * Math.min(1, distance) : 0;
    return {
      transformOrigin: '50% 50%',
      transform: [
        ...(rotateSideDeg > 0 && Platform.OS !== 'web' ? [{ perspective: 1600 }] : []),
        { translateX: slotX + ex + shakeAt(fxClock.value, kindIdx.value).x },
        { translateY: ey + dealEnterY + shakeAt(fxClock.value, kindIdx.value).y },
        ...(rotateSideDeg > 0 && Platform.OS === 'web' ? ([{ translateZ: tz }] as unknown as never[]) : []),
        { scale: baseScale * es * dealScale },
        ...(rotateSideDeg > 0 ? [{ rotateY: `${rotDeg}deg` }] : []),
      ],
      opacity: interpolate(distance, [0, 1, 1.85], [1, opacity, 0], Extrapolation.CLAMP) *
        interpolate(expandP.value, [0, 1], [0.5, 1], Extrapolation.CLAMP) *
        Math.min(1, dp / 0.45),
      zIndex: pinned ? zIndex : distance < 0.5 ? 10 : distance < 1.5 ? 5 : 1,
    };
  });

  const inkKind = isManual ? isTruthPage ? 'truth' : 'handbook' : 'role';
  const inkPage = readerInkPage(inkKind, readerPaging(app, inkKind).sourcePage(Math.max(1, pageNum)));

  // 封面：画布接手前可见；蓄力越满抖得越厉害
  const sealedCoverStyle = useAnimatedStyle(() => {
    return { opacity: coverOn.value === 1 && fxClock.value < 0 ? 1 : 0 };
  });

  const startHold = () => {
    holdFired.current = false;
    if (isCover || !sealed || !isNextToOpen || opening) return;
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
      friction.tap('sealed', true);
      onHoldComplete();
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
        const accepted = onUnseal(() => {
          if (meteor) { setRevealing(false); return; }
          // 正式页面在下面载入时，已经清晰的封页多盖一会儿，免得闪白
          revealTimer.current = setTimeout(() => {
            revealTimer.current = null;
            coverOn.value = 0;
            setRevealing(false);
          }, dur('common.settle200'));
        }, () => {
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
        ? APP_COLORS.nightPanel
        : isTruthPage
          ? (palette.isDark ? APP_COLORS.tintDFE1CE : APP_COLORS.dayBg)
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
              : isManual
                ? ({
                    boxShadow: isCenter
                      ? `0 12px 28px -8px ${designAlpha(APP_COLORS.black, 0.28)}`
                      : `0 6px 14px -6px ${designAlpha(APP_COLORS.black, 0.14)}`,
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
      testID={isCover ? 'reader-page-slot-cover' : `reader-page-slot-${pageNum}`}
      style={[
        styles.pageSlot,
        {
          width,
          height,
          borderRadius,
          ...(Platform.OS !== 'web'
            ? {
                shadowColor: flashRim ? palette.brass : APP_COLORS.black,
                shadowOpacity: offlineMissing
                  ? 0
                  : flashRim
                    ? 0.65
                    : isManual
                      ? isCenter ? 0.24 : 0.08
                      : isCenter ? 0.45 : 0.24,
                shadowRadius: flashRim
                  ? 28
                  : isManual
                    ? isCenter ? 16 : 8
                    : isCenter ? 28 : 14,
                shadowOffset: {
                  width: 0,
                  height: flashRim
                    ? 10
                    : isManual
                      ? isCenter ? 8 : 4
                      : isCenter ? 16 : 8,
                },
                ...(isManual
                  ? { elevation: offlineMissing ? 0 : isCenter ? 6 : 2 }
                  : null),
              }
            : null),
        },
        slotWebShadow,
        slotStyle,
      ]}
    >
      <Pressable
        testID={isCover ? 'reader-page-cover' : `reader-page-seal-${pageNum}`}
        accessibilityRole="button"
        accessibilityLabel={isCover ? '封面' : sealed ? `第 ${pageNum} 页，长按拆封` : `第 ${pageNum} 页`}
        onPressIn={startHold}
        onPressOut={cancelHold}
        onPress={(e) => {
          if (holdFired.current) {
            holdFired.current = false;
            return;
          }
          if (penDrawing || (isCenter && !isCover && !sealed && isNativePencilKitAvailable())) return;
          const nev = e?.nativeEvent as { locationX?: number; offsetX?: number } | undefined;
          const locX = typeof nev?.locationX === 'number' ? nev.locationX : nev?.offsetX;
          if (!opening) onPress(locX);
        }}
        style={StyleSheet.absoluteFill}
      >
        <View
          testID={isCover ? 'reader-page-paper-cover' : `reader-page-paper-${pageNum}`}
          style={[
            styles.pagePaper,
            radiusStyle,
            {
              backgroundColor: isCover
                ? palette.deep
                : isManual && !offlineMissing
                  ? 'transparent'
                  : paperBgResolved,
              borderColor: flashRim && Platform.OS === 'web'
                ? 'transparent'
                : flashRim
                  ? palette.brass
                  : offlineMissing
                    ? `${palette.ink}42`
                    : !isManual && isCenter && !spreadPreviewSide
                      ? designAlpha(APP_COLORS.white, 0.1)
                      : 'transparent',
              borderWidth: flashRim && Platform.OS === 'web'
                ? 0
                : flashRim
                  ? 2
                  : offlineMissing
                    ? 1.5
                    : isManual
                      ? 0
                      : 1,
              borderStyle: offlineMissing ? 'dashed' : 'solid',
            },
          ]}
        >
          {isCover ? (
            <RoleCoverFace
              reader={app}
              source={source}
              roleName={coverRoleName}
              storyTitle={coverStoryTitle}
              online={coverOnline}
              hint={coverHint}
              scale={Math.min(1, width / 400)}
              palette={palette}
            />
          ) : errataPage ? (
            <ScrollView
              testID={`reader-errata-page-${pageNum}`}
              style={{ flex: 1, width: '100%', backgroundColor: paperBgResolved }}
              contentContainerStyle={{ padding: 28, gap: 14 }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: palette.brass }}>
                官方勘误 · 与手册冲突时以勘误为准
              </Text>
              <Text style={{ fontSize: 20, fontWeight: '700', color: palette.ink, fontFamily: FONT.serif }}>
                {errataPage.title}
              </Text>
              <Text style={{ fontSize: 15, lineHeight: 24, color: palette.ink }}>
                {errataPage.text}
              </Text>
            </ScrollView>
          ) : offlineMissing ? (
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
              pageNum={pageNum}
              imageUrl={imageUrl}
              placeholderUrl={imageUrl}
              deviceHeader={deviceHeader}
              secretHeader={secretHeader}
              nightMode={paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : nightMode}
              paperTone={paperTone}
              eraseProgress={eraseProgress}
              zoomEnabled={false}
              tapEnabled
              interactive
              contentFit={isManual ? 'contain' : 'cover'}
              aspectRatio={aspectRatio}
              onImageSize={onImageSize}
              placeholderSource={source}
              fallbackStrokes={app.readerNotes?.strokesFor?.(inkPage) ?? []}
              inkNotes={app.readerNotes}
              inkPage={inkPage}
              onTap={onPress}
              onPencilTouch={onPencilTouch}
            />
          ) : !isManual && !sealed && !far && (app.readerNotes?.strokesFor?.(inkPage)?.length ?? 0) > 0 ? (
            // 侧页有笔记时才挂原生画布，避免翻页时笔记消失；无笔记走轻量图片
            <NativePencilCanvas
              sessionKey={sessionKey}
              roleId={roleId}
              pageKey={pageKey}
              pageNum={pageNum}
              imageUrl={imageUrl}
              placeholderUrl={imageUrl}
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
              contentFit={isManual ? 'contain' : 'cover'}
              onImageSize={onImageSize}
              style={StyleSheet.absoluteFill}
            />
          )}
          {!isCover && isCenter && !offlineMissing && !sealed && ((Platform.OS !== 'web' && !isNativePencilKitAvailable()) || (Platform.OS === 'web' && penDrawing)) ? (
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
          {/* 流程手册相邻页统一通过外层容器 opacity: 0.5 区分层级，不再叠加额外遮罩 */}
          {!isCover && (sealed || opening) && Platform.OS !== 'web' ? (
            <Animated.View
              pointerEvents={sealed ? 'auto' : 'none'}
              style={[StyleSheet.absoluteFill, styles.sealedWrap, { backgroundColor: paperBgResolved }, sealedCoverStyle]}
            >
              <NumeralFill page={pageNum} width={width} height={height} source={source} progress={holdProgress} reveal={reveal} nightMode={nightMode} paperTone={paperTone} />
            </Animated.View>
          ) : !isCover && (sealed || revealing) ? (
            <WebFrostedSeal
              pageNum={pageNum}
              holdProgress={holdProgress}
              reveal={reveal}
              opening={revealing}
            />
          ) : null}
          {isCenter && isNextToOpen && sealed && !opening && !offlineMissing && app.online ? (
            <View pointerEvents="none" style={styles.holdHint}>
              <Text style={[styles.holdHintText, { color: palette.ink, backgroundColor: palette.panel }]}>长按拆开</Text>
            </View>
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
});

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
  totalPages,
  pageKind,
  fromSplit = false,
  flashRim = false,
  flashRimKey = 0,
  onChangePage,
  onClose,
}: {
  isRole: boolean;
  initialPage: number;
  externalPage: number;
  maxPage: number;
  totalPages: number;
  pageKind: 'role' | 'handbook' | 'truth';
  fromSplit?: boolean;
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
  // Only an explicit swipe may visit one sealed placeholder. Never publish it as reading progress.
  const pageLimit = isRole ? Math.min(totalPages, maxPage + 1) : maxPage;
  const sealed = isRole && page > maxPage;
  const [fingerWriting, setFingerWriting] = useState(false);
  const [unlockStatus, setUnlockStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  const currentPageRef = useRef(page);
  currentPageRef.current = page;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const unlock = () => {
    if (!sealed || page !== maxPage + 1 || unlockStatus === 'pending') return;
    const valid = () => mounted.current && currentPageRef.current === page;
    const reject = () => { if (valid()) setUnlockStatus('failed'); };
    friction.tap('sealed', true);
    setUnlockStatus('pending');
    if (!app.openPage(page, () => {
      if (!valid()) return;
      setUnlockStatus('idle');
      onChangePage(page);
      if (Platform.OS !== 'web') void Haptics.selectionAsync();
    }, reject)) reject();
  };
  const [isZoomed, setIsZoomed] = useState(false);
  const [fsPenOpen, setFsPenOpen] = useState(() => Boolean(app.readerPenOpen));
  const [fsCaptureActive, setFsCaptureActive] = useState(false);
  const [fsCaptureBusy, setFsCaptureBusy] = useState(false);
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

  const isPortrait = winW < winH;
  const boardOpen = Boolean(isRole && app.personalBoardOpen);
  const splitBoard = Boolean(boardOpen && !isPortrait);
  const fsAvailW = splitBoard ? Math.round(winW / 2) : winW;
  const decision = readerDecision({
    mode: sealed ? 'sealed' : 'full', portrait: winW < winH, finger: isRole && fingerWriting,
    zoom: isZoomed, network: app.connectionHealth,
  }, nativeAvailable);
  const supportsInk = decision.writable && (isRole || Platform.OS === 'ios');
  const useNativeRoleCanvas = supportsInk && nativeAvailable;
  const { sourcePage } = readerPaging(app, pageKind);
  const inkPage = readerInkPage(pageKind, sourcePage(page));
  const stageW = useNativeRoleCanvas ? fsAvailW : Math.round(fsAvailW * 0.92);
  const stageH = useNativeRoleCanvas ? winH : Math.round(winH * 0.88);

  const pageKey = `${pageKind}_${sourcePage(page)}`;
  const paperTone = app.paperTone ?? 'orig';
  const resolvedNight = paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : app.night;
  const activeTool = app.readerNotes?.tool ?? 'off';
  const penActive = isRole && !nativeAvailable && !sealed && fsPenOpen && activeTool !== 'off';
  const fingerActive = decision.finger;

  const { position: fsPosition, settle: settleFsPage } = usePagedPosition(page, pageKind);
  const fsSwipeStart = useSharedValue(page);
  const fsSwiping = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const isZoomedSV = useSharedValue(0);
  const pinching = useSharedValue(false);
  const containedRect = computeContainedPageRect(stageW, stageH, DEFAULT_PAGE_ASPECT);
  const panPointerCount = decision.panPointers;

  useEffect(() => {
    isZoomedSV.value = isZoomed ? 1 : 0;
  }, [isZoomed, isZoomedSV]);

  useEffect(() => {
    setClearedTick(0);
    setUnlockStatus('idle');
    // 保持当前缩放倍数，翻页时回到新页左上角（R-03）
    const curScale = savedScale.value > 1.05 ? savedScale.value : 1;
    const nextTx = curScale > 1.05 ? Math.max(0, (containedRect.width * curScale - fsAvailW) / 2) : 0;
    const nextTy = curScale > 1.05 ? Math.max(0, (containedRect.height * curScale - winH) / 2) : 0;
    scale.value = curScale;
    savedScale.value = curScale;
    tx.value = nextTx;
    ty.value = nextTy;
    savedTx.value = nextTx;
    savedTy.value = nextTy;
    dismissY.value = 0;
    transformRef.current = { scale: curScale, tx: nextTx, ty: nextTy };
  }, [page]);

  useEffect(() => {
    if (!isRole || typeof PencilKitBridge?.preloadDrawings !== 'function') return;
    const keys = [-2, -1, 0, 1, 2]
      .map((d) => page + d)
      .filter((n) => n >= 1 && n <= maxPage)
      .map((n) => `${pageKind}_${sourcePage(n)}`);
    if (keys.length > 0) {
      void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, keys);
    }
  }, [app.pencilSessionKey, app.pencilRoleKey, isRole, maxPage, page, pageKind, sourcePage]);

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
      if (next >= 1 && next <= pageLimit) {
        if (Platform.OS !== 'web') void Haptics.selectionAsync();
        setPage(next);
        if (next <= maxPage) onChangePage(next);
        else setControlsVisible(true);
      }
    },
    [maxPage, pageLimit, onChangePage, page],
  );

  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearControlsTimer = useCallback(() => {
    if (controlsTimerRef.current !== null) {
      clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    clearControlsTimer();
    if (!controlsVisible || fsPenOpen || fsCaptureActive || sealed) return;
    controlsTimerRef.current = setTimeout(() => {
      controlsTimerRef.current = null;
      setControlsVisible(false);
    }, 3000);
    return clearControlsTimer;
  }, [controlsVisible, fsPenOpen, fsCaptureActive, sealed, clearControlsTimer]);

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
        if (!pinching.value && Math.abs(e.scale - 1) < 0.035) return;
        pinching.value = true;
        fsSwiping.value = 0;
        fsPosition.value = page;
        const nextScale = Math.min(4, Math.max(1, savedScale.value * e.scale));
        scale.value = nextScale;
        const bounds = readerDrag(tx.value, ty.value, 0, 0, nextScale,
          containedRect.width, containedRect.height, fsAvailW, winH);
        tx.value = bounds.tx;
        ty.value = bounds.ty;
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
        if (boardOpen && savedScale.value <= 1.05 && e.scale < 0.85) {
          runOnJS(onClose)();
          return;
        }
        savedScale.value = scale.value;
        savedTx.value = tx.value;
        savedTy.value = ty.value;
        if (scale.value <= 1.05) {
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

  const commitFsPage = (target: number) => {
    settleFsPage(target);
    stepPage(target - page);
  };
  // A pinch owns the sequence until all pointers lift.
  const pan = attachStylusGuard(
    Gesture.Pan()
      .minPointers(panPointerCount)
      .maxPointers(panPointerCount)
      .averageTouches(true)
      .minDistance(7)
      .onBegin(() => {
        'worklet';
        pinching.value = false;
      })
      .onUpdate((e) => {
        'worklet';
        if (pinching.value || e.pointerType === STYLUS_POINTER_TYPE ||
            (e.numberOfPointers != null && e.numberOfPointers !== panPointerCount)) return;
        if (scale.value > 1.05) {
          const bounded = readerDrag(savedTx.value, savedTy.value, e.translationX, e.translationY,
            scale.value, containedRect.width, containedRect.height, fsAvailW, winH);
          tx.value = bounded.tx;
          ty.value = bounded.ty;
        } else {
          if (fsSwiping.value === 0) {
            fsSwiping.value = Math.abs(e.translationY) > Math.abs(e.translationX) ? 2 : 1;
            fsSwipeStart.value = fsPosition.value;
          }
          if (fsSwiping.value === 2) {
            if (!fingerActive) ty.value = e.translationY;
          } else {
            fsPosition.value = rubberPosition(fsSwipeStart.value - e.translationX / fsAvailW, 1, pageLimit);
          }
        }
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          tx.value = savedTx.value;
          ty.value = savedTy.value;
          fsSwiping.value = 0;
          fsPosition.value = withSpring(page, swipeSpring());
          return;
        }
        if (pinching.value || e.pointerType === STYLUS_POINTER_TYPE) return;
        if (scale.value > 1.05) {
          const bounded = readerDrag(savedTx.value, savedTy.value, e.translationX, e.translationY,
            scale.value, containedRect.width, containedRect.height, fsAvailW, winH);
          savedTx.value = tx.value = bounded.tx;
          savedTy.value = ty.value = bounded.ty;
          if (bounded.direction) runOnJS(stepPage)(bounded.direction);
          return;
        }
        const vertical = fsSwiping.value === 2;
        if (fsSwiping.value === 0) return;
        fsSwiping.value = 0;
        if (vertical) {
          if (!fingerActive && (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850)) runOnJS(onClose)();
          else ty.value = withSpring(0);
          return;
        }
        const target = swipeTarget(Math.round(fsSwipeStart.value), e.translationX, e.velocityX, 60, 1, pageLimit);
        fsPosition.value = withSpring(target, swipeSpring(-e.velocityX / fsAvailW));
        if (target !== page) runOnJS(commitFsPage)(target);
      })
      .onFinalize((_, ok) => {
        'worklet';
        if (ok || fsSwiping.value === 0) return;
        fsSwiping.value = 0;
        ty.value = withSpring(0);
        fsPosition.value = withSpring(page, swipeSpring());
      }),
  );

  // Native zoom and two-finger drags are routed inside UIScrollView, never to the page strip.
  const nativePageSwipe = attachStylusGuard(
    Gesture.Pan()
      .activeOffsetX([-7, 7])
      .failOffsetY([-24, 24])
      .maxPointers(1)
      .enabled(decision.nativeOuterSwipe)
      .onUpdate((e) => {
        'worklet';
        if (isZoomedSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        if (fsSwiping.value === 0) {
          fsSwiping.value = 1;
          fsSwipeStart.value = fsPosition.value;
        }
        fsPosition.value = rubberPosition(fsSwipeStart.value - e.translationX / fsAvailW, 1, pageLimit);
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          fsSwiping.value = 0;
          fsPosition.value = withSpring(page, swipeSpring());
          return;
        }
        if (fsSwiping.value === 0 || e.pointerType === STYLUS_POINTER_TYPE) return;
        fsSwiping.value = 0;
        const target = swipeTarget(Math.round(fsSwipeStart.value), e.translationX, e.velocityX, 64, 1, pageLimit);
        fsPosition.value = withSpring(target, swipeSpring(-e.velocityX / fsAvailW));
        if (target !== page) runOnJS(commitFsPage)(target);
      })
      .onFinalize((_, ok) => {
        'worklet';
        if (ok || fsSwiping.value === 0) return;
        fsSwiping.value = 0;
        fsPosition.value = withSpring(page, swipeSpring());
      }),
  );

  const doubleTap = attachStylusGuard(
    Gesture.Tap()
      .enabled(!fingerActive)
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

  const pageHitLeft = (fsAvailW - stageW) / 2 + containedRect.x;
  const pageHitTop = (winH - stageH) / 2 + containedRect.y;
  const pageHitRight = pageHitLeft + containedRect.width;
  const pageHitBottom = pageHitTop + containedRect.height;

  const singleTapRaw = Gesture.Tap().enabled(decision.tap !== 'ink');
  const singleTap = attachStylusGuard(
    (typeof (singleTapRaw as { requireExternalGestureToFail?: (g: unknown) => typeof singleTapRaw }).requireExternalGestureToFail === 'function'
      ? singleTapRaw.requireExternalGestureToFail(doubleTap)
      : singleTapRaw
    ).onEnd((e, ok) => {
      'worklet';
      if (ok === false) return;
      if (e.pointerType === STYLUS_POINTER_TYPE) return;
      // 放大态轻点不复位缩放（R-04）：仅显隐工具栏
      if (scale.value > 1.05) {
        runOnJS(toggleControls)();
        return;
      }
      // 分屏轻点左书页进入的单页全屏：未放大且非手写时，再轻点一下回到原分屏（R-01）
      if (fromSplit && !fingerActive) {
        runOnJS(onClose)();
        return;
      }
      const inPage =
        e.x >= pageHitLeft &&
        e.x <= pageHitRight &&
        e.y >= pageHitTop &&
        e.y <= pageHitBottom;
      if (inPage && supportsInk) {
        runOnJS(toggleControls)();
      } else if (!boardOpen) {
        runOnJS(onClose)();
      }
    }),
  );

  const undoFallback = () => app.readerNotes?.undoStroke?.(inkPage);
  const redoFallback = () => app.readerNotes?.redoStroke?.(inkPage);
  const watchFsNotes = useCallback(
    (listener: () => void) =>
      typeof app.readerNotes?.subscribe === 'function' ? app.readerNotes.subscribe(listener) : () => {},
    [app.readerNotes],
  );
  const readFsNotesHistory = useCallback(
    () => `${Boolean(app.readerNotes?.canUndo?.(inkPage))}:${Boolean(app.readerNotes?.canRedo?.(inkPage))}`,
    [app.readerNotes, inkPage],
  );
  useSyncExternalStore(watchFsNotes, readFsNotesHistory, readFsNotesHistory);
  const { history: nativeFsHistory, refresh: refreshNativeFsHistory } = useNativePencilHistory(
    useNativeRoleCanvas && !sealed,
    app.pencilSessionKey,
    app.pencilRoleKey,
    pageKey,
  );
  const canFsUndo = !sealed && (useNativeRoleCanvas ? nativeFsHistory.canUndo : Boolean(app.readerNotes?.canUndo?.(inkPage)));
  const canFsRedo = !sealed && (useNativeRoleCanvas ? nativeFsHistory.canRedo : Boolean(app.readerNotes?.canRedo?.(inkPage)));
  const historyTap = (count: number, apply: () => void) => attachStylusGuard(
    Gesture.Tap().enabled(supportsInk && decision.twoTap === 'undo').minPointers(count).maxDistance(8).maxDuration(250)
      .onEnd((_e, ok) => {
        'worklet';
        if (ok) runOnJS(apply)();
      }),
  );
  const composed = Gesture.Simultaneous(pinch, pan,
    Gesture.Exclusive(historyTap(3, redoFallback), historyTap(2, undoFallback), doubleTap, singleTap));

  const imgAnim = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value + dismissY.value },
      { scale: scale.value },
    ],
  }));

  const nativeStageAnim = useAnimatedStyle(() => ({
    transform: [
      { translateY: dismissY.value },
    ],
  }));

  // 所有页排在一条长带上，只移动长带：换页时中间页和邻页原地换角色，画面不动
  const fsStripAnim = useAnimatedStyle(() => ({
    transform: [{ translateX: -fsPosition.value * fsAvailW }],
  }));
  const fsStripStyle = { position: 'absolute' as const, left: 0, top: 0, width: (pageLimit + 1) * fsAvailW, height: winH };
  const fsCellStyle = (n: number) => ({
    position: 'absolute' as const, left: n * fsAvailW, top: 0, width: fsAvailW, height: winH,
    alignItems: 'center' as const, justifyContent: 'center' as const,
  });
  const sealedStyle = {
    backgroundColor: palette.paper, width: containedRect.width, height: containedRect.height,
    alignItems: 'center' as const, justifyContent: 'center' as const, borderRadius: 8,
  };
  const fsNeighbors = [page - 1, page + 1].filter((n) => n >= 1 && n <= pageLimit).map((n) => (
    <View key={`near-${n}`} pointerEvents="none" style={fsCellStyle(n)}>
      {n > maxPage ? (
        <View style={sealedStyle}><Text style={{ color: palette.paperInk }}>第 {n} 页 · 未拆封</Text></View>
      ) : <NightFilterImage
        source={resolveImageSource(pageImageSource(app, pageKind, sourcePage(n)))}
        nightMode={resolvedNight}
        paperTone={paperTone}
        contentFit="contain"
        style={{ width: stageW, height: stageH }}
      />}
    </View>
  ));

  const fullDesc = sealed ? null : pageImageSource(app, pageKind, sourcePage(page), { full: true });
  const stdDesc = sealed ? null : pageImageSource(app, pageKind, sourcePage(page));
  const fullSrc = fullDesc && resolveImageSource(fullDesc);
  const stdSrc = stdDesc && resolveImageSource(stdDesc);
  const fullUri = fullDesc?.kind === 'uri' ? (fullDesc.uri ?? null) : null;
  const stdUri = stdDesc?.kind === 'uri' ? (stdDesc.uri ?? null) : null;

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
    if (!fsPenOpen && !fingerActive) setFsPenOpen(true);
    const norm = mapPointToNorm(x, y);
    setClearedTick(0);
    app.readerNotes?.beginStroke?.(inkPage, norm.x, norm.y, 1, 1);
  };

  const handleFallbackInkMove = (x: number, y: number) => {
    const norm = mapPointToNorm(x, y);
    app.readerNotes?.extendStroke?.(norm.x, norm.y, 1, 1);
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
    } else if (!boardOpen) {
      onClose();
    }
  };

  const handleFullscreenCaptureAction = async (
    action: ReaderCaptureAction,
    cropRect: NotebookCropRect,
  ) => {
    if (fsCaptureBusy || !isRole || sealed) return;
    setFsCaptureBusy(true);
    try {
      await executeReaderCaptureAction(app, {
        action,
        cropRect,
        displayPage: page,
        sourcePage: sourcePage(page),
        onTip: (msg) => {
          app.pendingToast = msg;
          app.notify();
        },
      });
    } finally {
      setFsCaptureBusy(false);
    }
  };

  return (
    <WebDialogContainer
      visible
      accessibilityLabel="全屏阅读"
      onClose={onClose}
      style={
        splitBoard
          ? [{ position: 'absolute', left: 0, top: 0, bottom: 0, width: fsAvailW, zIndex: 40 }]
          : Platform.OS === 'web'
            ? [StyleSheet.absoluteFill, { zIndex: isRole && app.personalBoardOpen ? 40 : 50 }]
            : undefined
      }
    >
      <View
        style={[
          styles.fsRoot,
          { backgroundColor: designAlpha(palette.deep, 0.97) },
          splitBoard ? { width: fsAvailW } : null,
        ]}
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
          StyleSheet.absoluteFill,
        ]}
      >
        {sealed ? (
          <GestureDetector gesture={nativePageSwipe}>
            <View testID="fs-sealed-stage" style={styles.fsGestureRoot} collapsable={false}>
              <Animated.View style={[fsStripStyle, fsStripAnim]}>
                {fsNeighbors}
                <View style={fsCellStyle(page)}>
                  <Pressable testID="fs-sealed-page" style={sealedStyle}
                    accessibilityRole="button" accessibilityLabel={`长按拆封第 ${page} 页`}
                    accessibilityState={{ busy: unlockStatus === 'pending' }}
                    onPress={() => friction.tap('sealed', false)}
                    onLongPress={unlock} delayLongPress={dur('sK.holdUnseal') / 2}>
                    <Text style={{ color: palette.paperInk, fontSize: 24 }}>第 {page} 页</Text>
                    <Text style={{ color: palette.paperInk, marginTop: 16 }}>
                      {unlockStatus === 'pending' ? '正在拆封' : unlockStatus === 'failed' ? '暂时无法拆封，请重新长按' : '长按拆封本页'}
                    </Text>
                  </Pressable>
                </View>
              </Animated.View>
            </View>
          </GestureDetector>
        ) : useNativeRoleCanvas ? (
          <GestureDetector gesture={nativePageSwipe}>
            <View style={styles.fsGestureRoot} collapsable={false}>
            <Animated.View style={[fsStripStyle, fsStripAnim]}>
            {fsNeighbors}
            <View key="current" style={fsCellStyle(page)}>
            <Animated.View style={[styles.fsNativeWrap, { width: stageW, height: stageH }, nativeStageAnim]}>
              <NativePencilCanvas
                sessionKey={app.pencilSessionKey}
                roleId={app.pencilRoleKey}
                pageKey={pageKey}
                pageNum={page}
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
                allowFingerDrawing={fingerActive}
                onEdgePage={(dir) => stepPage(dir)}
                onZoomChanged={(z) => setIsZoomed(z)}
                onTap={toggleControls}
                onPencilTouch={(finger) => {
                  setClearedTick(0);
                  if (!finger) app.setPencilToolPickerVisible(true);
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
              {!fingerActive && !isZoomed && !boardOpen && containedRect.y > 1 ? (
                <>
                  <Pressable
                    testID="fs-margin-top"
                    accessibilityRole="button"
                    accessibilityLabel="关闭全屏阅读"
                    onPress={handleNativeMarginPress}
                    style={{ position: 'absolute', left: 0, right: 0, top: 0, height: containedRect.y }}
                  />
                  <Pressable
                    testID="fs-margin-bottom"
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
              {!fingerActive && !isZoomed && !boardOpen && containedRect.x > 1 ? (
                <>
                  <Pressable
                    testID="fs-margin-left"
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
                    testID="fs-margin-right"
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
            </View>
            </Animated.View>
            </View>
          </GestureDetector>
        ) : (
          <GestureDetector gesture={composed}>
            <View style={styles.fsGestureRoot}>
              <Animated.View style={[fsStripStyle, fsStripAnim]}>
              {fsNeighbors}
              <View key="current" style={fsCellStyle(page)}>
              <Animated.View style={[styles.fsStage, { width: stageW, height: stageH }, imgAnim]}>
              {supportsInk ? (
                <NativePencilCanvas
                  sessionKey={app.pencilSessionKey}
                  roleId={app.pencilRoleKey}
                  pageKey={pageKey}
                  pageNum={page}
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
              </Animated.View>
              {supportsInk && !nativeAvailable && ((Platform.OS !== 'web') || penActive || fingerActive) ? (
                <StylusInkOverlay
                  testID="fs-fallback-ink-pad"
                  key={pageKey}
                  allowWebMouse={penActive || fingerActive}
                  allowFingerDrawing={fingerActive}
                  simultaneousWith={composed}
                  onStrokeCancel={() => app.readerNotes?.cancelStroke?.()}
                  onStrokeHold={() => app.readerNotes?.straightenDraft?.()}
                  onStrokeStart={handleFallbackInkStart}
                  onStrokeMove={handleFallbackInkMove}
                  onStrokeEnd={(straighten) => app.readerNotes?.endStroke?.(straighten)}
                />
              ) : null}
            </View>
          </GestureDetector>
        )}

        {/* 非原生全屏左侧笔工具条 */}
        {isRole && !sealed && !nativeAvailable && fsPenOpen ? (
          <View style={[styles.fsPensWrap, { top: topBarTop + 58, left: 20 }]}>
            <PensBar
              pageNum={page}
              inkPage={inkPage}
              pageKey={pageKey}
              testIdPrefix="fs-pen"
              onStartDrawing={() => setClearedTick(0)}
            />
          </View>
        ) : null}
      </View>

      {/* 顶部悬浮不透明深色胶囊工具栏（R-06 / R-07 / R-11） */}
      {controlsVisible || !supportsInk || fsPenOpen ? (
        <View
          style={[
            styles.fsTopBar,
            {
              top: topBarTop,
              left: 20,
              right: 20,
            },
          ]}
          pointerEvents="box-none"
        >
          <View
            testID="fs-top-capsule"
            style={[
              styles.fsTopCapsule,
              {
                backgroundColor: 'rgba(18, 18, 22, 0.90)',
                borderColor: 'rgba(255, 255, 255, 0.16)',
              },
            ]}
          >
            <View style={styles.fsTopLeft}>
              <View style={styles.fsPagePill}>
                <Text
                  testID="fs-page-indicator"
                  style={[styles.fsPageText, { color: '#f5f2eb' }, FONT.tabularNums]}
                >
                  第 {page} / {totalPages} 页
                </Text>
              </View>
              {isZoomed ? (
                <ActionPressable
                  testID="fs-reset-zoom-btn"
                  accessibilityRole="button"
                  accessibilityLabel="复位页面缩放为 1.0 倍"
                  hitSlop={6}
                  onPress={resetZoomAll}
                >
                  <View style={[styles.fsPagePill, styles.fsDarkSubPill]}>
                    <Text style={[styles.fsResetZoomText, { color: palette.brass }, FONT.tabularNums]}>
                      复位 1.0x
                    </Text>
                  </View>
                </ActionPressable>
              ) : null}
            </View>

            <View style={styles.fsTopRight}>
            {isRole && !sealed ? (
              <ActionPressable
                testID="fs-capture-btn"
                {...toggleButtonA11y(fsCaptureActive)}
                accessibilityLabel="截取当前页片段"
                hitSlop={5}
                onPress={() => {
                  playSfx('tap');
                  setFsCaptureActive((prev) => !prev);
                }}
              >
                <GlassSurface
                  borderRadius={20}
                  tintColor={fsCaptureActive ? designAlpha(palette.brass, 0.24) : undefined}
                  style={[
                    styles.fsToolBtn,
                    { width: 'auto', paddingHorizontal: 12 },
                    fsCaptureActive ? { borderColor: designAlpha(palette.brass, 0.55), borderWidth: 1 } : null,
                  ]}
                >
                  <Text style={{ fontFamily: FONT.serif, fontSize: 13, color: fsCaptureActive ? palette.brass : palette.ink }}>
                    截取
                  </Text>
                </GlassSurface>
              </ActionPressable>
            ) : null}
            {supportsInk ? (
              <>
                {isRole ? (
                  <ActionPressable
                    testID="fs-finger-btn"
                    {...toggleButtonA11y(fingerActive)}
                    accessibilityLabel="手指书写"
                    hitSlop={5}
                    onPress={() => {
                      friction.mode('finger', !fingerActive);
                      setFingerWriting(!fingerActive);
                      setControlsVisible(true);
                      if (!fingerActive && !nativeAvailable && activeTool === 'off') app.readerNotes?.selectTool?.('pen');
                    }}
                  >
                    <GlassSurface borderRadius={20} style={[styles.fsToolBtn, fingerActive ? { backgroundColor: palette.brass } : null]}>
                      <AppIcon name="hand" size={17} color={fingerActive ? palette.bg : palette.ink} />
                    </GlassSurface>
                  </ActionPressable>
                ) : null}
                <ActionPressable
                  testID="fs-pen-btn"
                  {...toggleButtonA11y(nativeAvailable ? app.pencilToolPickerVisible : fsPenOpen)}
                  accessibilityLabel={
                    nativeAvailable
                      ? app.pencilToolPickerVisible ? '收起笔盒' : '打开笔盒'
                      : fsPenOpen ? '收起手写笔工具' : '打开手写笔工具'
                  }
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
                      } else if (!fingerActive && !next && (app.readerNotes?.tool ?? 'off') !== 'off') {
                        app.readerNotes?.selectTool?.('off');
                      }
                    }
                  }}
                >
                  <GlassSurface
                    borderRadius={20}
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
                </ActionPressable>
                <ActionPressable
                  testID="fs-undo-btn"
                  accessibilityRole="button"
                  accessibilityLabel={`撤销第 ${page} 页笔画`}
                  accessibilityState={{ disabled: !canFsUndo }}
                  disabled={!canFsUndo}
                  hitSlop={6}
                  onPress={() => {
                    if (!canFsUndo) return;
                    playSfx('tap');
                    if (useNativeRoleCanvas) {
                      void PencilKitBridge.undo?.(pageKey)?.then(() => refreshNativeFsHistory());
                    } else undoFallback();
                  }}
                >
                  <GlassSurface borderRadius={20} style={[styles.fsToolBtn, !canFsUndo && { opacity: 0.42 }]}>
                    <AppIcon name="undo" size={16} color={palette.ink} />
                  </GlassSurface>
                </ActionPressable>
                <ActionPressable
                  testID="fs-redo-btn"
                  accessibilityRole="button"
                  accessibilityLabel={`重做第 ${page} 页笔画`}
                  accessibilityState={{ disabled: !canFsRedo }}
                  disabled={!canFsRedo}
                  hitSlop={6}
                  onPress={() => {
                    if (!canFsRedo) return;
                    playSfx('tap');
                    setClearedTick(0);
                    if (useNativeRoleCanvas) {
                      void PencilKitBridge.redo?.(pageKey)?.then(() => refreshNativeFsHistory());
                    } else redoFallback();
                  }}
                >
                  <GlassSurface borderRadius={20} style={[styles.fsToolBtn, !canFsRedo && { opacity: 0.42 }]}>
                    <AppIcon name="redo" size={16} color={palette.ink} />
                  </GlassSurface>
                </ActionPressable>
                <HoldButton
                  testID="fs-clear-ink-hold"
                  variant="warn"
                  durationMs={1100}
                  height={40}
                  borderRadius={20}
                  label="清空本页"
                  doneLabel="本页已清空"
                  doneFillHidden
                  isDone={pageIsCleared}
                  onProgress={setEraseProgress}
                  onComplete={handleClearFullscreenPage}
                  hitSlop={4}
                  style={{ paddingLeft: 12, paddingRight: 12 }}
                  textStyle={{ fontSize: 12 }}
                />
              </>
            ) : null}
            <ActionPressable testID="fs-close-btn" accessibilityRole="button" accessibilityLabel="关闭全屏阅读"
              hitSlop={5} onPress={onClose}>
              <GlassSurface borderRadius={20} style={styles.fsToolBtn}>
                <AppIcon name="x" size={16} color="#f5f2eb" />
              </GlassSurface>
            </ActionPressable>
            </View>
          </View>
        </View>
      ) : null}

      {isRole && !sealed && fsCaptureActive ? (
        <ReaderCaptureOverlay
          visible
          pageNum={page}
          busy={fsCaptureBusy}
          onCancel={() => setFsCaptureActive(false)}
          onAction={(action, cropRect) => {
            setFsCaptureActive(false);
            void handleFullscreenCaptureAction(action, cropRect);
          }}
        />
      ) : null}
      </View>
    </WebDialogContainer>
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
    flexDirection: 'row',
    gap: SPACE[5],
  },
  manualTab: {
    minHeight: SHAPE.androidTouch,
    paddingHorizontal: SPACE[1],
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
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
  holdHint: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: '9%',
  },
  holdHintText: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[1],
    borderRadius: SHAPE.chip,
    overflow: 'hidden',
  },
  pnoWrap: {
    position: 'absolute',
    bottom: 88,
    alignSelf: 'center',
  },
  pageAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[3],
    minHeight: SPACE[8],
    minWidth: SHAPE.androidTouch,
    justifyContent: 'center',
  },
  locator: {
    flexDirection: 'row',
    alignItems: 'center',
    height: SPACE[8],
    paddingHorizontal: SPACE[4],
    gap: SPACE[2],
  },
  pageDot: {
    width: SPACE[2],
    height: SPACE[2],
    borderRadius: SPACE[1],
  },
  pnoText: {
    fontSize: TYPE_SCALE.tabular,
    lineHeight: LEADING.control,
    letterSpacing: 0.5,
    fontVariant: ['tabular-nums'],
  },
  webSealNumBox: {
    height: 192,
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
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastWrap: {
    position: 'absolute',
    alignSelf: 'center',
    height: 40,
    paddingHorizontal: SPACE[4],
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
    justifyContent: 'center',
  },
  fsTopCapsule: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACE[2],
    paddingHorizontal: SPACE[2],
    paddingVertical: 4,
    borderRadius: 26,
    borderWidth: 1,
  },
  fsDarkSubPill: {
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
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
    height: 40,
    paddingHorizontal: SPACE[4],
    justifyContent: 'center',
    alignItems: 'center',
  },
  fsPageText: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    fontWeight: '600',
  },
  fsResetZoomText: {
    fontSize: TYPE_SCALE.meta,
    fontWeight: '600',
  },
  fsToolBtn: {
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
    gap: SPACE[2],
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
    fontSize: TYPE_SCALE.title,
    fontWeight: '600',
  },
  jsub: {
    fontSize: TYPE_SCALE.body,
    fontVariant: ['tabular-nums'],
  },
  jclose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpThumbRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  jumpThumbCell: {
    borderRadius: SPACE[1],
    overflow: 'hidden',
    position: 'relative',
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.26,
    shadowRadius: SPACE[3],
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
    fontSize: TYPE_SCALE.meta,
    letterSpacing: 0.9,
  },
  jnumPill: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    borderRadius: 8,
    paddingHorizontal: SPACE[2],
    paddingVertical: 2,
  },
  jnumText: {
    fontSize: TYPE_SCALE.meta,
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
    paddingHorizontal: SPACE[4],
    justifyContent: 'center',
  },
  offlineStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
  },
  offlineThumb: {
    width: 48,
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
    height: targetFor(Platform.OS),
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[5],
    zIndex: 18,
  },
  tbarTicks: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'relative',
  },
  tickRail: {
    position: 'absolute',
    left: -SPACE[2],
    right: -SPACE[2],
    height: SPACE[8],
    borderRadius: SHAPE.chip,
  },
  tickHit: {
    height: '100%',
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tickLine: {
    borderRadius: SPACE[1],
  },
  tbarCountBtn: {
    minHeight: targetFor(Platform.OS),
    minWidth: targetFor(Platform.OS),
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  tbarCountText: {
    fontSize: TYPE_SCALE.tabular,
    lineHeight: LEADING.control,
    letterSpacing: 0.5,
    fontVariant: ['tabular-nums'],
  },
  mthumb: {
    position: 'absolute',
    bottom: 46,
    width: 56,
    height: 76,
    marginLeft: -27,
    borderRadius: 4,
    borderWidth: 1,
    paddingTop: SPACE[2],
    paddingBottom: SPACE[2],
    paddingHorizontal: 8,
    justifyContent: 'space-between',
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.78,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
  },
  mthumbLines: {
    gap: SPACE[1],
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

