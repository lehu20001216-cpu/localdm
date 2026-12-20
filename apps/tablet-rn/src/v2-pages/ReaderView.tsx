import { Image, type ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type ImageStyle,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming, runOnJS } from 'react-native-reanimated';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useAndroidBack } from '../components/androidSystemUi';
import { toggleButtonA11y, WEB_NON_FOCUSABLE_PROPS } from '../components/webAria';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { PersonalBoardPanel } from '../components/PersonalBoardPanel';
import { ReaderCaptureOverlay, type ReaderCaptureAction } from '../components/ReaderCaptureOverlay';
import type { BoardStroke, BoardStrokePoint } from '../data/personalBoardStore';
import type { NotebookCropRect, NotebookEntry } from '../data/readerNotes';
import { APP_MOTION } from '../theme/appMotion';
import {
  carouselOffsetX,
  carouselOpacityAt,
  carouselScaleAt,
  computeCarouselMetrics,
} from '../utils/carouselLayout';
import { readerDrag } from '../utils/readerDrag';
import {
  computeFittedPageDimensions,
  computeReaderStageLayout,
  READER_DOTS_BOTTOM_OFFSET,
  READER_STAGE_UNSEAL_BOTTOM_OFFSET,
  READER_STAGE_UNSEAL_EXTRA_BOTTOM,
} from '../utils/readerLayout';
import { Frame, type FrameProps } from '../v2/Frame';
import { Capsule, IconButton, type KeyDownEventLike, Rise, ScreenHeading, Tabs, Toast, V2Pressable, V2TextInput, webKeyProps } from '../v2/kit';
import { MOTION } from '../v2/motion';
import { SHADOW, SONG, fade, mix, useV2 } from '../v2/theme';
import { AvatarPickerModal, type AvatarPickerModalProps } from './AvatarPickerModal';
import { ExtraIcon, ExtraIconButton } from './icons';
import {
  AdminNoticeBanner,
  BackdropBlur,
  DownloadBannerPill,
  HoldIconButton,
  HostStatusPill,
  PageDots,
  ReauthOverlay,
} from './kitExtra';
import { InkCanvasOverlay, PenToolbar, type InkStroke, type PenTool } from './PenToolbar';
import { PdfExportModal, type PdfExportModalProps } from './PdfExportModal';
import {
  ReadingSettingsModal,
  type FlipPrefMode,
  type PaperToneMode,
  type ReadingLayoutMode,
  type ReadingSettingsModalProps,
} from './ReadingSettingsModal';
import { RoleSeatModal, type RoleSeatModalProps } from './RoleSeatModal';

export interface ReaderPageItem {
  index: number;
  /** 正文从 1 数，封面传 0 */
  pageNum: number;
  isCover?: boolean;
  label?: string;
  source: ImageSource | null;
  /** 可选页面真实宽高比（width / height），用于手册页容器严格贴合图片边缘 */
  aspectRatio?: number;
  offlineMissing?: boolean;
  bookmarked?: boolean;
  annotated?: boolean;
}

export interface ReaderNoteEntry {
  id: string;
  pageNum: number;
  text: string;
  createdAt?: string;
  phaseTitle?: string | null;
}

export interface ReaderChapterItem {
  id: string;
  title: string;
  startPage: number;
  endPage?: number;
  snippet?: string;
}

export interface PersonalBoardReaderConfig {
  open: boolean;
  onChangeOpen: (open: boolean) => void;
  entries: readonly NotebookEntry[];
  strokes: readonly BoardStroke[];
  canUndo: boolean;
  canRedo: boolean;
  hasClipboardItem: boolean;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  onAddTextBox: (text: string, pageNum: number) => void;
  onCommitStroke: (points: BoardStrokePoint[], color: string) => void;
  onSyncNativeStrokes?: (strokes: BoardStroke[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveEntry: (entryId: string, toX: number, toY: number) => void;
  onUpdateEntryText: (entryId: string, text: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearBoard: () => void;
  onPasteFromClipboard: (x?: number, y?: number) => void;
  onJumpToSource: (entry: NotebookEntry) => void;
}

export interface ReaderCaptureConfig {
  busy?: boolean;
  onAction: (action: ReaderCaptureAction, cropRect: NotebookCropRect, pageNum: number) => void | Promise<void>;
}

export interface ReaderViewProps {
  section: 'book' | 'manual';
  /** 正式接线复用原有原生画布和连续捏合舞台；预览仍可独立使用。 */
  stageSlot?: React.ReactNode;
  statusSlot?: React.ReactNode;
  /** 隐藏顶底栏与悬浮工具条但不卸载 stageSlot，避免双指捏合中途销毁原生手势 */
  hideChrome?: boolean;
  frame: Omit<FrameProps, 'section'>;
  pages: readonly ReaderPageItem[];
  /** 角色本章节目录元数据，供跳页浮层「目录」与搜索使用 */
  chapters?: readonly ReaderChapterItem[];
  /** 页码分母（默认非封面页数；样例未加载全页时可传真实总页数） */
  displayTotalPages?: number;
  currentIndex: number;
  onChangeIndex: (index: number) => void;
  /** 角色本已拆封的正文页数（封面不算） */
  openedPages: number;
  unsealHoldMs?: number;
  onUnsealPage?: (pageNum: number) => void;
  /** 停读点阶段批量拆封控制（角色本）：严禁越过本阶段停读边界 */
  stageUnseal?: {
    stageLabel: string;
    displayEndPage: number;
    completed: boolean;
    hasNextStage: boolean;
    busy?: boolean;
    onUnsealStage: () => void;
  } | null;
  /** 手册模式：所有平板随时看真相，不加门槛 */
  hasTruth?: boolean;
  manualTab?: 'manual' | 'truth';
  onChangeManualTab?: (tab: 'manual' | 'truth') => void;
  layout: ReadingLayoutMode;
  onChangeLayout: (layout: ReadingLayoutMode) => void;
  paperTone: PaperToneMode;
  flipMode: FlipPrefMode;
  strokesByKey: Readonly<Record<string, readonly InkStroke[]>>;
  penTool: PenTool;
  penColor: string;
  penWidthRatio?: number;
  penBarOpen: boolean;
  /** 笔工具是否处于激活态（iPad 原生 PencilKit 时与 JS penBarOpen 解耦） */
  penActive?: boolean;
  fingerWriting: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onTogglePenBar: () => void;
  onToggleFingerWriting?: () => void;
  onChangePenTool: (tool: PenTool) => void;
  onChangePenColor: (color: string) => void;
  onChangePenWidthRatio?: (ratio: number) => void;
  onCommitStroke: (pageKey: string, stroke: InkStroke) => void;
  onEraseAt: (pageKey: string, pt: [number, number]) => void;
  onUndo: (pageKey: string) => void;
  onRedo: (pageKey: string) => void;
  onClearPage: (pageKey: string) => void;
  onStylusActivate?: () => void;
  zoomIndex?: number | null;
  onChangeZoomIndex?: (index: number | null) => void;
  jumpOpen?: boolean;
  onChangeJumpOpen?: (open: boolean) => void;
  noteEntries?: readonly ReaderNoteEntry[];
  noteDraft?: string;
  onAddNote?: (text: string, pageNum: number) => void;
  onChangeNoteDraft?: (text: string) => void;
  onRemoveNote?: (id: string) => void;
  onToggleBookmark?: (pageNum: number) => void;
  notesOpen?: boolean;
  onChangeNotesOpen?: (open: boolean) => void;
  personalBoard?: PersonalBoardReaderConfig | null;
  readerCapture?: ReaderCaptureConfig | null;
  pdfModal?: PdfExportModalProps | null;
  onOpenPdf?: () => void;
  settingsModal?: ReadingSettingsModalProps | null;
  seatModal?: RoleSeatModalProps | null;
  avatarPicker?: AvatarPickerModalProps | null;
  reauthorizing?: boolean;
  downloadBanner?: { state: 'downloading' | 'failed'; progress?: number; onRetry?: () => void } | null;
  hostStatus?: { state: 'speaking' | 'thinking' | 'paused'; onStop?: () => void } | null;
  adminNotice?: boolean;
  tip?: string | null;
  onDismissTip?: () => void;
}

const WEB_TONE_EYE = { filter: 'brightness(0.88) sepia(0.5)' } as ImageStyle;
const WEB_TONE_NR = { filter: 'invert(0.9) sepia(0.3) hue-rotate(-10deg) brightness(0.95)' } as ImageStyle;
const WEB_TONE_NIGHT = { filter: 'brightness(0.84) sepia(0.22)' } as ImageStyle;
const WEB_DIM_NIGHT = { filter: 'brightness(0.5)' } as ImageStyle;
const WEB_DIM_DAY = { filter: 'brightness(0.92)' } as ImageStyle;
const WEB_BLUR_22 = { backdropFilter: 'blur(22px)' } as ViewStyle;
const WEB_PERSPECTIVE = { perspective: '1700px' } as ViewStyle;

function usePageToneStyle(paperTone: PaperToneMode, dark: boolean, isCover: boolean) {
  const { c } = useV2();
  const webFilter = useMemo(() => {
    if (isCover || Platform.OS !== 'web') return null;
    if (paperTone === 'eye') return WEB_TONE_EYE;
    if (paperTone === 'nr') return WEB_TONE_NR;
    return dark ? WEB_TONE_NIGHT : null;
  }, [paperTone, dark, isCover]);

  const nativeTint = useMemo(() => {
    if (isCover || Platform.OS === 'web') return null;
    if (paperTone === 'eye') return mix(c.paperEye, 0.22);
    if (paperTone === 'nr') return mix(c.paperNightRead, 0.72);
    return dark ? mix(c.paperEye, 0.14) : null;
  }, [paperTone, dark, isCover, c.paperEye, c.paperNightRead]);

  return { webFilter, nativeTint };
}

const PagePaperImage = React.memo(function PagePaperImage({
  source,
  isCover,
  isManual = false,
  paperTone,
  dark,
  fallbackNum,
  priority = 'normal',
  onImageSize,
}: {
  source: ImageSource | null;
  isCover: boolean;
  isManual?: boolean;
  paperTone: PaperToneMode;
  dark: boolean;
  fallbackNum: number;
  priority?: 'low' | 'normal' | 'high';
  onImageSize?: (width: number, height: number) => void;
}) {
  const { c } = useV2();
  const [failed, setFailed] = useState<ImageSource | null>(null);
  const { webFilter, nativeTint } = usePageToneStyle(paperTone, dark, isCover);

  if (!source || failed === source) {
    return (
      <View
        style={[
          styles.paperFallback,
          { backgroundColor: isCover ? c.pop : c.paper },
        ]}
      >
        {!isCover && dark && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fade(0.11) }]} />
        )}
        <Text
          style={{
            fontFamily: SONG,
            fontSize: 28,
            fontWeight: '500',
            color: isCover ? c.ink2 : c.paperInk,
          }}
        >
          {isCover ? '封面' : fallbackNum}
        </Text>
      </View>
    );
  }

  const pageAlt = isCover ? '角色本封面' : `第 ${fallbackNum} 页`;

  return (
    <View style={styles.paperClip}>
      <Image
        source={source}
        alt={pageAlt}
        accessibilityLabel={pageAlt}
        contentFit={isManual ? 'contain' : 'cover'}
        priority={priority}
        transition={0}
        cachePolicy="memory-disk"
        onLoad={
          onImageSize
            ? (e) => {
                const iw = e?.source?.width;
                const ih = e?.source?.height;
                if (typeof iw === 'number' && typeof ih === 'number' && iw > 0 && ih > 0) {
                  onImageSize(iw, ih);
                }
              }
            : undefined
        }
        onError={() => setFailed(source)}
        style={[
          !isCover && !isManual ? styles.scanCrop : StyleSheet.absoluteFill,
          webFilter,
        ]}
      />
      {nativeTint && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: nativeTint }]} />
      )}
    </View>
  );
});

/** 未拆封盖面（对应 .sl）：长按数字自底向上染色并带暖光，非激活侧页隐藏底部文字。 */
function SealedFace({
  pageNum,
  pw,
  active,
  canUnseal,
  paperTone,
  holdMs,
  onUnseal,
  onShortTap,
}: {
  pageNum: number;
  pw: number;
  active: boolean;
  canUnseal: boolean;
  paperTone: PaperToneMode;
  holdMs: number;
  onUnseal: () => void;
  onShortTap: () => void;
}) {
  const { c, dark } = useV2();
  const [holdFrac, setHoldFrac] = useState(0);
  const [armed, setArmed] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startMsRef = useRef(0);
  const firedRef = useRef(false);
  const holdActiveRef = useRef(false);
  const armedRef = useRef(false);
  const suppressNextPressRef = useRef(false);
  const latest = useRef({ onUnseal, onShortTap, canUnseal });
  latest.current = { onUnseal, onShortTap, canUnseal };

  const clearArmTimer = useCallback(() => {
    if (armTimerRef.current !== null) {
      clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
  }, []);

  const cancelArm = useCallback((announce = true) => {
    clearArmTimer();
    suppressNextPressRef.current = false;
    if (!armedRef.current) return;
    armedRef.current = false;
    setArmed(false);
    if (announce) {
      const msg = '已取消拆封确认';
      setStatusMessage(msg);
      AccessibilityInfo?.announceForAccessibility?.(msg);
    } else {
      setStatusMessage('');
    }
  }, [clearArmTimer]);

  const stopTimer = useCallback((reset: boolean) => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    holdActiveRef.current = false;
    if (reset) setHoldFrac(0);
  }, []);

  useEffect(() => {
    if (!active || !canUnseal) cancelArm(false);
  }, [active, canUnseal, cancelArm]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st !== 'active') {
        stopTimer(true);
        cancelArm(false);
      }
    });
    return () => {
      sub.remove();
      stopTimer(false);
      cancelArm(false);
      if (suppressPressTimerRef.current !== null) {
        clearTimeout(suppressPressTimerRef.current);
        suppressPressTimerRef.current = null;
      }
    };
  }, [cancelArm, stopTimer]);

  const armUnseal = useCallback(() => {
    if (!latest.current.canUnseal) {
      latest.current.onShortTap();
      return;
    }
    clearArmTimer();
    armedRef.current = true;
    setArmed(true);
    const msg = `第 ${pageNum} 页已就绪，再次点击或按回车拆开，按 Esc 取消`;
    setStatusMessage(msg);
    AccessibilityInfo?.announceForAccessibility?.(msg);
    armTimerRef.current = setTimeout(() => {
      armTimerRef.current = null;
      cancelArm(true);
    }, 4000);
  }, [cancelArm, clearArmTimer, pageNum]);

  const confirmUnseal = useCallback(() => {
    if (!latest.current.canUnseal) {
      latest.current.onShortTap();
      return;
    }
    clearArmTimer();
    armedRef.current = false;
    setArmed(false);
    setStatusMessage('');
    latest.current.onUnseal();
  }, [clearArmTimer]);

  const bgColor =
    paperTone === 'nr'
      ? c.paperNightRead
      : paperTone === 'eye'
        ? c.paperEye
        : c.paper;

  const inkColor =
    paperTone === 'nr'
      ? c.paperNightReadInk
      : paperTone === 'eye'
        ? c.paperEyeInk
        : c.paperInk;

  const numFontSize = Math.round(pw * 0.5);
  const numLineHeight = Math.round(pw * 0.52);

  const handlePressIn = () => {
    firedRef.current = false;
    if (!canUnseal) return;
    holdActiveRef.current = true;
    startMsRef.current = Date.now();
    timerRef.current = setInterval(() => {
      if (!holdActiveRef.current) return;
      const frac = Math.min(1, (Date.now() - startMsRef.current) / Math.max(100, holdMs));
      setHoldFrac(frac);
      if (frac >= 1 && !firedRef.current) {
        firedRef.current = true;
        stopTimer(true);
        cancelArm(false);
        latest.current.onUnseal();
      }
    }, 30);
  };

  const handlePressOut = () => {
    const wasHolding = holdActiveRef.current;
    stopTimer(true);
    if (!firedRef.current && (!canUnseal || wasHolding)) {
      latest.current.onShortTap();
    }
  };

  const handlePress = () => {
    if (suppressNextPressRef.current) {
      suppressNextPressRef.current = false;
      return;
    }
    if (firedRef.current) {
      firedRef.current = false;
      return;
    }
    if (!latest.current.canUnseal) {
      latest.current.onShortTap();
      return;
    }
    if (armedRef.current) confirmUnseal();
    else armUnseal();
  };

  const handleBlur = () => {
    stopTimer(true);
    cancelArm(true);
  };

  const handleKeyDown = (e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (key === 'Escape') {
      if (armedRef.current) {
        e.preventDefault?.();
        e.stopPropagation?.();
        cancelArm(true);
      }
      return;
    }
    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      e.preventDefault?.();
      e.stopPropagation?.();
      suppressNextPressRef.current = true;
      if (suppressPressTimerRef.current !== null) clearTimeout(suppressPressTimerRef.current);
      suppressPressTimerRef.current = setTimeout(() => {
        suppressPressTimerRef.current = null;
        suppressNextPressRef.current = false;
      }, 0);
      if (!latest.current.canUnseal) {
        latest.current.onShortTap();
        return;
      }
      if (armedRef.current) confirmUnseal();
      else armUnseal();
    }
  };

  const faceInner = (
    <>
      {paperTone === 'orig' && dark && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fade(0.11) }]} />
      )}
      {holdFrac > 0 && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            <Defs>
              <RadialGradient id={`sealGlow-${pageNum}`} cx="50%" cy="50%" r="55%">
                <Stop offset="0" stopColor={c.ctaHi} stopOpacity={holdFrac * 0.72} />
                <Stop offset={`${Math.min(0.95, 0.16 + holdFrac * 0.6)}`} stopColor={c.acc} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x={0} y={0} width={100} height={100} fill={`url(#sealGlow-${pageNum})`} />
          </Svg>
        </View>
      )}
      <View pointerEvents="none" style={[styles.sealedNumWrap, { height: numLineHeight }]}>
        <Text
          allowFontScaling={false}
          style={[
            styles.sealedNum,
            {
              fontSize: numFontSize,
              lineHeight: numLineHeight,
              color: inkColor,
              opacity: 0.55 + holdFrac * 0.45,
            },
          ]}
        >
          {pageNum}
        </Text>
        {holdFrac > 0 && (
          <View style={[styles.sealedFillClip, { height: `${Math.round(holdFrac * 100)}%` }]}>
            <Text
              allowFontScaling={false}
              style={[
                styles.sealedNum,
                {
                  fontSize: numFontSize,
                  lineHeight: numLineHeight,
                  color: c.acc,
                },
              ]}
            >
              {pageNum}
            </Text>
          </View>
        )}
      </View>
      {active && (
        <Text pointerEvents="none" style={[styles.sealedPrompt, { color: armed ? c.acc : inkColor }]}>
          {armed ? '再次确认拆开' : '长按拆开'}
        </Text>
      )}
    </>
  );

  if (!active) {
    return (
      <View testID={`reader-seal-${pageNum}`} style={[styles.sealedBox, { backgroundColor: bgColor }]}>
        {faceInner}
      </View>
    );
  }

  return (
    <Pressable
      testID={`reader-seal-${pageNum}`}
      accessibilityRole="button"
      accessibilityLabel={armed ? `第 ${pageNum} 页，未拆封，再次确认拆开` : `第 ${pageNum} 页，未拆封，长按拆开`}
      accessibilityHint={armed ? statusMessage : '长按拆开，或点击、按回车或空格两次确认'}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      onBlur={handleBlur}
      {...webKeyProps(handleKeyDown)}
      style={[
        styles.sealedBox,
        { backgroundColor: bgColor },
        armed && { borderWidth: 2, borderColor: c.acc },
      ]}
    >
      {faceInner}
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
    </Pressable>
  );
}

/** 单个书页槽位（处理单页 3D / 双页跨页的位置、缩放、倾角、阴影与暗化）。 */
const DeckLeafSlot = React.memo(function DeckLeafSlot({
  testID,
  w,
  pw,
  ph,
  pageTop,
  tx,
  scale,
  rotateDeg,
  opacity,
  zIndex,
  originStr,
  dimmed,
  isManual = false,
  isActive = true,
  onPress,
  children,
}: {
  testID?: string;
  w: number;
  pw: number;
  ph: number;
  pageTop: number;
  tx: number;
  scale: number;
  rotateDeg: number;
  opacity: number;
  zIndex: number;
  originStr: string;
  dimmed: boolean;
  isManual?: boolean;
  isActive?: boolean;
  onPress?: (e: GestureResponderEvent) => void;
  children: React.ReactNode;
}) {
  const { dark, reduced } = useV2();
  const txSV = useSharedValue(tx);
  const scSV = useSharedValue(scale);
  const rotSV = useSharedValue(rotateDeg);
  const opSV = useSharedValue(opacity);

  useEffect(() => {
    if (reduced) {
      txSV.value = tx;
      scSV.value = scale;
      rotSV.value = rotateDeg;
      opSV.value = opacity;
    } else {
      const cfg = { duration: APP_MOTION.flipSettle.duration, easing: MOTION.flip.easing };
      txSV.value = withTiming(tx, cfg);
      scSV.value = withTiming(scale, cfg);
      rotSV.value = withTiming(rotateDeg, cfg);
      opSV.value = withTiming(opacity, APP_MOTION.chromeFade);
    }
  }, [tx, scale, rotateDeg, opacity, reduced, txSV, scSV, rotSV, opSV]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opSV.value,
    transform: [
      ...(Platform.OS !== 'web' ? [{ perspective: 1700 }] : []),
      { translateX: txSV.value },
      { scale: scSV.value },
      ...(rotSV.value !== 0 ? [{ rotateY: `${rotSV.value}deg` }] : []),
    ],
  }));

  const cardShadow = isManual
    ? isActive
      ? dark
        ? `0 14px 30px ${fade(0.34)}`
        : `0 12px 26px ${fade(0.18)}`
      : dark
        ? `0 6px 14px ${fade(0.18)}`
        : `0 6px 14px ${fade(0.1)}`
    : dark
      ? `0 30px 70px ${fade(0.55)}`
      : `0 22px 46px ${fade(0.22)}`;

  const nativeShadowStyle: ViewStyle | null =
    Platform.OS !== 'web' && isManual
      ? isActive
        ? {
            shadowColor: '#000000',
            shadowOpacity: dark ? 0.28 : 0.18,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 8 },
            elevation: 6,
          }
        : {
            shadowColor: '#000000',
            shadowOpacity: dark ? 0.12 : 0.08,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 4 },
            elevation: 2,
          }
      : null;

  const innerContent = (
    <>
      {children}
      {dimmed && Platform.OS !== 'web' && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: fade(dark ? 0.45 : 0.14) }]}
        />
      )}
    </>
  );

  return (
    <Animated.View
      testID={testID}
      pointerEvents={opacity > 0.05 ? 'auto' : 'none'}
      style={[
        styles.leafSlot,
        {
          left: Math.round((w - pw) / 2),
          top: pageTop,
          width: pw,
          height: ph,
          zIndex,
          ...(isManual ? { borderWidth: 0, borderColor: 'transparent', opacity } : null),
          boxShadow: cardShadow,
          transformOrigin: originStr,
        } as ViewStyle,
        nativeShadowStyle,
        dimmed && !isManual && Platform.OS === 'web' ? (dark ? WEB_DIM_NIGHT : WEB_DIM_DAY) : null,
        animStyle,
      ]}
    >
      {onPress ? (
        <V2Pressable
          accessibilityRole="button"
          accessibilityLabel="放大阅读当前页"
          onPress={onPress}
          style={styles.leafInner}
        >
          {innerContent}
        </V2Pressable>
      ) : (
        <View style={styles.leafInner}>{innerContent}</View>
      )}
    </Animated.View>
  );
});

/** 第二版「角色本」与「手册/真相」通用阅读器：支持单页 3D、双页捏合跨页、适宽、长按拆封、放大手写、跳页、PDF 导出与阅读设置。 */
export function ReaderView(p: ReaderViewProps) {
  const { c, dark, w, h, tall, s, dt, db, dl, dr, reduced } = useV2();

  const [localZoom, setLocalZoom] = useState<number | null>(null);
  const [localJump, setLocalJump] = useState(false);
  const [localNotesOpen, setLocalNotesOpen] = useState(false);
  const [captureActive, setCaptureActive] = useState(false);
  const [jumpFilter, setJumpFilter] = useState<'all' | 'chapters' | 'bookmarked' | 'annotated'>('all');
  const [jumpSearch, setJumpSearch] = useState('');
  const [notesScope, setNotesScope] = useState<'page' | 'all'>('page');
  const [notesKeyboardHeight, setNotesKeyboardHeight] = useState(0);
  const [internalTip, setInternalTip] = useState<string | null>(null);
  const [pillVisible, setPillVisible] = useState(false);
  const prevIdxRef = useRef<number | null>(null);
  const pillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const windowHeightRef = useRef(h);
  const activeKeyboardCoordsRef = useRef<{ height: number; screenY?: number; width?: number } | null>(null);

  const zoomIndex = p.zoomIndex !== undefined ? p.zoomIndex : localZoom;
  const setZoomIndex = p.onChangeZoomIndex ?? setLocalZoom;
  const jumpOpen = p.jumpOpen !== undefined ? p.jumpOpen : localJump;
  const setJumpOpen = p.onChangeJumpOpen ?? setLocalJump;
  const hasPersonalBoard = Boolean(p.personalBoard);
  const personalBoardOpen = hasPersonalBoard ? Boolean(p.personalBoard?.open) : false;
  const notesOpen = hasPersonalBoard ? false : (p.notesOpen !== undefined ? p.notesOpen : localNotesOpen);
  const setNotesOpen = p.onChangeNotesOpen ?? setLocalNotesOpen;
  const splitLandscape = personalBoardOpen && !tall;
  const readerPaneWidth = splitLandscape ? Math.round(w / 2) : w;
  const personalBoardWidth = splitLandscape
    ? w - readerPaneWidth
    : Math.min(w - 32, Math.max(320, Math.round(w * 0.82)));
  const [personalBoardMounted, setPersonalBoardMounted] = useState(personalBoardOpen);
  const boardUnmountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevPersonalBoardOpenRef = useRef(personalBoardOpen);
  const boardSlideX = useSharedValue(personalBoardOpen ? 0 : personalBoardWidth);

  const finishPersonalBoardExit = useCallback(() => {
    if (boardUnmountTimerRef.current !== null) {
      clearTimeout(boardUnmountTimerRef.current);
      boardUnmountTimerRef.current = null;
    }
    setPersonalBoardMounted(false);
  }, []);

  // 打开个人黑板时自动将双页跨页收起为单页；关闭个人黑板时不得自动切回跨页（R-01 / SH-01 / K-01）
  const { layout: readerLayout, onChangeLayout } = p;
  useEffect(() => {
    const prev = prevPersonalBoardOpenRef.current;
    prevPersonalBoardOpenRef.current = personalBoardOpen;
    if (!hasPersonalBoard || prev === personalBoardOpen) return;
    if (personalBoardOpen && readerLayout === 'two') {
      onChangeLayout('orig');
    }
  }, [hasPersonalBoard, personalBoardOpen, readerLayout, onChangeLayout]);

  // 0.35s 弹簧曲线拉出/收起，关闭时保留挂载直到退出动画完成
  useEffect(() => {
    if (boardUnmountTimerRef.current !== null) {
      clearTimeout(boardUnmountTimerRef.current);
      boardUnmountTimerRef.current = null;
    }
    if (personalBoardOpen) {
      setPersonalBoardMounted(true);
      boardSlideX.value = reduced
        ? 0
        : withSpring(0, { duration: 350, dampingRatio: 0.88 });
      return;
    }
    if (reduced) {
      boardSlideX.value = personalBoardWidth;
      setPersonalBoardMounted(false);
      return;
    }
    boardSlideX.value = withSpring(
      personalBoardWidth,
      { duration: 350, dampingRatio: 0.88 },
      (finished) => {
        'worklet';
        if (finished) {
          runOnJS(finishPersonalBoardExit)();
        }
      },
    );
    boardUnmountTimerRef.current = setTimeout(() => {
      boardUnmountTimerRef.current = null;
      setPersonalBoardMounted(false);
    }, 380);
    return () => {
      if (boardUnmountTimerRef.current !== null) {
        clearTimeout(boardUnmountTimerRef.current);
        boardUnmountTimerRef.current = null;
      }
    };
  }, [personalBoardOpen, personalBoardWidth, reduced, boardSlideX, finishPersonalBoardExit]);

  const personalBoardAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: boardSlideX.value }],
  }));

  const setPersonalBoardVisible = useCallback(
    (nextOpen: boolean) => {
      if (!p.personalBoard) return;
      if (nextOpen && !p.personalBoard.open && p.layout === 'two') {
        p.onChangeLayout('orig');
      }
      p.personalBoard.onChangeOpen(nextOpen);
    },
    [p],
  );

  useAndroidBack(36, captureActive, () => {
    setCaptureActive(false);
    return true;
  });

  useAndroidBack(35, personalBoardOpen, () => {
    setPersonalBoardVisible(false);
    return true;
  });
  const notesDrawerWidth = Math.min(400, Math.max(300, Math.round(w * (tall ? 0.58 : 0.34))));
  const notesSwipeX = useSharedValue(0);

  useEffect(() => {
    notesSwipeX.value = 0;
  }, [notesOpen, notesDrawerWidth, notesSwipeX]);

  const closeNotesDrawer = useCallback(() => {
    setNotesOpen(false);
  }, [setNotesOpen]);

  const notesSwipeClose = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(notesOpen)
      .activeOffsetX(18)
      .failOffsetY([-14, 14])
      .onUpdate(e => {
        notesSwipeX.value = Math.max(0, e.translationX);
      })
      .onEnd((e, success) => {
        if (!success) return;
        if (e.translationX > notesDrawerWidth * 0.3 || e.velocityX > 500) {
          if (reduced) {
            notesSwipeX.value = 0;
            runOnJS(closeNotesDrawer)();
          } else {
            notesSwipeX.value = withTiming(notesDrawerWidth, APP_MOTION.fadeQuick, ok => {
              if (ok) runOnJS(closeNotesDrawer)();
              else notesSwipeX.value = withSpring(0);
            });
          }
        } else {
          notesSwipeX.value = reduced ? 0 : withSpring(0);
        }
      })
      .onFinalize((_, ok) => {
        if (!ok) notesSwipeX.value = reduced ? 0 : withSpring(0);
      });
    pan.maxPointers?.(1);
    return pan;
  }, [notesOpen, notesDrawerWidth, reduced, notesSwipeX, closeNotesDrawer]);

  const notesPanelAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: reduced ? 0 : notesSwipeX.value }],
  }));

  useEffect(() => {
    if (!jumpOpen) setJumpFilter('all');
  }, [jumpOpen]);

  const computeNotesKeyboardOverlap = useCallback(
    (coords: { height: number; screenY?: number; width?: number } | null, winHeight: number): number => {
      if (!coords) return 0;
      if (Platform.OS === 'ios') {
        const screen = typeof Dimensions?.get === 'function' ? Dimensions.get('screen') : null;
        if (screen && typeof coords.screenY === 'number' && typeof coords.width === 'number') {
          const docked = Math.abs(coords.screenY + coords.height - screen.height) < 2 && coords.width >= screen.width * 0.9;
          return docked ? Math.max(0, coords.height) : 0;
        }
        return Math.max(0, coords.height);
      }
      if (typeof coords.screenY === 'number') {
        return Math.max(0, Math.min(coords.height, winHeight - coords.screenY));
      }
      return Math.max(0, coords.height);
    },
    [],
  );

  useEffect(() => {
    windowHeightRef.current = h;
    if (!notesOpen) {
      activeKeyboardCoordsRef.current = null;
      setNotesKeyboardHeight(0);
      return;
    }
    if (activeKeyboardCoordsRef.current) {
      setNotesKeyboardHeight(computeNotesKeyboardOverlap(activeKeyboardCoordsRef.current, h));
    }
  }, [notesOpen, h, computeNotesKeyboardOverlap]);

  useEffect(() => {
    if (!notesOpen || Platform.OS === 'web' || typeof Keyboard?.addListener !== 'function') {
      activeKeyboardCoordsRef.current = null;
      setNotesKeyboardHeight(0);
      return;
    }
    const handleKeyboardFrame = (e?: { endCoordinates?: { height?: number; screenY?: number; width?: number } }) => {
      const coords = e?.endCoordinates;
      if (!coords || typeof coords.height !== 'number') return;
      const normalized = { height: coords.height, screenY: coords.screenY, width: coords.width };
      activeKeyboardCoordsRef.current = normalized;
      setNotesKeyboardHeight(computeNotesKeyboardOverlap(normalized, windowHeightRef.current));
    };
    const handleKeyboardHide = () => {
      activeKeyboardCoordsRef.current = null;
      setNotesKeyboardHeight(0);
    };
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, handleKeyboardFrame);
    const hideSub = Keyboard.addListener(hideEvent, handleKeyboardHide);
    return () => {
      activeKeyboardCoordsRef.current = null;
      showSub.remove();
      hideSub.remove();
    };
  }, [notesOpen, computeNotesKeyboardOverlap]);

  const isRole = p.section === 'book';
  const hasCover = Boolean(p.pages[0]?.isCover);
  const contentPagesCount = p.displayTotalPages ?? Math.max(0, p.pages.length - (hasCover ? 1 : 0));
  const dotTotal = contentPagesCount + (hasCover ? 1 : 0);

  const isPageSealed = useCallback(
    (page: ReaderPageItem | undefined) => {
      if (!page || !isRole || page.isCover) return false;
      return page.pageNum > p.openedPages;
    },
    [isRole, p.openedPages],
  );

  const maxReachableIdx = useMemo(() => {
    if (!p.pages.length) return 0;
    if (!isRole) return p.pages.length - 1;
    return Math.min(p.pages.length - 1, p.openedPages + (hasCover ? 1 : 0));
  }, [p.pages.length, isRole, p.openedPages, hasCover]);

  const sealedFromDot = isRole ? p.openedPages + (hasCover ? 1 : 0) : p.pages.length;

  const formatLabel = useCallback(
    (item: ReaderPageItem | undefined) => {
      if (!item) return '';
      if (item.label) return item.label;
      if (item.isCover) return '封面';
      return `${item.pageNum} / ${Math.max(1, contentPagesCount)}`;
    },
    [contentPagesCount],
  );

  const flashTip = useCallback((msg: string) => {
    setInternalTip(msg);
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    tipTimerRef.current = setTimeout(() => setInternalTip(null), 2600);
  }, []);

  const handleStageUnsealPressHint = useCallback(() => {
    flashTip('长按按钮以一键拆封本阶段');
  }, [flashTip]);

  useEffect(() => {
    return () => {
      if (pillTimerRef.current) clearTimeout(pillTimerRef.current);
      if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    };
  }, []);

  // 切页瞬态页码提示（仅在实际翻页时弹出 1.1s）
  useEffect(() => {
    if (prevIdxRef.current !== null && prevIdxRef.current !== p.currentIndex) {
      setPillVisible(true);
      if (pillTimerRef.current) clearTimeout(pillTimerRef.current);
      pillTimerRef.current = setTimeout(() => setPillVisible(false), 1100);
    }
    prevIdxRef.current = p.currentIndex;
  }, [p.currentIndex]);

  const stepPage = useCallback(
    (dir: -1 | 1) => {
      if (!p.pages.length) return;
      if (zoomIndex !== null) {
        const next = Math.max(0, Math.min(maxReachableIdx, zoomIndex + dir));
        if (next === zoomIndex) return;
        setZoomIndex(next);
        if (!isPageSealed(p.pages[next])) {
          p.onChangeIndex(next);
        }
        return;
      }
      const cIdx = p.currentIndex;
      const st =
        p.layout === 'two'
          ? cIdx === 0
            ? 1
            : cIdx % 2 === 1
              ? 2
              : dir > 0
                ? 1
                : 3
          : 1;
      const next = Math.max(0, Math.min(maxReachableIdx, cIdx + dir * st));
      if (next !== cIdx) p.onChangeIndex(next);
    },
    [p, maxReachableIdx, zoomIndex, isPageSealed, setZoomIndex],
  );

  // 键盘左右翻页（Web；浮层 Esc 关闭由 WebDialogContainer 统一管理）
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (p.pdfModal?.visible || p.settingsModal?.visible || p.seatModal?.visible || p.avatarPicker?.visible) return;
      if (!jumpOpen && !notesOpen && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        stepPage(e.key === 'ArrowRight' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jumpOpen, notesOpen, stepPage, p.pdfModal?.visible, p.settingsModal?.visible, p.seatModal?.visible, p.avatarPicker?.visible]);

  useAndroidBack(40, zoomIndex !== null, () => {
    setZoomIndex(null);
    return true;
  });
  useAndroidBack(35, notesOpen, () => {
    setNotesOpen(false);
    return true;
  });
  useAndroidBack(30, jumpOpen, () => {
    setJumpOpen(false);
    return true;
  });

  // 舞台手势：单指左右滑翻页（已移除双指捏合切双页跨页手势；仅手写书写关闭时开放滑动）
  const stageGesture = useMemo(() => {
    const captureTouchForInk = p.fingerWriting || (Platform.OS === 'web' && p.penBarOpen);
    const pan = Gesture.Pan()
      .enabled(p.pages.length > 0 && !captureTouchForInk)
      .activeOffsetX([-24, 24])
      .failOffsetY([-20, 20])
      .onEnd(e => {
        if (Math.abs(e.translationX) > 46 && Math.abs(e.translationX) > Math.abs(e.translationY) * 1.3) {
          runOnJS(stepPage)(e.translationX < 0 ? 1 : -1);
        }
      });
    return pan;
  }, [p.pages.length, p.fingerWriting, p.penBarOpen, stepPage]);

  const pageKeyFor = useCallback(
    (item: ReaderPageItem) =>
      `${isRole ? 'role' : p.manualTab === 'truth' ? 'truth' : 'manual'}-${item.pageNum}`,
    [isRole, p.manualTab],
  );

  const [measuredManualAspects, setMeasuredManualAspects] = useState<Record<string, number>>({});
  const recordManualAspect = useCallback((pageKey: string, imgW: number, imgH: number) => {
    if (!(imgW > 0 && imgH > 0)) return;
    const ratio = imgW / imgH;
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    setMeasuredManualAspects((prev) => {
      const existing = prev[pageKey];
      if (existing !== undefined && Math.abs(existing - ratio) < 0.002) return prev;
      return { ...prev, [pageKey]: ratio };
    });
  }, []);

  const resolveManualItemAspect = useCallback(
    (item: ReaderPageItem | undefined): number | null => {
      if (isRole || !item) return null;
      if (typeof item.aspectRatio === 'number' && Number.isFinite(item.aspectRatio) && item.aspectRatio > 0) {
        return item.aspectRatio;
      }
      const key = pageKeyFor(item);
      if (measuredManualAspects[key] !== undefined) return measuredManualAspects[key]!;
      if (
        item.source &&
        typeof item.source === 'object' &&
        typeof item.source.width === 'number' &&
        typeof item.source.height === 'number' &&
        item.source.width > 0 &&
        item.source.height > 0
      ) {
        return item.source.width / item.source.height;
      }
      return null;
    },
    [isRole, measuredManualAspects, pageKeyFor],
  );

  const [zoomedIn, setZoomedIn] = useState(false);
  const [measuredZoomScrollH, setMeasuredZoomScrollH] = useState<number | null>(null);
  const zoomScale = useSharedValue(1);
  const savedZoomScale = useSharedValue(1);
  const zoomTx = useSharedValue(0);
  const zoomTy = useSharedValue(0);
  const savedZoomTx = useSharedValue(0);
  const savedZoomTy = useSharedValue(0);
  const zoomPinching = useSharedValue(false);
  const zoomPanStartX = useSharedValue(0);
  const zoomPanStartY = useSharedValue(0);
  const zoomPanTracking = useSharedValue(false);
  const zoomPanActivated = useSharedValue(false);

  const zoomScrollH = measuredZoomScrollH ?? Math.max(120, h - dt - 56);
  const zoomViewportHeightSV = useSharedValue(zoomScrollH);

  useEffect(() => {
    zoomViewportHeightSV.value = zoomScrollH;
  }, [zoomScrollH, zoomViewportHeightSV]);

  useEffect(() => {
    setZoomedIn(false);
    if (zoomIndex === null) setMeasuredZoomScrollH(null);
    zoomScale.value = 1;
    savedZoomScale.value = 1;
    zoomTx.value = 0;
    zoomTy.value = 0;
    savedZoomTx.value = 0;
    savedZoomTy.value = 0;
    zoomPinching.value = false;
    zoomPanTracking.value = false;
    zoomPanActivated.value = false;
  }, [
    zoomIndex,
    zoomScale,
    savedZoomScale,
    zoomTx,
    zoomTy,
    savedZoomTx,
    savedZoomTy,
    zoomPinching,
    zoomPanTracking,
    zoomPanActivated,
  ]);

  const zoomItem = zoomIndex !== null ? p.pages[zoomIndex] : undefined;
  const zoomSealed = Boolean(zoomItem && isPageSealed(zoomItem));
  const zoomHostW = splitLandscape ? readerPaneWidth : w;
  const zoomViewportW = splitLandscape
    ? Math.max(220, readerPaneWidth - 32 - dl)
    : tall
      ? Math.min(960, Math.max(240, w - 48 - dl - dr))
      : Math.min(980, Math.max(320, w - 80 - dl - dr));
  const zoomViewportAspect = (zoomItem && !isRole ? resolveManualItemAspect(zoomItem) : null) ?? 0.7071;
  const zoomViewportH = Math.max(120, Math.round(zoomViewportW / zoomViewportAspect));

  const zoomGesture = useMemo(() => {
    const stylusType = PointerType?.STYLUS ?? 1;
    const captureTouchForInk = !zoomSealed && (p.fingerWriting || (Platform.OS === 'web' && p.penBarOpen));
    let pinch = Gesture.Pinch().enabled(zoomIndex !== null && !zoomSealed);
    if (typeof (pinch as { onTouchesDown?: unknown }).onTouchesDown === 'function') {
      pinch = pinch.onTouchesDown((e, stateManager) => {
        'worklet';
        const first = e.allTouches?.[0] as { pointerType?: number } | undefined;
        const type = e.pointerType ?? first?.pointerType;
        if (type === stylusType) {
          stateManager.fail();
        }
      });
    }
    pinch = pinch
      .onUpdate(e => {
        'worklet';
        if (e.pointerType === stylusType) return;
        if (!zoomPinching.value && Math.abs(e.scale - 1) < 0.035) return;
        zoomPinching.value = true;
        const nextScale = Math.min(4, Math.max(1, savedZoomScale.value * e.scale));
        zoomScale.value = nextScale;
        const bounds = readerDrag(
          zoomTx.value,
          zoomTy.value,
          0,
          0,
          nextScale,
          zoomViewportW,
          zoomViewportH,
          w,
          zoomViewportHeightSV.value,
        );
        zoomTx.value = bounds.tx;
        zoomTy.value = bounds.ty;
      })
      .onEnd((e, ok) => {
        'worklet';
        zoomPinching.value = false;
        if (ok === false) {
          zoomScale.value = savedZoomScale.value;
          zoomTx.value = savedZoomTx.value;
          zoomTy.value = savedZoomTy.value;
          runOnJS(setZoomedIn)(savedZoomScale.value > 1.05);
          return;
        }
        if (e.pointerType === stylusType) return;
        if (personalBoardOpen && savedZoomScale.value <= 1.05 && e.scale < 0.85) {
          runOnJS(setZoomIndex)(null);
          return;
        }
        if (zoomScale.value <= 1.05) {
          zoomScale.value = withSpring(1);
          savedZoomScale.value = 1;
          zoomTx.value = withSpring(0);
          zoomTy.value = withSpring(0);
          savedZoomTx.value = 0;
          savedZoomTy.value = 0;
          runOnJS(setZoomedIn)(false);
        } else {
          savedZoomScale.value = zoomScale.value;
          savedZoomTx.value = zoomTx.value;
          savedZoomTy.value = zoomTy.value;
          runOnJS(setZoomedIn)(true);
        }
      });

    let pan = Gesture.Pan().enabled(zoomIndex !== null && !captureTouchForInk);
    if (typeof (pan as { manualActivation?: unknown }).manualActivation === 'function') {
      pan = pan.manualActivation(true);
    }
    if (typeof (pan as { onTouchesDown?: unknown }).onTouchesDown === 'function') {
      pan = pan.onTouchesDown((e, stateManager) => {
        'worklet';
        const first = e.allTouches?.[0] as
          | { pointerType?: number; x?: number; y?: number; absoluteX?: number; absoluteY?: number }
          | undefined;
        const type = e.pointerType ?? first?.pointerType;
        const touchCount = e.numberOfTouches ?? e.allTouches?.length ?? 1;
        if (type === stylusType || touchCount > 1 || zoomPinching.value) {
          zoomPanTracking.value = false;
          zoomPanActivated.value = false;
          stateManager.fail();
          return;
        }
        zoomPanStartX.value = first?.absoluteX ?? first?.x ?? 0;
        zoomPanStartY.value = first?.absoluteY ?? first?.y ?? 0;
        zoomPanTracking.value = true;
        zoomPanActivated.value = false;
      });
    }
    if (typeof (pan as { onTouchesMove?: unknown }).onTouchesMove === 'function') {
      pan = pan.onTouchesMove((e, stateManager) => {
        'worklet';
        const first = e.allTouches?.[0] as
          | { pointerType?: number; x?: number; y?: number; absoluteX?: number; absoluteY?: number }
          | undefined;
        const type = e.pointerType ?? first?.pointerType;
        const touchCount = e.numberOfTouches ?? e.allTouches?.length ?? 1;
        if (type === stylusType || touchCount > 1 || zoomPinching.value) {
          zoomPanTracking.value = false;
          zoomPanActivated.value = false;
          stateManager.fail();
          return;
        }
        if (!zoomPanTracking.value || zoomPanActivated.value) return;
        const curX = first?.absoluteX ?? first?.x ?? zoomPanStartX.value;
        const curY = first?.absoluteY ?? first?.y ?? zoomPanStartY.value;
        const dx = curX - zoomPanStartX.value;
        const dy = curY - zoomPanStartY.value;
        if (zoomScale.value > 1.05) {
          if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
            zoomPanActivated.value = true;
            stateManager.activate();
          }
          return;
        }
        if (Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx)) {
          zoomPanTracking.value = false;
          stateManager.fail();
          return;
        }
        if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy)) {
          zoomPanActivated.value = true;
          stateManager.activate();
        }
      });
    }
    if (typeof (pan as { onTouchesUp?: unknown }).onTouchesUp === 'function') {
      pan = pan.onTouchesUp((_e, stateManager) => {
        'worklet';
        if (!zoomPanActivated.value) {
          zoomPanTracking.value = false;
          stateManager.fail();
        }
      });
    }
    pan = pan
      .onUpdate(e => {
        'worklet';
        if (zoomPinching.value || e.pointerType === stylusType) return;
        if (zoomScale.value > 1.05) {
          const bounded = readerDrag(
            savedZoomTx.value,
            savedZoomTy.value,
            e.translationX,
            e.translationY,
            zoomScale.value,
            zoomViewportW,
            zoomViewportH,
            w,
            zoomViewportHeightSV.value,
          );
          zoomTx.value = bounded.tx;
          zoomTy.value = bounded.ty;
        }
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          zoomTx.value = savedZoomTx.value;
          zoomTy.value = savedZoomTy.value;
          return;
        }
        if (zoomPinching.value || e.pointerType === stylusType) return;
        if (zoomScale.value > 1.05) {
          const bounded = readerDrag(
            savedZoomTx.value,
            savedZoomTy.value,
            e.translationX,
            e.translationY,
            zoomScale.value,
            zoomViewportW,
            zoomViewportH,
            w,
            zoomViewportHeightSV.value,
          );
          savedZoomTx.value = zoomTx.value = bounded.tx;
          savedZoomTy.value = zoomTy.value = bounded.ty;
          if (bounded.direction === 1 || bounded.direction === -1) {
            runOnJS(stepPage)(bounded.direction);
          }
          return;
        }
        if (Math.abs(e.translationX) > 48 && Math.abs(e.translationX) > Math.abs(e.translationY) * 1.3) {
          runOnJS(stepPage)(e.translationX < 0 ? 1 : -1);
        }
      })
      .onFinalize(() => {
        'worklet';
        zoomPanTracking.value = false;
        zoomPanActivated.value = false;
      });

    let doubleTap = Gesture.Tap().enabled(zoomIndex !== null && !zoomSealed && !captureTouchForInk);
    if (typeof (doubleTap as { numberOfTaps?: unknown }).numberOfTaps === 'function') {
      doubleTap = doubleTap.numberOfTaps(2);
    }
    if (typeof (doubleTap as { onTouchesDown?: unknown }).onTouchesDown === 'function') {
      doubleTap = doubleTap.onTouchesDown((e, stateManager) => {
        'worklet';
        const first = e.allTouches?.[0] as { pointerType?: number } | undefined;
        const type = e.pointerType ?? first?.pointerType;
        if (type === stylusType) {
          stateManager.fail();
        }
      });
    }
    doubleTap = doubleTap.onEnd((e, ok) => {
      'worklet';
      if (ok === false || e.pointerType === stylusType) return;
      if (zoomScale.value > 1.05) {
        zoomScale.value = withSpring(1);
        savedZoomScale.value = 1;
        zoomTx.value = withSpring(0);
        zoomTy.value = withSpring(0);
        savedZoomTx.value = 0;
        savedZoomTy.value = 0;
        runOnJS(setZoomedIn)(false);
      } else {
        zoomScale.value = withSpring(2.5);
        savedZoomScale.value = 2.5;
        runOnJS(setZoomedIn)(true);
      }
    });

    return Gesture.Simultaneous(pinch, pan, doubleTap);
  }, [
    zoomIndex,
    zoomSealed,
    p.fingerWriting,
    p.penBarOpen,
    stepPage,
    zoomScale,
    savedZoomScale,
    zoomTx,
    zoomTy,
    savedZoomTx,
    savedZoomTy,
    zoomPinching,
    zoomPanStartX,
    zoomPanStartY,
    zoomPanTracking,
    zoomPanActivated,
    zoomViewportW,
    zoomViewportH,
    zoomViewportHeightSV,
    w,
    personalBoardOpen,
    setZoomIndex,
  ]);

  const zoomPageAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: zoomTx.value },
      { translateY: zoomTy.value },
      { scale: zoomScale.value },
    ],
  }));

  const hideChrome = Boolean(p.hideChrome);
  const penActive = p.penActive ?? p.penBarOpen;
  const penToolbarVisible =
    !hideChrome &&
    p.penBarOpen &&
    !jumpOpen &&
    !notesOpen &&
    !p.settingsModal?.visible &&
    !p.pdfModal?.visible &&
    !p.seatModal?.visible &&
    !p.avatarPicker?.visible;

  const activeItem = p.pages[p.currentIndex];
  const activeManualAspect = resolveManualItemAspect(activeItem);

  const stageUnsealCompleted = Boolean(p.stageUnseal?.completed);
  const stageUnsealEndPage = p.stageUnseal?.displayEndPage ?? null;
  const hasStageUnsealObj = Boolean(p.stageUnseal);
  const [completedBannerVisible, setCompletedBannerVisible] = useState(false);
  const completedOpacity = useSharedValue(1);
  const completedHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (completedHideTimerRef.current !== null) {
      clearTimeout(completedHideTimerRef.current);
      completedHideTimerRef.current = null;
    }
    if (completedFadeTimerRef.current !== null) {
      clearTimeout(completedFadeTimerRef.current);
      completedFadeTimerRef.current = null;
    }
    if (!hasStageUnsealObj) {
      setCompletedBannerVisible(false);
      completedOpacity.value = 0;
      return;
    }
    if (!stageUnsealCompleted) {
      setCompletedBannerVisible(false);
      completedOpacity.value = 1;
      return;
    }
    setCompletedBannerVisible(true);
    completedOpacity.value = 1;
    completedHideTimerRef.current = setTimeout(() => {
      completedHideTimerRef.current = null;
      if (reduced) {
        completedOpacity.value = 0;
        setCompletedBannerVisible(false);
        return;
      }
      completedOpacity.value = withTiming(0, { duration: 300 }, (finished) => {
        if (finished) runOnJS(setCompletedBannerVisible)(false);
      });
      completedFadeTimerRef.current = setTimeout(() => {
        completedFadeTimerRef.current = null;
        setCompletedBannerVisible(false);
      }, 320);
    }, 2000);
    return () => {
      if (completedHideTimerRef.current !== null) {
        clearTimeout(completedHideTimerRef.current);
        completedHideTimerRef.current = null;
      }
      if (completedFadeTimerRef.current !== null) {
        clearTimeout(completedFadeTimerRef.current);
        completedFadeTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasStageUnsealObj, stageUnsealCompleted, stageUnsealEndPage, reduced]);

  const completedBannerStyle = useAnimatedStyle(() => ({
    opacity: completedOpacity.value,
  }));

  const hasStageUnsealBar =
    !hideChrome &&
    isRole &&
    Boolean(p.stageUnseal && (!p.stageUnseal.completed || completedBannerVisible));
  const stageUnsealVisible = hasStageUnsealBar && !jumpOpen && !notesOpen;

  const stageLayout = computeReaderStageLayout({
    width: readerPaneWidth,
    height: h,
    dt,
    db,
    dl,
    dr: splitLandscape ? 12 : dr,
    layout: p.layout,
    penBarOpen: penToolbarVisible,
    hasTopStatusPill: Boolean(p.downloadBanner || p.hostStatus),
    hasStageUnsealBar,
    scale: s,
    pageAspectRatio: activeManualAspect,
  });
  const pw = stageLayout.pageWidth;
  const ph = stageLayout.pageHeight;

  const activeKey = activeItem ? pageKeyFor(activeItem) : '';
  const canMarkActivePage = Boolean(activeItem && !activeItem.isCover && !isPageSealed(activeItem));

  const handleOpenPageZoom = (item: ReaderPageItem) => {
    if (isPageSealed(item)) {
      flashTip(item.pageNum === p.openedPages + 1 ? `长按拆开第 ${item.pageNum} 页` : `先拆第 ${p.openedPages + 1} 页`);
      return;
    }
    if (item.offlineMissing) {
      flashTip('离线未下载这一页');
      return;
    }
    setZoomIndex(item.index);
  };

  const renderSinglePageContent = (item: ReaderPageItem, slotActive: boolean) => {
    const sealed = isPageSealed(item);
    const pageKey = pageKeyFor(item);
    const strokes = p.strokesByKey[pageKey] ?? [];
    const inkEnabled = slotActive && !item.isCover && !sealed && !item.offlineMissing;

    return (
      <View style={styles.inBox}>
        {item.offlineMissing ? (
          <View style={[styles.offlineMissingBox, { borderColor: c.ink3, backgroundColor: mix(c.pop, 0.45) }]}>
            <Text style={{ fontFamily: SONG, fontSize: 38, fontWeight: '500', color: c.ink3 }}>{item.pageNum}</Text>
            <Text style={{ fontFamily: SONG, fontSize: 16, color: c.ink3 }}>离线未下载</Text>
          </View>
        ) : (
          <PagePaperImage
            source={item.source}
            isCover={Boolean(item.isCover)}
            isManual={!isRole}
            paperTone={p.paperTone}
            dark={dark}
            fallbackNum={item.pageNum}
            priority={slotActive ? 'high' : 'low'}
            onImageSize={!isRole ? (imgW, imgH) => recordManualAspect(pageKey, imgW, imgH) : undefined}
          />
        )}

        {!item.isCover && !sealed && !item.offlineMissing && (slotActive || strokes.length > 0) && (
          <InkCanvasOverlay
            strokes={strokes}
            tool={p.penTool}
            color={p.penColor}
            penWidthRatio={p.penWidthRatio}
            penBarOpen={p.penBarOpen}
            fingerWriting={p.fingerWriting}
            enabled={inkEnabled}
            darkPaper={p.paperTone === 'nr'}
            onCommitStroke={st => p.onCommitStroke(pageKey, st)}
            onEraseAt={pt => p.onEraseAt(pageKey, pt)}
            onStylusActivate={p.onStylusActivate}
            onUndo={() => {
              if (p.canUndo) p.onUndo(pageKey);
            }}
            onRedo={() => {
              if (p.canRedo) p.onRedo(pageKey);
            }}
          />
        )}

        {sealed && (
          <SealedFace
            pageNum={item.pageNum}
            pw={pw}
            active={slotActive}
            canUnseal={
              item.pageNum === p.openedPages + 1 &&
              (!p.stageUnseal || item.pageNum <= p.stageUnseal.displayEndPage)
            }
            paperTone={p.paperTone}
            holdMs={p.unsealHoldMs ?? APP_MOTION.afterRevealFade.duration}
            onUnseal={() => p.onUnsealPage?.(item.pageNum)}
            onShortTap={() =>
              flashTip(
                p.stageUnseal && item.pageNum > p.stageUnseal.displayEndPage
                  ? '已到达本阶段停读点，请等待主持人放行下一阶段'
                  : item.pageNum === p.openedPages + 1
                    ? `长按拆开第 ${item.pageNum} 页`
                    : `先拆第 ${p.openedPages + 1} 页`,
              )
            }
          />
        )}
      </View>
    );
  };

  const renderStage = () => {
    if (!p.pages.length) {
      return (
        <View style={styles.emptyWrap}>
          <Text style={{ fontFamily: SONG, fontSize: 22, color: c.ink2 }}>还没有页面</Text>
        </View>
      );
    }

    if (p.layout === 'fit') {
      const active = p.pages[p.currentIndex] ?? p.pages[0]!;
      const activeSealed = isPageSealed(active);
      const fitW = stageLayout.fitWidth;
      const fitH = stageLayout.fitHeight;
      const viewH = stageLayout.fitViewHeight;
      return (
        <View testID="reader-fit-outer" style={[styles.fitOuter, { top: stageLayout.stageTop, height: viewH }]}>
          <ScrollView
            testID="reader-fit-scroll"
            showsVerticalScrollIndicator={false}
            style={{ width: fitW, height: viewH, borderRadius: 5 }}
            contentContainerStyle={{ width: fitW, height: fitH }}
          >
            {activeSealed ? (
              <View style={{ width: fitW, height: fitH }}>{renderSinglePageContent(active, true)}</View>
            ) : (
              <V2Pressable
                accessibilityRole="button"
                accessibilityLabel="放大阅读当前页"
                onPress={() => handleOpenPageZoom(active)}
                style={{ width: fitW, height: fitH }}
              >
                {renderSinglePageContent(active, true)}
              </V2Pressable>
            )}
          </ScrollView>
        </View>
      );
    }

    const cp = Math.ceil(p.currentIndex / 2);
    const sc = stageLayout.spreadScale;

    return (
      <GestureDetector gesture={stageGesture}>
        <View style={[styles.rdStage, Platform.OS === 'web' ? WEB_PERSPECTIVE : null]}>
          {p.pages.map((item, k) => {
            if (p.layout === 'two') {
              const q = Math.ceil(k / 2);
              const on = q === cp;
              if (Math.abs(q - cp) > 1) return null;
              const itemAspect = resolveManualItemAspect(item);
              const leafDims =
                !isRole && itemAspect !== null
                  ? computeFittedPageDimensions(stageLayout.availableWidth / 2, stageLayout.availableHeight, itemAspect)
                  : { width: pw, height: ph };
              const leafW = leafDims.width;
              const leafH = leafDims.height;
              const leafTop = stageLayout.stageTop + Math.max(0, Math.floor((stageLayout.availableHeight - leafH) / 2));
              const solo = k === 0 || (k === p.pages.length - 1 && k % 2 === 1);
              const tx = (q - cp) * 1300 + (solo ? 0 : (k % 2 === 1 ? -0.5 : 0.5) * leafW * sc);
              const sealed = isPageSealed(item);
              return (
                <DeckLeafSlot
                  key={`${pageKeyFor(item)}-${k}`}
                  testID={on ? `reader-stage-leaf-${k}` : undefined}
                  w={readerPaneWidth}
                  pw={leafW}
                  ph={leafH}
                  pageTop={leafTop}
                  tx={tx}
                  scale={sc}
                  rotateDeg={0}
                  opacity={on ? 1 : 0}
                  zIndex={on ? 5 : 1}
                  originStr="50% 46%"
                  dimmed={false}
                  isManual={!isRole}
                  isActive={on}
                  onPress={on && !sealed ? () => handleOpenPageZoom(item) : undefined}
                >
                  {renderSinglePageContent(item, on)}
                </DeckLeafSlot>
              );
            }

            const q = k - p.currentIndex;
            const dist = Math.abs(q);
            if (dist > 1) return null;
            const on = dist === 0;
            const sealed = isPageSealed(item);
            const itemAspect = resolveManualItemAspect(item);
            const leafDims =
              !isRole && itemAspect !== null
                ? computeFittedPageDimensions(stageLayout.availableWidth, stageLayout.availableHeight, itemAspect)
                : { width: pw, height: ph };
            const leafW = leafDims.width;
            const leafH = leafDims.height;
            const leafTop = stageLayout.stageTop + Math.max(0, Math.floor((stageLayout.availableHeight - leafH) / 2));
            const carouselMetrics = computeCarouselMetrics({
              centerW: pw,
              sideScale: 0.78,
              minGap: Math.max(20, Math.round(pw * 0.06)),
              maxVisibleSide: 1,
              dark,
            });
            const tx = carouselOffsetX(q, carouselMetrics);
            const scale = carouselScaleAt(q, carouselMetrics);
            const rot = dist ? -Math.sign(q) * 14 : 0;
            const opacity = splitLandscape ? (on ? 1 : 0) : carouselOpacityAt(q, carouselMetrics);

            return (
              <DeckLeafSlot
                key={`${pageKeyFor(item)}-${k}`}
                testID={on ? 'reader-active-leaf' : `reader-side-leaf-${k}`}
                w={readerPaneWidth}
                pw={leafW}
                ph={leafH}
                pageTop={leafTop}
                tx={tx}
                scale={scale}
                rotateDeg={rot}
                opacity={opacity}
                zIndex={on ? 5 : 1}
                originStr="50% 50%"
                dimmed={!on}
                isManual={!isRole}
                isActive={on}
                onPress={
                  dist <= 1 && !(on && sealed)
                    ? e => {
                        if (!on) {
                          if (k <= maxReachableIdx) {
                            p.onChangeIndex(k);
                          } else {
                            flashTip(`先拆第 ${p.openedPages + 1} 页`);
                          }
                          return;
                        }
                        if (p.flipMode === 'tap') {
                          const ne = e?.nativeEvent as { pageX?: number; clientX?: number; locationX?: number } | undefined;
                          const xRatio =
                            typeof ne?.pageX === 'number'
                              ? ne.pageX / Math.max(1, w)
                              : typeof ne?.clientX === 'number'
                                ? ne.clientX / Math.max(1, w)
                                : typeof ne?.locationX === 'number'
                                  ? ne.locationX / Math.max(1, pw)
                                  : 0.5;
                          if (xRatio < 0.28) {
                            stepPage(-1);
                            return;
                          }
                          if (xRatio > 0.72) {
                            stepPage(1);
                            return;
                          }
                        }
                        handleOpenPageZoom(item);
                      }
                    : undefined
                }
              >
                {renderSinglePageContent(item, on)}
              </DeckLeafSlot>
            );
          })}
        </View>
      </GestureDetector>
    );
  };

  // 全屏放大浮层（.zm / .zp / .zb）
  const renderZoomOverlay = () => {
    if (zoomIndex === null) return null;
    const item = p.pages[zoomIndex];
    if (!item) return null;
    const sealed = isPageSealed(item);
    const pageKey = pageKeyFor(item);
    const strokes = p.strokesByKey[pageKey] ?? [];
    const zoomW = zoomViewportW;
    const zoomH = zoomViewportH;

    const zoomOverlayContent = (
      <>
        <BackdropBlur opacity={0.94} blurPx={22} />
        <View style={styles.overlayColumn}>
          <View
            testID="reader-zoom-header"
            pointerEvents="box-none"
            style={[
              styles.zoomTopBar,
              {
                paddingTop: dt,
                paddingLeft: (splitLandscape ? 18 : 30) + dl,
                paddingRight: (splitLandscape ? 16 : 30) + (splitLandscape ? 0 : dr),
                gap: tall || splitLandscape ? 10 : 24,
              },
            ]}
          >
            <ScreenHeading level={2} testID="reader-zoom-heading" style={{ fontFamily: SONG, fontWeight: '600', fontSize: 20, color: c.ink }}>
              {formatLabel(item)}
            </ScreenHeading>
            <View style={{ flex: 1 }} />
            <Capsule>
              {!sealed && isRole && p.readerCapture && (
                <ExtraIconButton
                  testID="zoom-capture-btn"
                  icon="crop"
                  label="截取"
                  on={captureActive}
                  onPress={() => setCaptureActive(prev => !prev)}
                />
              )}
              {!sealed && isRole && p.onToggleFingerWriting && <ExtraIconButton
                testID="zoom-finger-btn"
                icon="hand"
                label="手指书写"
                on={p.fingerWriting}
                onPress={p.onToggleFingerWriting}
              />}
              {!sealed && (
                <>
                  <ExtraIconButton
                    testID="zoom-pen-btn"
                    icon="pen"
                    label="笔"
                    on={penActive}
                    onPress={p.onTogglePenBar}
                  />
                  <ExtraIconButton
                    testID="zoom-undo-btn"
                    icon="undo"
                    label="撤销"
                    disabled={!p.canUndo}
                    accessibilityState={{ disabled: !p.canUndo }}
                    onPress={() => {
                      if (p.canUndo) p.onUndo(pageKey);
                    }}
                  />
                  <ExtraIconButton
                    testID="zoom-redo-btn"
                    icon="redo"
                    label="重做"
                    disabled={!p.canRedo}
                    accessibilityState={{ disabled: !p.canRedo }}
                    onPress={() => {
                      if (p.canRedo) p.onRedo(pageKey);
                    }}
                  />
                  <HoldIconButton
                    testID="zoom-clear-hold-btn"
                    holdMs={1100}
                    icon="trash"
                    label="清空本页"
                    onDone={() => p.onClearPage(pageKey)}
                  />
                </>
              )}
              <IconButton
                testID={personalBoardOpen ? 'zoom-divider-close-btn' : 'zoom-close-btn'}
                icon="x"
                label="关闭"
                onPress={() => setZoomIndex(null)}
              />
            </Capsule>
          </View>
          <GestureDetector gesture={zoomGesture}>
            <ScrollView
              testID="reader-zoom-scroll"
              scrollEnabled={!zoomedIn && !captureActive}
              onLayout={e => {
                const lh = e?.nativeEvent?.layout?.height;
                if (typeof lh === 'number' && lh > 0) {
                  zoomViewportHeightSV.value = lh;
                  setMeasuredZoomScrollH(prev => (prev !== null && Math.abs(prev - lh) < 1 ? prev : lh));
                }
              }}
              style={styles.overlayScroll}
              contentContainerStyle={[
                styles.zoomScroll,
                {
                  paddingTop: 12,
                  paddingBottom: 40 + db,
                  paddingLeft: dl,
                  paddingRight: splitLandscape ? 12 : dr,
                  flexGrow: 1,
                },
              ]}
              showsVerticalScrollIndicator={false}
            >
              {!personalBoardOpen && (
                <Pressable
                  testID="zoom-backdrop-close"
                  accessibilityRole="button"
                  accessibilityLabel="关闭放大阅读"
                  onPress={() => setZoomIndex(null)}
                  style={StyleSheet.absoluteFill}
                  {...WEB_NON_FOCUSABLE_PROPS}
                />
              )}
              <Animated.View testID="reader-zoom-page" style={[styles.zoomCard, { width: zoomW, height: zoomH }, zoomPageAnimStyle]}>
                {sealed ? (
                  <View testID="zoom-sealed-page" style={StyleSheet.absoluteFill}>
                    <SealedFace
                      pageNum={item.pageNum}
                      pw={zoomW}
                      active
                      canUnseal={
                        item.pageNum === p.openedPages + 1 &&
                        (!p.stageUnseal || item.pageNum <= p.stageUnseal.displayEndPage)
                      }
                      paperTone={p.paperTone}
                      holdMs={p.unsealHoldMs ?? APP_MOTION.afterRevealFade.duration}
                      onUnseal={() => {
                        p.onUnsealPage?.(item.pageNum);
                        p.onChangeIndex(item.index);
                      }}
                      onShortTap={() =>
                        flashTip(
                          p.stageUnseal && item.pageNum > p.stageUnseal.displayEndPage
                            ? '已到达本阶段停读点，请等待主持人放行下一阶段'
                            : item.pageNum === p.openedPages + 1
                              ? `长按拆开第 ${item.pageNum} 页`
                              : `先拆第 ${p.openedPages + 1} 页`,
                        )
                      }
                    />
                  </View>
                ) : (
                  <>
                    <PagePaperImage
                      source={item.source}
                      isCover={Boolean(item.isCover)}
                      isManual={!isRole}
                      paperTone={p.paperTone}
                      dark={dark}
                      fallbackNum={item.pageNum}
                      onImageSize={!isRole ? (imgW, imgH) => recordManualAspect(pageKey, imgW, imgH) : undefined}
                    />
                    {!item.isCover && (
                      <InkCanvasOverlay
                        strokes={strokes}
                        tool={p.penTool}
                        color={p.penColor}
                        penWidthRatio={p.penWidthRatio}
                        penBarOpen={p.penBarOpen}
                        fingerWriting={p.fingerWriting}
                        enabled={!captureActive}
                        darkPaper={p.paperTone === 'nr'}
                        onCommitStroke={st => p.onCommitStroke(pageKey, st)}
                        onEraseAt={pt => p.onEraseAt(pageKey, pt)}
                        onStylusActivate={p.onStylusActivate}
                        onUndo={() => {
                          if (p.canUndo) p.onUndo(pageKey);
                        }}
                        onRedo={() => {
                          if (p.canRedo) p.onRedo(pageKey);
                        }}
                      />
                    )}
                    {isRole && captureActive && p.readerCapture && (
                      <ReaderCaptureOverlay
                        visible
                        pageNum={item.pageNum}
                        busy={p.readerCapture.busy}
                        onCancel={() => setCaptureActive(false)}
                        onAction={(action, cropRect) => {
                          setCaptureActive(false);
                          void p.readerCapture?.onAction(action, cropRect, item.pageNum);
                        }}
                      />
                    )}
                  </>
                )}
              </Animated.View>
            </ScrollView>
          </GestureDetector>
        </View>
      </>
    );

    if (personalBoardOpen) {
      return (
        <View
          testID="reader-zoom-overlay"
          style={[
            StyleSheet.absoluteFill,
            {
              left: 0,
              right: undefined,
              width: zoomHostW,
              zIndex: 24,
            },
          ]}
        >
          {zoomOverlayContent}
        </View>
      );
    }

    return (
      <WebDialogContainer
        visible
        accessibilityLabel="放大阅读"
        onClose={() => setZoomIndex(null)}
        testID="reader-zoom-overlay"
        accessibilityViewIsModal
        style={[StyleSheet.absoluteFill, { zIndex: 40 }]}
      >
        {zoomOverlayContent}
      </WebDialogContainer>
    );
  };

  // 跳页网格浮层（.ov）
  const renderJumpGrid = () => {
    if (!jumpOpen) return null;
    const cols = tall ? 4 : 6;
    const gapCol = 22;
    const padX = 46;
    const padLeft = padX + dl;
    const padRight = padX + dr;
    const cellW = Math.max(64, Math.floor((w - padLeft - padRight - gapCol * (cols - 1)) / cols));
    const cellH = Math.round(cellW / 0.7071);

    const query = jumpSearch.trim().toLowerCase();
    const chaptersList = p.chapters ?? [];
    const filteredChapters = chaptersList.filter((ch) => {
      if (!query) return true;
      return (
        ch.title.toLowerCase().includes(query) ||
        (ch.snippet?.toLowerCase().includes(query) ?? false) ||
        String(ch.startPage).includes(query) ||
        (ch.endPage !== undefined && String(ch.endPage).includes(query))
      );
    });
    const matchedChapterPages = new Set<number>();
    if (query) {
      for (const ch of filteredChapters) {
        const end = ch.endPage ?? ch.startPage;
        for (let pg = ch.startPage; pg <= end; pg++) matchedChapterPages.add(pg);
      }
    }

    const filteredPages = p.pages.filter(item => {
      if (jumpFilter === 'bookmarked' || jumpFilter === 'annotated') {
        if (item.isCover || isPageSealed(item)) return false;
        const ok = jumpFilter === 'bookmarked' ? Boolean(item.bookmarked) : Boolean(item.annotated);
        if (!ok) return false;
      }
      if (!query) return true;
      if (item.isCover) return '封面'.includes(query);
      if (String(item.pageNum).includes(query)) return true;
      if (item.label?.toLowerCase().includes(query)) return true;
      return matchedChapterPages.has(item.pageNum);
    });

    const rows: ReaderPageItem[][] = [];
    for (let i = 0; i < filteredPages.length; i += cols) {
      rows.push(filteredPages.slice(i, i + cols));
    }

    const filterTabs: readonly (readonly ['all' | 'chapters' | 'bookmarked' | 'annotated', string])[] = [
      ['all', '全部'],
      ...(chaptersList.length > 0 ? ([['chapters', '目录']] as const) : []),
      ['bookmarked', '书签'],
      ['annotated', '有批注'],
    ];

    return (
      <WebDialogContainer
        visible
        accessibilityLabel="跳页"
        onClose={() => setJumpOpen(false)}
        testID="reader-jump-overlay"
        accessibilityViewIsModal
        style={[StyleSheet.absoluteFill, { zIndex: 30 }]}
      >
        <BackdropBlur opacity={0.95} blurPx={24} />
        <View testID="reader-jump-layout" style={styles.overlayColumn}>
          <View
            testID="reader-jump-header"
            style={[
              styles.jumpHeader,
              {
                paddingTop: 14 + dt,
                paddingBottom: 16,
                paddingLeft: padLeft,
                paddingRight: padRight,
              },
            ]}
          >
            <View testID="reader-jump-title-row" style={styles.jumpHeaderTitleRow}>
              <ScreenHeading level={2} testID="reader-jump-heading" style={{ fontFamily: SONG, fontWeight: '600', fontSize: 26, color: c.ink }}>跳页</ScreenHeading>
              <Text style={{ fontFamily: SONG, fontSize: 17, color: c.ink2 }}>
                {isRole ? `已拆封 ${p.openedPages} / ${contentPagesCount}` : `共 ${contentPagesCount} 页`}
              </Text>
              {isRole && p.stageUnseal && !p.stageUnseal.completed && (
                <V2Pressable
                  testID="jump-stage-unseal-btn"
                  accessibilityRole="button"
                  accessibilityLabel={`长按一键拆封本阶段（至第 ${p.stageUnseal.displayEndPage} 页）`}
                  accessibilityState={{ disabled: Boolean(p.stageUnseal.busy), busy: Boolean(p.stageUnseal.busy) }}
                  disabled={Boolean(p.stageUnseal.busy)}
                  delayLongPress={500}
                  onLongPress={p.stageUnseal.onUnsealStage}
                  onPress={handleStageUnsealPressHint}
                  style={[
                    styles.stageUnsealBtn,
                    { backgroundColor: c.acc, opacity: p.stageUnseal.busy ? 0.6 : 1 },
                  ]}
                >
                  <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 15, color: c.on }}>
                    {`长按拆封本阶段（至第 ${p.stageUnseal.displayEndPage} 页）`}
                  </Text>
                </V2Pressable>
              )}
            </View>
            <View
              testID="reader-jump-filter-bar"
              accessibilityRole="tablist"
              accessibilityLabel="页面筛选"
              style={[styles.jumpFilterBar, { backgroundColor: mix(c.bg, 0.76), borderColor: c.hair }]}
            >
              {filterTabs.map(([filterKey, filterLabel]) => {
                const selected = jumpFilter === filterKey;
                return (
                  <V2Pressable
                    key={filterKey}
                    testID={`jump-filter-${filterKey}`}
                    accessibilityRole="tab"
                    accessibilityLabel={filterLabel}
                    accessibilityState={{ selected }}
                    onPress={() => setJumpFilter(filterKey)}
                    style={[
                      styles.jumpFilterTab,
                      selected && { backgroundColor: c.acc },
                    ]}
                  >
                    <Text
                      style={{
                        fontFamily: SONG,
                        fontSize: 15,
                        fontWeight: selected ? '700' : '500',
                        color: selected ? c.on : c.ink2,
                      }}
                    >
                      {filterLabel}
                    </Text>
                  </V2Pressable>
                );
              })}
            </View>
            <V2TextInput
              testID="reader-jump-search-input"
              value={jumpSearch}
              onChangeText={setJumpSearch}
              placeholder="搜索页码或章节关键词"
              placeholderTextColor={c.ink3}
              accessibilityLabel="搜索页码或章节关键词"
              style={[
                styles.jumpSearchInput,
                { backgroundColor: mix(c.bg, 0.76), borderColor: c.hair, color: c.ink },
              ]}
            />
            <IconButton testID="jump-close-btn" icon="x" label="关闭" onPress={() => setJumpOpen(false)} />
          </View>
          <ScrollView
            testID="reader-jump-scroll"
            style={styles.overlayScroll}
            contentContainerStyle={[
              styles.jumpScroll,
              {
                paddingTop: 12,
                paddingBottom: 30 + db,
                paddingLeft: padLeft,
                paddingRight: padRight,
                flexGrow: 1,
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <Pressable
              testID="jump-backdrop-close"
              accessibilityRole="button"
              accessibilityLabel="关闭跳页"
              onPress={() => setJumpOpen(false)}
              style={StyleSheet.absoluteFill}
              {...WEB_NON_FOCUSABLE_PROPS}
            />
            {jumpFilter === 'chapters' ? (
              filteredChapters.length === 0 ? (
                <View testID="jump-chapters-empty" style={styles.jumpEmptyState}>
                  <Text style={{ fontFamily: SONG, fontSize: 18, color: c.ink2 }}>
                    未找到匹配的章节
                  </Text>
                </View>
              ) : (
                <View testID="reader-jump-chapters-list" style={styles.jumpChaptersList}>
                  {filteredChapters.map((ch) => {
                    const targetItem = p.pages.find((pg) => !pg.isCover && pg.pageNum === ch.startPage);
                    const targetLocked = targetItem ? targetItem.index > maxReachableIdx : ch.startPage > p.openedPages;
                    return (
                      <V2Pressable
                        key={ch.id}
                        testID={`jump-chapter-${ch.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${ch.title}，第 ${ch.startPage} 页${targetLocked ? '，未拆封' : ''}`}
                        onPress={() => {
                          if (!targetItem || targetLocked) {
                            flashTip(`第 ${ch.startPage} 页尚未拆封`);
                            return;
                          }
                          setJumpOpen(false);
                          p.onChangeIndex(targetItem.index);
                        }}
                        style={[
                          styles.jumpChapterRow,
                          { backgroundColor: mix(c.pop, 0.78), borderColor: c.hair, opacity: targetLocked ? 0.55 : 1 },
                        ]}
                      >
                        <View style={styles.jumpChapterMeta}>
                          <Text style={{ fontFamily: SONG, fontSize: 17, fontWeight: '600', color: c.ink }}>
                            {ch.title}
                          </Text>
                          {ch.snippet ? (
                            <Text numberOfLines={1} style={{ fontFamily: SONG, fontSize: 13, color: c.ink3 }}>
                              {ch.snippet}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: '600', color: targetLocked ? c.ink3 : c.acc }}>
                          {ch.endPage && ch.endPage > ch.startPage
                            ? `第 ${ch.startPage}-${ch.endPage} 页`
                            : `第 ${ch.startPage} 页`}
                        </Text>
                      </V2Pressable>
                    );
                  })}
                </View>
              )
            ) : rows.length === 0 ? (
              <View testID="jump-empty-state" style={styles.jumpEmptyState}>
                <Text style={{ fontFamily: SONG, fontSize: 18, color: c.ink2 }}>
                  {query
                    ? '没有匹配的页面'
                    : jumpFilter === 'bookmarked'
                      ? '还没有添加书签'
                      : jumpFilter === 'annotated'
                        ? '还没有批注或笔记'
                        : '还没有页面'}
                </Text>
              </View>
            ) : (
              rows.map((row, rIdx) => (
                <View key={`row-${rIdx}`} testID={`reader-jump-row-${rIdx}`} pointerEvents="box-none" style={{ flexDirection: 'row', gap: gapCol }}>
                {row.map(item => {
                  const sealed = isPageSealed(item);
                  const disabled = item.index > maxReachableIdx;
                  const active = item.index === p.currentIndex;
                  const label = item.isCover ? '封面' : String(item.pageNum);
                  const showBookmarkBadge = !sealed && !item.isCover && Boolean(item.bookmarked);
                  const showAnnotatedBadge = !sealed && !item.isCover && Boolean(item.annotated);
                  return (
                    <V2Pressable
                      key={`${pageKeyFor(item)}-${item.index}`}
                      testID={`jump-cell-${item.isCover ? 'cover' : item.pageNum}`}
                      feedback="scale"
                      {...toggleButtonA11y(active, { disabled })}
                      accessibilityLabel={sealed ? `${label}，还没拆封` : `${label}，跳转`}
                      disabled={disabled}
                      onPress={() => {
                        p.onChangeIndex(item.index);
                        setJumpOpen(false);
                      }}
                      style={[styles.jumpCell, { width: cellW }]}
                    >
                      {sealed ? (
                        <View
                          style={[
                            styles.jumpThumb,
                            styles.jumpBlank,
                            {
                              width: cellW,
                              height: cellH,
                              backgroundColor: c.soft,
                            },
                          ]}
                        >
                          <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 56, color: c.ink3 }}>
                            {item.pageNum}
                          </Text>
                        </View>
                      ) : (
                        <View
                          style={[
                            styles.jumpThumb,
                            {
                              width: cellW,
                              height: cellH,
                              boxShadow: active ? `0 0 0 3px ${c.acc}` : undefined,
                            },
                          ]}
                        >
                          <PagePaperImage
                            source={item.source}
                            isCover={Boolean(item.isCover)}
                            paperTone={p.paperTone}
                            dark={dark}
                            fallbackNum={item.pageNum}
                          />
                          {showBookmarkBadge && (
                            <View
                              testID={`jump-badge-bookmark-${item.pageNum}`}
                              pointerEvents="none"
                              style={styles.jumpBookmarkBadge}
                            >
                              <ExtraIcon name="bookmarkFill" size={18} color={c.acc} />
                            </View>
                          )}
                        </View>
                      )}
                      <View style={styles.jumpLabelRow}>
                        <Text
                          style={{
                            fontFamily: SONG,
                            fontSize: 15,
                            fontWeight: active ? '700' : '500',
                            color: active ? c.acc : c.ink2,
                            textAlign: 'center',
                          }}
                        >
                          {sealed ? '还没拆封' : label}
                        </Text>
                        {showAnnotatedBadge && (
                          <View
                            testID={`jump-badge-annotated-${item.pageNum}`}
                            accessibilityLabel="有批注"
                            style={[styles.jumpAnnotatedDot, { backgroundColor: c.acc }]}
                          />
                        )}
                      </View>
                    </V2Pressable>
                  );
                })}
              </View>
              ))
            )}
          </ScrollView>
        </View>
      </WebDialogContainer>
    );
  };

  // 右侧滑出文字笔记抽屉
  const renderNotesDrawer = () => {
    if (!notesOpen) return null;
    const unsealedPageByNum = new Map<number, ReaderPageItem>();
    for (const pg of p.pages) {
      if (!pg.isCover && !isPageSealed(pg)) {
        unsealedPageByNum.set(pg.pageNum, pg);
      }
    }
    const allEntries = (p.noteEntries ?? []).filter(entry => unsealedPageByNum.has(entry.pageNum));
    const currentPageNum = activeItem && !activeItem.isCover && !isPageSealed(activeItem) ? activeItem.pageNum : null;
    const visibleNotes = notesScope === 'page'
      ? (currentPageNum !== null ? allEntries.filter(entry => entry.pageNum === currentPageNum) : [])
      : allEntries;
    const draft = p.noteDraft ?? '';
    const canSave = currentPageNum !== null && draft.trim().length > 0 && Boolean(p.onAddNote);
    const notesBottomPad = notesKeyboardHeight > 0 ? Math.max(20 + db, notesKeyboardHeight + 12) : 20 + db;

    return (
      <WebDialogContainer
        visible
        accessibilityLabel="笔记"
        onClose={() => setNotesOpen(false)}
        testID="reader-notes-drawer"
        accessibilityViewIsModal
        style={[StyleSheet.absoluteFill, { zIndex: 35 }]}
      >
        <Pressable
          testID="notes-backdrop-close"
          accessibilityRole="button"
          accessibilityLabel="关闭笔记"
          onPress={() => setNotesOpen(false)}
          style={[StyleSheet.absoluteFill, { backgroundColor: fade(0.42) }]}
          {...WEB_NON_FOCUSABLE_PROPS}
        />
        <GestureDetector gesture={notesSwipeClose}>
          <Animated.View
            testID="reader-notes-swipe"
            style={[
              styles.notesPanelSlide,
              { width: notesDrawerWidth },
              notesPanelAnimStyle,
            ]}
          >
            <View
              testID="reader-notes-panel"
              style={[
                styles.notesPanel,
                {
                  width: notesDrawerWidth,
                  paddingTop: 20 + dt,
                  paddingBottom: notesBottomPad,
                  backgroundColor: mix(c.pop, 0.96),
                  borderLeftColor: c.hair,
                  boxShadow: SHADOW.dialog,
                },
                Platform.OS === 'web' ? WEB_BLUR_22 : null,
              ]}
            >
          <View style={[styles.notesHeader, { borderBottomColor: c.hair }]}>
            <View style={styles.notesTitleRow}>
              <ExtraIcon name="note" size={20} color={c.acc} />
              <ScreenHeading level={2} testID="reader-notes-heading" style={{ fontFamily: SONG, fontWeight: '600', fontSize: 20, color: c.ink }}>
                笔记
              </ScreenHeading>
            </View>
            <View
              accessibilityRole="tablist"
              accessibilityLabel="笔记范围"
              style={[styles.notesScopeBar, { backgroundColor: mix(c.bg, 0.7), borderColor: c.hair }]}
            >
              {([['page', '本页'], ['all', '全部']] as const).map(([scopeKey, scopeLabel]) => {
                const selected = notesScope === scopeKey;
                return (
                  <V2Pressable
                    key={scopeKey}
                    testID={`notes-scope-${scopeKey}`}
                    accessibilityRole="tab"
                    accessibilityLabel={scopeLabel}
                    accessibilityState={{ selected }}
                    onPress={() => setNotesScope(scopeKey)}
                    style={[styles.notesScopeTab, selected && { backgroundColor: c.acc }]}
                  >
                    <Text
                      style={{
                        fontFamily: SONG,
                        fontSize: 13,
                        fontWeight: selected ? '700' : '500',
                        color: selected ? c.on : c.ink2,
                      }}
                    >
                      {scopeLabel}
                    </Text>
                  </V2Pressable>
                );
              })}
            </View>
            <IconButton testID="notes-close-btn" icon="x" label="关闭笔记" size={18} onPress={() => setNotesOpen(false)} />
          </View>

          <View style={styles.notesMetaRow}>
            <Text testID="notes-anchor-label" style={{ fontFamily: SONG, fontSize: 13, fontWeight: '600', color: c.acc }}>
              {notesScope === 'page' ? (currentPageNum !== null ? `第 ${currentPageNum} 页` : '当前页') : '全部页面'}
            </Text>
            <Text testID="notes-count-label" style={{ fontFamily: SONG, fontSize: 13, color: c.ink2 }}>
              {`${visibleNotes.length} 条记录`}
            </Text>
          </View>

          <ScrollView
            style={styles.notesList}
            contentContainerStyle={styles.notesListContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {visibleNotes.length === 0 ? (
              <View testID="notes-empty-state" style={styles.notesEmptyState}>
                <Text style={{ fontFamily: SONG, fontSize: 15, color: c.ink3, textAlign: 'center' }}>
                  还没有记录，在下方写下线索或推理
                </Text>
              </View>
            ) : (
              visibleNotes.map(entry => {
                const targetPage = unsealedPageByNum.get(entry.pageNum);
                const canJump = Boolean(targetPage && !isPageSealed(targetPage));
                return (
                  <View
                    key={entry.id}
                    testID={`note-card-${entry.id}`}
                    style={[styles.noteCard, { backgroundColor: mix(c.bg, 0.72), borderColor: c.hair }]}
                  >
                    <V2Pressable
                      testID={`note-item-${entry.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`跳转到第 ${entry.pageNum} 页：${entry.text}`}
                      disabled={!canJump}
                      onPress={() => {
                        if (!targetPage || isPageSealed(targetPage)) return;
                        p.onChangeIndex(targetPage.index);
                        setNotesOpen(false);
                      }}
                      style={styles.noteBodyBtn}
                    >
                      <Text style={{ fontFamily: SONG, fontSize: 14, lineHeight: 22, color: c.ink }}>
                        {notesScope === 'all' && (
                          <Text style={{ color: c.acc, fontWeight: '600' }}>{`第 ${entry.pageNum} 页 · `}</Text>
                        )}
                        {entry.createdAt ? (
                          <Text style={{ color: c.acc, fontWeight: '500' }}>{`${entry.createdAt} · `}</Text>
                        ) : null}
                        {entry.text}
                      </Text>
                    </V2Pressable>
                    {p.onRemoveNote && (
                      <ExtraIconButton
                        testID={`note-delete-${entry.id}`}
                        icon="trash"
                        label="删除笔记"
                        size={32}
                        iconSize={16}
                        onPress={() => p.onRemoveNote?.(entry.id)}
                      />
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>

          <View style={[styles.notesComposerWrap, { borderTopColor: c.hair }]}>
            <View style={[styles.notesComposerBox, { backgroundColor: mix(c.bg, 0.85), borderColor: c.controlBorder }]}>
              <V2TextInput
                testID="notes-draft-input"
                accessibilityLabel="写下笔记"
                placeholder={currentPageNum !== null ? '写下线索或时间线推理…' : '翻到已拆封正文页后可记笔记'}
                placeholderTextColor={c.ink3}
                multiline
                editable={currentPageNum !== null}
                value={draft}
                onChangeText={text => p.onChangeNoteDraft?.(text)}
                style={[styles.notesInput, { color: c.ink }]}
              />
              <View style={styles.notesComposerFooter}>
                <V2Pressable
                  testID="notes-save-btn"
                  accessibilityRole="button"
                  accessibilityLabel="保存笔记"
                  disabled={!canSave}
                  onPress={() => {
                    if (!canSave || currentPageNum === null) return;
                    p.onAddNote?.(draft.trim(), currentPageNum);
                  }}
                  style={[
                    styles.notesSaveBtn,
                    { backgroundColor: canSave ? c.acc : c.soft },
                  ]}
                >
                  <Text
                    style={{
                      fontFamily: SONG,
                      fontSize: 14,
                      fontWeight: '700',
                      color: canSave ? c.on : c.ink3,
                    }}
                  >
                    保存
                  </Text>
                </V2Pressable>
              </View>
            </View>
          </View>
            </View>
          </Animated.View>
        </GestureDetector>
      </WebDialogContainer>
    );
  };

  const safeFrame = useMemo<Omit<FrameProps, 'section'>>(() => {
    const rawName = p.frame.seat.name;
    const clippedName = !tall && rawName.length > 8 ? `${rawName.slice(0, 8)}…` : rawName;
    const clippedPhase =
      p.frame.phase && p.frame.phase.name.length > 12
        ? { ...p.frame.phase, name: `${p.frame.phase.name.slice(0, 12)}…` }
        : p.frame.phase;
    if (clippedName === rawName && clippedPhase === p.frame.phase) return p.frame;
    return {
      ...p.frame,
      seat: { ...p.frame.seat, name: clippedName },
      phase: clippedPhase,
    };
  }, [p.frame, tall]);

  const shownTip = p.tip ?? internalTip;

  return (
    <View style={StyleSheet.absoluteFill}>
      <Frame
        {...safeFrame}
        section={p.section}
        hideChrome={hideChrome}
        bannerRightOffset={splitLandscape && personalBoardOpen ? personalBoardWidth : 0}
        tools={
          <>
            <IconButton
              testID="reader-jump-btn"
              icon="grid"
              label="跳页"
              on={jumpOpen}
              onPress={() => setJumpOpen(!jumpOpen)}
            />
            {canMarkActivePage && p.onToggleBookmark && (
              <ExtraIconButton
                testID="reader-bookmark-btn"
                icon={activeItem?.bookmarked ? 'bookmarkFill' : 'bookmark'}
                label={activeItem?.bookmarked ? '取消书签' : '添加书签'}
                on={Boolean(activeItem?.bookmarked)}
                onPress={() => {
                  if (activeItem) p.onToggleBookmark?.(activeItem.pageNum);
                }}
              />
            )}
            {isRole && canMarkActivePage && p.readerCapture && (
              <ExtraIconButton
                testID="reader-capture-btn"
                icon="crop"
                label="截取"
                on={captureActive}
                onPress={() => setCaptureActive(prev => !prev)}
              />
            )}
            {/* 12-19 用户定：读本不再分屏开个人黑板，「我的」只在黑板页里用 */}
            {hasPersonalBoard ? null : (
              canMarkActivePage && (p.onAddNote || p.noteEntries !== undefined) && (
                <ExtraIconButton
                  testID="reader-notes-btn"
                  icon="note"
                  label="笔记"
                  on={notesOpen}
                  onPress={() => setNotesOpen(!notesOpen)}
                />
              )
            )}
            {isRole && p.onOpenPdf && (
              <ExtraIconButton
                testID="reader-export-btn"
                icon="share"
                label="导出"
                on={Boolean(p.pdfModal?.visible)}
                onPress={p.onOpenPdf}
              />
            )}
            {p.stageSlot && penActive && canMarkActivePage && (
              <HoldIconButton testID="reader-clear-ink-hold" holdMs={1100} icon="trash" label="清空本页"
                onDone={() => p.onClearPage(activeKey)} />
            )}
            <ExtraIconButton
              testID="reader-pen-btn"
              icon="pen"
              label="笔"
              on={penActive}
              onPress={p.onTogglePenBar}
            />
          </>
        }
      >
        <ScreenHeading level={1} visuallyHidden testID="reader-screen-heading">
          {isRole ? '角色本阅读' : p.manualTab === 'truth' ? '真相复盘阅读' : '流程手册阅读'}
        </ScreenHeading>
        <View
          testID="reader-split-left"
          style={[
            StyleSheet.absoluteFill,
            { overflow: 'hidden' },
            splitLandscape ? { right: undefined, width: readerPaneWidth } : null,
          ]}
        >
          {p.stageSlot ?? renderStage()}
          {isRole && captureActive && zoomIndex === null && activeItem && !activeItem.isCover && !isPageSealed(activeItem) && p.readerCapture && (
            <ReaderCaptureOverlay
              visible
              pageNum={activeItem.pageNum}
              busy={p.readerCapture.busy}
              pageRect={{
                left: Math.max(0, Math.round((readerPaneWidth - pw) / 2)),
                top: stageLayout.stageTop + Math.max(0, Math.floor((stageLayout.availableHeight - ph) / 2)),
                width: pw,
                height: ph,
              }}
              onCancel={() => setCaptureActive(false)}
              onAction={(action, cropRect) => {
                setCaptureActive(false);
                void p.readerCapture?.onAction(action, cropRect, activeItem.pageNum);
              }}
            />
          )}
        </View>

        {(!hideChrome || (splitLandscape && personalBoardOpen)) && hasPersonalBoard && personalBoardMounted && p.personalBoard && (
          <Animated.View
            testID="reader-personal-board-container"
            pointerEvents={personalBoardOpen ? 'auto' : 'none'}
            style={[
              {
                position: 'absolute',
                top: 0,
                bottom: 0,
                right: 0,
                width: personalBoardWidth,
                zIndex: 10,
              },
              personalBoardAnimStyle,
            ]}
          >
            <PersonalBoardPanel
              embeddedInReader
              entries={p.personalBoard.entries}
              strokes={p.personalBoard.strokes}
              currentPageNum={activeItem && !activeItem.isCover && !isPageSealed(activeItem) ? activeItem.pageNum : null}
              canUndo={p.personalBoard.canUndo}
              canRedo={p.personalBoard.canRedo}
              hasClipboardItem={p.personalBoard.hasClipboardItem}
              allowFingerDrawing={p.personalBoard.allowFingerDrawing}
              showToolPicker={p.personalBoard.showToolPicker}
              onAddTextBox={p.personalBoard.onAddTextBox}
              onCommitStroke={p.personalBoard.onCommitStroke}
              onSyncNativeStrokes={p.personalBoard.onSyncNativeStrokes}
              onEraseAt={p.personalBoard.onEraseAt}
              onMoveEntry={p.personalBoard.onMoveEntry}
              onUpdateEntryText={p.personalBoard.onUpdateEntryText}
              onDeleteEntry={p.personalBoard.onDeleteEntry}
              onUndo={p.personalBoard.onUndo}
              onRedo={p.personalBoard.onRedo}
              onClearBoard={p.personalBoard.onClearBoard}
              onPasteFromClipboard={p.personalBoard.onPasteFromClipboard}
              onJumpToSource={p.personalBoard.onJumpToSource}
              onClose={() => setPersonalBoardVisible(false)}
            />
          </Animated.View>
        )}

        {stageUnsealVisible && p.stageUnseal && !(splitLandscape && personalBoardOpen && p.stageUnseal.completed) && (
          <View
            testID="reader-stage-unseal-row"
            pointerEvents="box-none"
            style={[
              styles.stageUnsealRow,
              {
                bottom: READER_STAGE_UNSEAL_BOTTOM_OFFSET + db,
                paddingRight: (splitLandscape && personalBoardOpen ? 16 : 24) + (splitLandscape && personalBoardOpen ? 0 : dr),
              },
              splitLandscape && personalBoardOpen ? { right: personalBoardWidth } : null,
            ]}
          >
            {!p.stageUnseal.completed ? (
              <V2Pressable
                testID="reader-stage-unseal-btn"
                accessibilityRole="button"
                accessibilityLabel={`长按一键拆封本阶段（至第 ${p.stageUnseal.displayEndPage} 页）`}
                accessibilityState={{ disabled: Boolean(p.stageUnseal.busy), busy: Boolean(p.stageUnseal.busy) }}
                disabled={Boolean(p.stageUnseal.busy)}
                delayLongPress={500}
                onLongPress={p.stageUnseal.onUnsealStage}
                onPress={handleStageUnsealPressHint}
                style={[
                  styles.stageUnsealBtn,
                  {
                    backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(28,26,23,0.06)',
                    borderColor: dark ? 'rgba(255,255,255,0.2)' : 'rgba(28,26,23,0.16)',
                    opacity: p.stageUnseal.busy ? 0.55 : 0.92,
                  },
                ]}
              >
                <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 12, color: c.ink2 }}>
                  {`长按拆封本阶段（至第 ${p.stageUnseal.displayEndPage} 页）`}
                </Text>
              </V2Pressable>
            ) : (
              <Animated.View
                testID="reader-stage-completed-badge"
                pointerEvents="none"
                style={[
                  styles.stageCompletedPill,
                  { backgroundColor: mix(c.pop, 0.88), borderColor: c.hair },
                  completedBannerStyle,
                ]}
              >
                <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 12, color: c.ink2 }}>
                  本阶段已拆完
                </Text>
              </Animated.View>
            )}
          </View>
        )}

        {!hideChrome && p.pages.length > 0 && (
          <View
            testID="reader-page-dots-row"
            pointerEvents="box-none"
            style={[
              styles.dotsRow,
              { bottom: READER_DOTS_BOTTOM_OFFSET + db },
              splitLandscape && personalBoardOpen ? { right: personalBoardWidth } : null,
            ]}
          >
            {pillVisible && activeItem && (
              <Rise
                testID="reader-page-pill"
                from={8}
                duration={APP_MOTION.fadeQuick.duration}
                style={[
                  styles.pagePill,
                  stageUnsealVisible ? { bottom: 46 + READER_STAGE_UNSEAL_EXTRA_BOTTOM } : null,
                  { backgroundColor: mix(c.pop, 0.88) },
                  Platform.OS === 'web' ? WEB_BLUR_22 : null,
                ]}
              >
                <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 19, color: c.ink }}>
                  {formatLabel(activeItem)}
                </Text>
              </Rise>
            )}
            {splitLandscape && personalBoardOpen && activeItem ? (
              <Text
                testID="reader-split-page-number"
                style={{ fontFamily: SONG, fontWeight: '500', fontSize: 15, color: c.ink3 }}
              >
                {activeItem.isCover ? '封面' : `${activeItem.pageNum}`}
              </Text>
            ) : (
              <PageDots
                testID="reader-page-dots"
                total={dotTotal}
                current={p.currentIndex}
                sealedFrom={sealedFromDot}
                maxIndex={maxReachableIdx}
                label={`页码，左右滑动翻页，当前 ${formatLabel(activeItem)}`}
                onSelectIndex={idx => {
                  if (idx <= maxReachableIdx) p.onChangeIndex(idx);
                }}
                onStep={delta => stepPage(delta)}
              />
            )}
          </View>
        )}

        <ReauthOverlay visible={Boolean(p.reauthorizing)} />
      </Frame>

      {/* 手册与真相切换 Tab：对所有平板开放，不设门槛 */}
      {!hideChrome && !isRole && p.hasTruth && (
        <View
          pointerEvents="box-none"
          style={[
            styles.manualTabsWrap,
            {
              top: tall ? 14 + dt + 56 : 14 + dt,
            },
          ]}
        >
          <Tabs
            testID="manual-sub-tab"
            items={[
              ['manual', '流程手册'],
              ['truth', '真相复盘'],
            ]}
            value={p.manualTab ?? 'manual'}
            onChange={tab => p.onChangeManualTab?.(tab)}
          />
        </View>
      )}

      {/* 顶部全局状态胶囊（壳层：下载进度/中断 或 主持人在说/想） */}
      {!hideChrome && (p.downloadBanner ? (
        <DownloadBannerPill
          state={p.downloadBanner.state}
          progress={p.downloadBanner.progress}
          onRetry={p.downloadBanner.onRetry}
        />
      ) : p.hostStatus ? (
        <HostStatusPill state={p.hostStatus.state} onStop={p.hostStatus.onStop} />
      ) : null)}

      {!hideChrome && !jumpOpen && !notesOpen && !p.settingsModal?.visible && !p.pdfModal?.visible && !p.seatModal?.visible && p.statusSlot}
      {!hideChrome && renderJumpGrid()}
      {!hideChrome && !hasPersonalBoard && renderNotesDrawer()}
      {!hideChrome && renderZoomOverlay()}

      <PenToolbar
        visible={penToolbarVisible}
        tool={p.penTool}
        color={p.penColor}
        penWidthRatio={p.penWidthRatio}
        canUndo={p.canUndo}
        canRedo={p.canRedo}
        onChangeTool={p.onChangePenTool}
        onChangeColor={p.onChangePenColor}
        onChangePenWidthRatio={p.onChangePenWidthRatio}
        onUndo={() => p.onUndo(zoomIndex !== null && p.pages[zoomIndex] ? pageKeyFor(p.pages[zoomIndex]!) : activeKey)}
        onRedo={() => p.onRedo(zoomIndex !== null && p.pages[zoomIndex] ? pageKeyFor(p.pages[zoomIndex]!) : activeKey)}
        onClose={() => {
          if (p.penBarOpen) p.onTogglePenBar();
        }}
      />

      {p.settingsModal && <ReadingSettingsModal {...p.settingsModal} />}
      {p.pdfModal && <PdfExportModal {...p.pdfModal} />}
      {p.seatModal && <RoleSeatModal {...p.seatModal} />}
      {p.avatarPicker && <AvatarPickerModal {...p.avatarPicker} />}

      {!hideChrome && shownTip && (
        <Toast
          testID="reader-toast"
          text={shownTip}
          bottom={
            (p.stageSlot && activeItem?.isCover
              ? Math.max(
                  118 + (stageUnsealVisible ? READER_STAGE_UNSEAL_EXTRA_BOTTOM : 0),
                  78 + Math.round(h * 0.16),
                )
              : 118 + (stageUnsealVisible ? READER_STAGE_UNSEAL_EXTRA_BOTTOM : 0)) + db
          }
          onPress={p.tip ? p.onDismissTip : () => setInternalTip(null)}
          label={`关闭提示：${shownTip}`}
        />
      )}

      <AdminNoticeBanner visible={!hideChrome && Boolean(p.adminNotice)} />
    </View>
  );
}

const styles = StyleSheet.create({
  rdStage: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  leafSlot: {
    position: 'absolute',
    borderRadius: 5,
  },
  leafInner: {
    width: '100%',
    height: '100%',
    borderRadius: 5,
    overflow: 'hidden',
  },
  inBox: {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    borderRadius: 5,
  },
  paperClip: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  scanCrop: {
    position: 'absolute',
    left: '-1.45%',
    right: '-1.45%',
    top: '-1.45%',
    bottom: '-1.45%',
  },
  paperFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineMissingBox: {
    flex: 1,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingBottom: 72,
    gap: 10,
  },
  sealedBox: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    borderRadius: 5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
  sealedNumWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  sealedNum: {
    fontFamily: SONG,
    fontWeight: '400',
    includeFontPadding: false,
  },
  sealedFillClip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  sealedPrompt: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 56,
    textAlign: 'center',
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 19,
  },
  fitOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    overflow: 'hidden',
  },
  emptyWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotsRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 40,
    zIndex: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageUnsealRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 9,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  stageUnsealBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageCompletedPill: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagePill: {
    position: 'absolute',
    bottom: 46,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 20,
  },
  manualTabsWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 50,
    zIndex: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayColumn: {
    flex: 1,
    flexDirection: 'column',
    zIndex: 1,
  },
  overlayScroll: {
    flex: 1,
    overflow: 'hidden',
  },
  zoomScroll: {
    alignItems: 'center',
  },
  zoomCard: {
    borderRadius: 6,
    overflow: 'hidden',
    position: 'relative',
  },
  zoomTopBar: {
    minHeight: 70,
    zIndex: 44,
    flexDirection: 'row',
    alignItems: 'center',
  },
  jumpHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    zIndex: 32,
  },
  jumpHeaderTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
  },
  jumpFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    borderRadius: 999,
    borderWidth: 1,
    gap: 4,
  },
  jumpFilterTab: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 999,
  },
  jumpSearchInput: {
    minWidth: 180,
    maxWidth: 260,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    fontFamily: SONG,
    fontSize: 14,
  },
  jumpChaptersList: {
    gap: 10,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  jumpChapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  jumpChapterMeta: {
    flex: 1,
    gap: 4,
  },
  jumpScroll: {
    paddingHorizontal: 46,
    gap: 26,
  },
  jumpEmptyState: {
    paddingVertical: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpCell: {
    alignItems: 'center',
  },
  jumpThumb: {
    borderRadius: 4,
    overflow: 'hidden',
    position: 'relative',
  },
  jumpBookmarkBadge: {
    position: 'absolute',
    top: 4,
    right: 6,
  },
  jumpLabelRow: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  jumpAnnotatedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  jumpBlank: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  notesPanelSlide: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
  },
  notesPanel: {
    flex: 1,
    borderLeftWidth: 1,
    paddingHorizontal: 20,
    justifyContent: 'space-between',
  },
  notesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    gap: 10,
  },
  notesTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  notesScopeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: 10,
    borderWidth: 1,
    gap: 2,
  },
  notesScopeTab: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 7,
  },
  notesMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 10,
  },
  notesList: {
    flex: 1,
  },
  notesListContent: {
    gap: 10,
    paddingBottom: 12,
  },
  notesEmptyState: {
    paddingVertical: 48,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteCard: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  noteBodyBtn: {
    flex: 1,
  },
  notesComposerWrap: {
    paddingTop: 14,
    borderTopWidth: 1,
  },
  notesComposerBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  notesInput: {
    fontFamily: SONG,
    fontSize: 14,
    lineHeight: 21,
    minHeight: 72,
    textAlignVertical: 'top',
  },
  notesComposerFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  notesSaveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: 8,
  },
});
