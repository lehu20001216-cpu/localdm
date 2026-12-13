import * as Haptics from 'expo-haptics';
import { useSeatWallpaper } from '../components/useSeatWallpaper';
import { useKeepAwake } from 'expo-keep-awake';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { isShareCancellation, rolePdfCacheKey } from '../data/rolePdfTask';
import { rolePdfStore } from '../data/rolePdfStore';
import { readerCacheProgress } from '../data/readerCacheProgress';
import { AmbientBackdrop } from '../components/AmbientBackdrop';
import { AppIcon, type IconName } from '../components/AppIcon';
import { SpinningArc } from '../components/ChatPendingTag';
import { DevicesPopover } from '../components/DevicesPopover';
import { GlassSurface } from '../components/GlassSurface';
import { PhaseSheet } from '../components/PhaseSheet';
import { ReadingSheet } from '../components/ReadingSheet';
import { RoleSheet } from '../components/RoleSheet';
import { SegmentedControl } from '../components/SegmentedControl';
import { useAndroidBack } from '../components/androidSystemUi';
import { exportRolePdf, shareRolePdfFile, verifyRolePdfAccess } from '../data/rolePdfExport';
import { GlassModal } from '../components/GlassModal';
import { isNativePencilKitAvailable } from '../data/nativeBridge';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardThumbImageSource, pageImageSource } from '../data/pageImages';
import type { Section } from '../data/models';
import { CardsScreen } from '../screens/CardsScreen';
import { ReaderScreen } from '../screens/ReaderScreen';
import { TalkScreen, type TalkDraftState } from '../screens/TalkScreen';
import { WhisperScreen, type WhisperDraftState } from '../screens/WhisperScreen';
import { useTheme } from '../theme/ThemeContext';
import { safeWithSequence, useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { getPhaseProgress } from '../utils/phaseGroups';
import { playSfx } from '../utils/sfx';
import { COLORS, alpha as designAlpha, dur } from '../theme/design';
import { easingSpec, timing } from '../theme/designEasing';
import { designAnimation, designTransition } from '../theme/designAnimation';
import { designGlowFromRule } from '../theme/designEquivalents';
import { DesignGlowLayer } from '../components/DesignOverlayLayers';
import { MotionView } from '../theme/cssMotion';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

interface NavTab {
  key: Section;
  icon: IconName;
  label: string;
}

const PDF_RING_CIRC = 2 * Math.PI * 16;

interface ConversationDrafts {
  identity: string;
  talk: TalkDraftState;
  whisper: WhisperDraftState;
}

function emptyConversationDrafts(identity: string): ConversationDrafts {
  return {
    identity,
    talk: { text: '', attachedCardId: null, attachedCardIds: [], voiceInsertion: null, pendingVoice: null },
    whisper: { text: '', attachedCardId: null, attachedCardIds: [] },
  };
}

/**
 * 游戏中主外壳（对照 a-glass/01–21.png）：
 * - 左上：座位胶囊 + 环节胶囊
 * - 中上：主持人正在说小标签（仅说话/思考时显示 + 停止按钮）
 * - 右上：导出 PDF / 设置 玻璃按钮
 * - 底部正中：液态玻璃胶囊导航（角色本 · 线索 · 手册 · 对话 · 私聊），带回弹滑块与新线索红点
 */
export function Shell() {
  useKeepAwake();
  const app = useAppState();
  const conversationIdentity = JSON.stringify([
    app.serverAddress,
    app.sessionId,
    app.generation,
    app.myRoleId,
  ]);
  const draftsRef = useRef<ConversationDrafts>(emptyConversationDrafts(conversationIdentity));
  if (draftsRef.current.identity !== conversationIdentity) {
    draftsRef.current = emptyConversationDrafts(conversationIdentity);
  }
  const persistTalkDraft = useCallback((next: TalkDraftState) => {
    if (draftsRef.current.identity !== conversationIdentity) {
      draftsRef.current = emptyConversationDrafts(conversationIdentity);
    }
    draftsRef.current.talk = next;
  }, [conversationIdentity]);
  const persistWhisperDraft = useCallback((next: WhisperDraftState) => {
    if (draftsRef.current.identity !== conversationIdentity) {
      draftsRef.current = emptyConversationDrafts(conversationIdentity);
    }
    draftsRef.current.whisper = next;
  }, [conversationIdentity]);
  useAndroidBack(60, app.immersive, () => { app.toggleImmersive(false); return true; });
  const palette = useTheme();
  const wallpaper = useSeatWallpaper();
  const { wallpaperUri } = wallpaper;
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [mentionToast, setMentionToast] = useState<string | null>(null);
  const mentionToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (mentionToastTimerRef.current) clearTimeout(mentionToastTimerRef.current);
  }, []);
  useEffect(() => {
    if (app.pendingMentionToast) {
      const msg = app.pendingMentionToast;
      app.pendingMentionToast = null;
      setMentionToast(msg);
      if (mentionToastTimerRef.current) clearTimeout(mentionToastTimerRef.current);
      mentionToastTimerRef.current = setTimeout(() => setMentionToast(null), 2800);
    }
  }, [app, app.pendingMentionToast]);
  // 导出 PDF 先出面板，点「生成」才开始；进度是实际页数，不是动画。
  const [pdfPanel, setPdfPanel] = useState<'closed' | 'preview' | 'generating' | 'done'>('closed');
  const [pdfPage, setPdfPage] = useState(0);
  const [pdfWithInk, setPdfWithInk] = useState(false);
  const [pdfUri, setPdfUri] = useState<string | null>(null);
  const pdfRun = useRef(0);
  const [downloadDetailOpen, setDownloadDetailOpen] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [flyingBallotOrd, setFlyingBallotOrd] = useState<string | null>(null);
  const ballotProgress = useSharedValue(0);
  const ballotAnimStyle = useAnimatedStyle(() => ({
    opacity: ballotProgress.value < 0.85 ? 1 : (1 - ballotProgress.value) / 0.15,
    transform: [
      { translateX: ballotProgress.value * -480 },
      { translateY: ballotProgress.value * -560 },
      { scale: 1 - ballotProgress.value * 0.78 },
    ],
  }));
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < winH;
  const reducedMotion = useAppReducedMotion();
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 32 : 36;
  const sidePad = isPortrait ? 32 : 36;

  const pdfKey = rolePdfCacheKey(app, { roleId: app.myRoleId }, app.readerManifest);
  const pdfTotal = Math.max(0, app.rolePageCount);
  const pdfOpened = Math.min(pdfTotal, Math.max(0, app.openedPages ?? 0));
  const pdfOutputTotal = pdfWithInk ? pdfOpened : pdfTotal;
  const detail = downloadDetailOpen && app.downloadBannerVisible
    ? readerCacheProgress(app.readerCache.authorizedPaths, app.readerCache.readyPaths) : null;
  useEffect(() => {
    if (!app.downloadBannerVisible) setDownloadDetailOpen(false);
  }, [app.downloadBannerVisible]);

  // 换角色、换局、角色本内容变了：面板关掉，之前生成的那份不再挂着。
  useEffect(() => {
    setPdfPanel('closed');
    setPdfWithInk(false);
    setPdfPage(0);
    setPdfUri(null);
    setPdfBusy(false);
    setPdfError(null);
    const run = pdfRun.current;
    // 冷启动也可直接显示已生成状态。这里只查本地文件，真正分享必须再向电脑核验。
    if (pdfKey) {
      void rolePdfStore().find(pdfKey).then(uri => {
        if (uri && run === pdfRun.current) {
          setPdfUri(uri);
          setPdfPanel(panel => panel === 'preview' ? 'done' : panel);
        }
      }).catch(() => { /* 文件不可读时允许重新生成。 */ });
    }
    return () => { ++pdfRun.current; };
  }, [app.sessionId, app.generation, app.myRoleId, app.taskIdentityEpoch, pdfKey, pdfTotal]);

  /** 点「导出 PDF」只出面板：写明页数，等用户点「生成」。 */
  const openPdfPanel = useCallback(() => {
    if (pdfBusy) return;
    playSfx('tap');
    setPdfError(null);
    setPdfPanel(pdfKey && pdfUri ? 'done' : 'preview');
  }, [pdfBusy, pdfUri, pdfKey]);

  const startPdfGeneration = useCallback(async (includeLocalInk = false) => {
    if (pdfBusy) return;
    playSfx('tap');
    const run = ++pdfRun.current;
    setPdfWithInk(includeLocalInk);
    setPdfError(null);
    setPdfPage(0);
    setPdfPanel('generating');
    setPdfBusy(true);
    try {
      const res = await exportRolePdf(app, {
        share: includeLocalInk,
        includeLocalInk,
        onProgress: ({ page }) => { if (pdfRun.current === run) setPdfPage(page); },
        isCancelled: () => pdfRun.current !== run,
      });
      if (pdfRun.current !== run) return;
      if (includeLocalInk) {
        setPdfPanel(res.ok ? 'closed' : 'preview');
        if (!res.ok && !res.cancelled) setPdfError(res.message || '批注分享失败，请重试');
        return;
      }
      if (res.cancelled) {
        setPdfPanel('preview');
        return;
      }
      if (res.ok && res.uri) {
        setPdfUri(res.uri);
        setPdfPanel('done');
        playSfx('done');
        return;
      }
      setPdfPanel('preview');
      setPdfError(res.message || '导出角色本 PDF 失败');
    } catch {
      if (pdfRun.current !== run) return;
      setPdfPanel('preview');
      setPdfError('生成失败，请重试');
    } finally {
      if (pdfRun.current === run) {
        setPdfBusy(false);
        setPdfWithInk(false);
      }
    }
  }, [app, pdfBusy]);

  const cancelPdfGeneration = useCallback(() => {
    playSfx('tap');
    ++pdfRun.current;
    setPdfWithInk(false);
    setPdfBusy(false);
    setPdfPage(0);
    setPdfPanel('preview');
  }, []);

  /** 「保存或分享」：只打开已经生成好的同一份，不再重新生成；打开前仍向电脑复核身份。 */
  const sharePdf = useCallback(async () => {
    if (pdfBusy) return;
    const run = ++pdfRun.current;
    setPdfError(null);
    setPdfBusy(true);
    try {
      const verified = await verifyRolePdfAccess(app);
      if (run !== pdfRun.current) return;
      if (!verified.ok) {
        setPdfUri(null);
        setPdfPanel('preview');
        setPdfError(verified.message || '这份 PDF 已过期，需要重新生成');
        return;
      }
      if (!pdfUri) {
        setPdfPanel('preview');
        return;
      }
      await shareRolePdfFile(pdfUri);
    } catch (error) {
      if (run === pdfRun.current && !isShareCancellation(error)) setPdfError('分享失败，文件已保留，请重试');
    } finally {
      if (run === pdfRun.current) setPdfBusy(false);
    }
  }, [app, pdfBusy, pdfUri]);

  const closePdf = () => {
    if (pdfPanel === 'generating') cancelPdfGeneration();
    else if (!pdfBusy) {
      setPdfPanel('closed');
      if (!pdfKey) setPdfUri(null);
    }
  };

  const hasManual =
    app.handbookPageCount > 0 || (app.truthUnlocked && app.truthPageCount > 0);
  const hasRole = Boolean(app.myRoleId);
  const activeSection: Section =
    !hasRole && app.section === 'whisper' ? 'talk' : app.section;

  const tabs: NavTab[] = useMemo(
    () => [
      { key: 'book', icon: 'book', label: '角色本' },
      { key: 'cards', icon: 'cards', label: '线索' },
      ...(hasManual ? [{ key: 'manual' as const, icon: 'manual' as const, label: '手册' }] : []),
      { key: 'talk', icon: 'chat', label: '对话' },
      ...(hasRole ? [{ key: 'whisper' as const, icon: 'seal' as const, label: '私聊' }] : []),
    ],
    [hasManual, hasRole],
  );

  // 全局氛围底图取自当前阅读页或第一张线索卡
  const ambientSrc = useMemo(() => {
    if (app.section === 'book') {
      if (app.page > app.openedPages) return null;
      return resolveImageSource(
        pageImageSource(app, 'role', app.page),
      );
    }
    if (app.section === 'cards') {
      const firstCard = app.catalog.cards.find((c) => c.isAvailable);
      if (firstCard) {
        return resolveImageSource(cardThumbImageSource(app, firstCard.cardId, 'front'));
      }
    }
    return null;
  }, [app.section, app.page, app.openedPages, app.catalog.cards, app.online]);

  // 顶栏/底栏全屏退场动画（motion.html lines 18-19；桌面摊开书本时全数隐去；捏合跟手实时插值）
  const chromeHidden = app.immersive || app.bookViewOpen || app.cardViewerOpen;
  const chromeHiddenSV = useSharedValue(chromeHidden ? 1 : 0);
  useEffect(() => {
    chromeHiddenSV.value = chromeHidden ? 1 : 0;
  }, [chromeHidden, chromeHiddenSV]);
  const chromeProgress = useSharedValue(
    chromeHidden ? 0 : Math.max(0, 1 - (app.bookMorphProgress ?? 0) * 1.8),
  );
  useEffect(() => {
    if (reducedMotion) {
      chromeProgress.value = chromeHidden ? 0 : 1;
      return;
    }
    if (chromeHidden) {
      chromeProgress.value = withTiming(0, APP_MOTION.chromeFade);
    } else if ((app.bookMorphProgress ?? 0) <= 0.001) {
      chromeProgress.value = withTiming(1, APP_MOTION.chromeFade);
    }
  }, [app.bookMorphProgress, chromeHidden, chromeProgress, reducedMotion]);

  useEffect(() => {
    return app.subscribeBookMorph?.((p) => {
      if (chromeHidden) {
        chromeProgress.value = 0;
      } else {
        chromeProgress.value = Math.max(0, 1 - p * 1.8);
      }
    });
  }, [app, chromeHidden, chromeProgress]);

  const topChromeStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
    transform: [{ translateY: (1 - chromeProgress.value) * -28 }],
  }));

  const bookViewOpen = app.bookViewOpen;
  const [trWidth, setTrWidth] = useState(46);

  const trStyle = useAnimatedStyle(() => ({
    opacity:
      chromeHiddenSV.value === 1
        ? chromeProgress.value
        : 0.5 + 0.5 * chromeProgress.value,
    right: sidePad,
  }));

  const settingsBtnStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
  }));

  const bottomChromeStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
    transform: [
      { translateY: (1 - chromeProgress.value) * 44 },
    ],
  }));

  // 页面切换淡入 + 轻缩放（motion.html lines 20-21）
  const viewOpacity = useSharedValue(1);
  const viewScale = useSharedValue(1);
  useEffect(() => {
    if (reducedMotion) {
      viewOpacity.value = 1;
      viewScale.value = 1;
      return;
    }
    viewOpacity.value = 0.2;
    viewScale.value = 0.975;
    viewOpacity.value = withTiming(1, APP_MOTION.drawerSettle);
    viewScale.value = withTiming(1, APP_MOTION.viewSettle);
  }, [app.section, reducedMotion, viewOpacity, viewScale]);

  const bodyAnimStyle = useAnimatedStyle(() => ({
    opacity: viewOpacity.value,
    transform: [{ scale: viewScale.value }],
  }));

  // 阶段变化或聊天重连完成时左上阶段胶囊轻弹
  const inChatSection = activeSection === 'talk' || activeSection === 'whisper';
  const inlineChatReconn = inChatSection && !app.online;
  // 重连成功后 2 秒内显示金色「已重新连上」，之后回到「已连主持电脑」
  const [justReconnected, setJustReconnected] = useState(false);
  const reconnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevOnlineForChipRef = useRef(app.online);
  useEffect(() => {
    const reconnected = !prevOnlineForChipRef.current && app.online;
    prevOnlineForChipRef.current = app.online;
    if (!app.online) {
      setJustReconnected(false);
      return undefined;
    }
    if (!reconnected) return undefined;
    setJustReconnected(true);
    if (reconnTimerRef.current) clearTimeout(reconnTimerRef.current);
    reconnTimerRef.current = setTimeout(() => setJustReconnected(false), 2200);
    return () => {
      if (reconnTimerRef.current) clearTimeout(reconnTimerRef.current);
    };
  }, [app.online]);
  const reconnectBump = useMemo(
    () => justReconnected
      ? designAnimation('t3Bump', '#t3s7 .conn.reconn', { reducedMotion })
      : null,
    [justReconnected, reducedMotion],
  );
  const reconnectGlow = useMemo(
    () => justReconnected ? designGlowFromRule('t3Bump', 0.24, { reducedMotion }) : null,
    [justReconnected, reducedMotion],
  );
  // 设计稿 `#t6s1 .tpill.bump { animation: t6bump .8s cubic-bezier(.3,1.6,.5,1) }`：
  // 40% 时 scale(1.1) + `box-shadow: 0 0 0 8px color-mix(in srgb, var(--brass) 28%, transparent)`。
  // `box-shadow` 无法插值（第七轮裁决第 2 条）→ 「常驻外环 + 透明度关键帧」的等效层。
  const [pillBump, setPillBump] = useState<{ name: 'b2tab_bump' | 't6bump' | 't7bump'; n: number }>({
    name: 't6bump',
    n: 0,
  });
  const prevHintRef = useRef<string | null>(null);
  useEffect(() => {
    const hintArrived = Boolean(app.ui.hint) && prevHintRef.current !== app.ui.hint;
    prevHintRef.current = app.ui.hint;
    if (hintArrived && !reducedMotion) {
      setPillBump((prev) => ({ name: 'b2tab_bump', n: prev.n + 1 }));
    }
  }, [app.ui.hint, reducedMotion]);
  const prevPhaseRef = useRef(app.ui.phaseIndex);
  const prevOnlineRef = useRef(app.online);
  useEffect(() => {
    const phaseChanged = prevPhaseRef.current !== app.ui.phaseIndex;
    const reconnected = !prevOnlineRef.current && app.online;
    prevPhaseRef.current = app.ui.phaseIndex;
    prevOnlineRef.current = app.online;
    if (!phaseChanged && (!reconnected || !inChatSection)) return;
    if (reducedMotion) return;
    setPillBump((prev) => ({ name: 't6bump', n: prev.n + 1 }));
  }, [app.online, app.ui.phaseIndex, inChatSection, reducedMotion]);

  const phasePillBump = useMemo(
    () =>
      pillBump.n === 0
        ? null
        : designAnimation(
            pillBump.name,
            pillBump.name === 't6bump'
              ? '#t6s1 .tpill.bump'
              : pillBump.name === 't7bump'
                ? '#t7s1 .tpill.bump'
                : '#sL .tpill.bump',
            { reducedMotion },
          ),
    [pillBump, reducedMotion],
  );
  const phasePillGlow = useMemo(() => {
    if (pillBump.n === 0) return null;
    return designGlowFromRule(pillBump.name, pillBump.name === 't6bump' ? 0.28 : 0.25, { reducedMotion });
  }, [pillBump, reducedMotion]);
  // 设计稿 `#t6s1 .tpill .mini i { transition: width .9s cubic-bezier(.4,0,.2,1) }`
  const railFillMotion = designTransition(['width'], {
    duration: dur('common.miniTrack'),
    timingFunction: [easingSpec('common.miniTrack')],
    reducedMotion,
  });

  // 主持人正在说脉冲圆点
  const hostPulse = useSharedValue(1);
  useEffect(() => {
    if (app.hostSpeaking || app.hostBusy) {
      hostPulse.value = withRepeat(
        withTiming(0.35, APP_MOTION.chromeSlide),
        -1,
        true,
      );
    } else {
      hostPulse.value = 1;
    }
  }, [app.hostSpeaking, app.hostBusy, hostPulse]);

  const hostDotStyle = useAnimatedStyle(() => ({
    opacity: hostPulse.value,
    transform: [{ scale: 0.85 + 0.35 * hostPulse.value }],
  }));

  // 角色名、座位号
  const roleName = app.myRole?.displayName ?? '未选角色';
  const roleNum = Math.max(
    1,
    app.catalog.roles.findIndex((r) => r.roleId === app.myRoleId) + 1,
  );

  const backdropDimmed = (devicesOpen && app.isAdmin) || app.phaseSheetOpen;
  const wallBlurred = app.cardViewerOpen;
  const wallFilterStyle =
    wallBlurred && Platform.OS === 'web'
      ? ({
          filter: palette.isDark ? 'blur(10px) brightness(0.55)' : 'blur(10px) brightness(0.88)',
          transition: 'filter 0.5s',
        } as unknown as Record<string, unknown>)
      : null;
  const stageBackFilterStyle =
    backdropDimmed && Platform.OS === 'web'
      ? ({
          filter: 'blur(5px)',
          opacity: 0.42,
        } as unknown as Record<string, unknown>)
      : backdropDimmed
        ? { opacity: 0.42 }
        : null;

  return (
    <View style={styles.root}>
      <AmbientBackdrop ambientSource={ambientSrc} wallpaperUri={wallpaperUri} />

      <View
        style={[StyleSheet.absoluteFill, wallFilterStyle]}
        pointerEvents={wallBlurred ? 'none' : 'box-none'}
      >
      {/* 主内容舞台 */}
      <Animated.View style={[styles.stage, bodyAnimStyle]}>
        <View style={[StyleSheet.absoluteFill, stageBackFilterStyle]}>
          {app.readerAuthorizationPending && activeSection !== 'talk' && activeSection !== 'whisper' ? (
            <View style={styles.pendingWrap}>
              <Text style={{ color: palette.ink2, fontSize: 16 }}>
                正在重新确认阅读授权，暂不可读取。
              </Text>
            </View>
          ) : activeSection === 'book' ? (
            <ReaderScreen mode="role" modalBackdrop={backdropDimmed} />
          ) : activeSection === 'manual' ? (
            <ReaderScreen mode="manual" />
          ) : activeSection === 'cards' ? (
            <CardsScreen />
          ) : activeSection === 'whisper' ? (
            <WhisperScreen
              initialDraftState={draftsRef.current.whisper}
              onDraftPersist={persistWhisperDraft}
            />
          ) : (
            <TalkScreen
              initialDraftState={draftsRef.current.talk}
              onDraftPersist={persistTalkDraft}
            />
          )}
        </View>
      </Animated.View>

      {activeSection !== 'talk' && mentionToast ? (
        <View pointerEvents="none" style={[styles.mentionToastWrap, { top: topPad + 54 }]}>
          <GlassSurface borderRadius={999} style={styles.mentionToastPill}>
            <Text style={[styles.mentionToastText, { color: palette.ink, fontFamily: FONT.sans }]}>
              {mentionToast}
            </Text>
          </GlassSurface>
        </View>
      ) : null}

      {/* 左上：座位 + 环节 */}
      <Animated.View
        style={[
          styles.tl,
          { top: topPad, left: sidePad },
          winW < 960
            ? {
                maxWidth: Math.max(0, winW - sidePad * 2 - trWidth - 16),
                flexWrap: 'wrap',
              }
            : null,
          topChromeStyle,
        ]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`当前角色 ${roleName}，点击管理座位`}
          hitSlop={{ top: 6, bottom: 6, left: 5, right: 5 }}
          onPress={() => {
            playSfx('tap');
            app.roleSheetOpen = true;
            app.notify();
          }}
        >
          <GlassSurface borderRadius={999} style={styles.chip}>
            <View style={styles.chipInnerSeat}>
              <View style={[styles.seatBadge, { backgroundColor: palette.brass }]}>
                <Text style={[styles.seatNum, { color: palette.on, fontFamily: FONT.serif }]}>{roleNum}</Text>
              </View>
              <Text style={[styles.chipText, { color: palette.ink2, fontFamily: FONT.sans }]}>{roleName}</Text>
            </View>
          </GlassSurface>
        </Pressable>

        {app.isAdmin ? (
          <Pressable
            testID="admin-devices-pill-btn"
            accessibilityRole="button"
            accessibilityState={{ expanded: devicesOpen }}
            hitSlop={{ top: 6, bottom: 6, left: 5, right: 5 }}
            onPress={() => {
              playSfx('tap');
              setDevicesOpen((v) => !v);
            }}
            accessibilityLabel="管理平板权限"
          >
            <GlassSurface
              borderRadius={999}
              style={[
                styles.chip,
                {
                  borderColor:
                    app.night === 'off'
                      ? designAlpha(COLORS.night.accent, 0.45)
                      : designAlpha(COLORS.night.brass, 0.45),
                },
              ]}
            >
              <View style={styles.chipInnerAdmin}>
                <View style={[styles.admDot, { backgroundColor: palette.brass }]} />
                <Text style={[styles.chipAdminText, { color: palette.brass, fontFamily: FONT.sans }]}>管理员</Text>
              </View>
            </GlassSurface>
          </Pressable>
        ) : null}

        <MotionView style={[styles.phasePillWrap, phasePillBump ?? null]}>
          <DesignGlowLayer
            animation={phasePillGlow}
            color={designAlpha(palette.brass, 0.28)}
            borderRadius={999}
            spread={8}
          />
          <Pressable
            testID="phase-pill-btn"
            accessibilityRole="button"
            accessibilityState={{ expanded: app.phaseSheetOpen }}
            accessibilityLabel={app.online ? '查看环节' : '正在重连，点击重试'}
            hitSlop={{ top: 6, bottom: 6, left: 5, right: 5 }}
            onPress={() => {
              playSfx('tap');
              if (!app.online) {
                void app.refreshNow();
              }
              app.phaseSheetOpen = true;
              app.notify();
            }}
          >
            <GlassSurface borderRadius={999} style={styles.chip}>
              <View style={styles.chipInnerPhase}>
                {inlineChatReconn ? (
                  <View style={styles.dotStat}>
                    {!app.online ? (
                      <SpinningArc size={14} color={palette.warn} strokeWidth={2} />
                    ) : (
                      <View
                        style={[
                          styles.gdot,
                          { backgroundColor: palette.brass, shadowColor: palette.brass },
                        ]}
                      />
                    )}
                  </View>
                ) : null}
                <Text style={[styles.chipText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                  {inlineChatReconn && !app.online
                    ? `${app.ui.phaseTitle} · 重连中`
                    : app.ui.phaseTitle}
                </Text>
                {inlineChatReconn ? null : (
                  <Text style={[styles.chipSub, { color: palette.ink2, fontFamily: FONT.sans }, FONT.tabularNums]}>
                    {`${app.ui.phaseIndex}/${app.ui.phaseCount}`}
                  </Text>
                )}
                {inlineChatReconn ? null : (
                  <MotionView style={[styles.phaseRail, { backgroundColor: designAlpha(palette.ink, 0.14) }]} pointerEvents="none">
                    <MotionView
                      style={[
                        styles.phaseRailFill,
                        {
                          width: `${Math.round(100 * getPhaseProgress(app.ui.phaseIndex, app.ui.phaseCount))}%`,
                          backgroundColor: palette.brass,
                        },
                        railFillMotion ?? null,
                      ]}
                    />
                  </MotionView>
                )}
                {app.hasVotedThisPhase && app.ui.voteProgress ? (
                  <Text style={[styles.phaseVoteTag, { color: palette.brass, fontFamily: FONT.sans }, FONT.tabularNums]}>
                    已投 {app.ui.voteProgress.submittedCount}/{app.ui.voteProgress.requiredCount}
                  </Text>
                ) : null}
              </View>
            </GlassSurface>
          </Pressable>
        </MotionView>

        {!app.online || justReconnected || (!inChatSection && activeSection !== 'book' && activeSection !== 'manual' && activeSection !== 'cards') ? (
          (() => {
            const connState: 'offline' | 'reconn' | 'online' = !app.online
              ? 'offline'
              : justReconnected
                ? 'reconn'
                : 'online';
            const isReconn = connState === 'reconn';
            const isOnline = connState === 'online' || isReconn;
            return (
              <Pressable
                accessibilityRole="button"
                hitSlop={{ top: 6, bottom: 6, left: 5, right: 5 }}
                onPress={() => {
                  playSfx('tap');
                  if (!app.online) void app.refreshNow();
                }}
                accessibilityLabel={isOnline ? '已连主持电脑' : '离线阅读中，点击重连'}
              >
                <MotionView
                  testID={isReconn ? 'reconnect-pill-motion' : undefined}
                  style={[styles.reconnectPillMotion, reconnectBump]}
                >
                  {isReconn ? (
                    <DesignGlowLayer
                      animation={reconnectGlow}
                      color={palette.brass}
                      borderRadius={999}
                      spread={8}
                    />
                  ) : null}
                  <GlassSurface
                    borderRadius={999}
                    style={[
                      styles.chip,
                      isReconn
                        ? {
                            borderColor: `${palette.brass}A6`,
                            backgroundColor: `${palette.brass}38`,
                          }
                        : null,
                    ]}
                  >
                    <View style={styles.chipInnerConn}>
                      {!isOnline ? (
                        <SpinningArc
                          size={14}
                          color={palette.brass}
                          strokeWidth={2}
                          designName={inChatSection ? 't6spin' : 't3Spin'}
                        />
                      ) : (
                        <View
                          style={[
                            styles.connDot,
                            { backgroundColor: palette.brass },
                          ]}
                        />
                      )}
                      <Text style={[styles.chipText, { color: isReconn ? palette.ink : palette.ink2, fontFamily: FONT.sans }]}>
                        {isReconn ? '已重新连上' : isOnline ? '已连主持电脑' : '离线阅读中'}
                      </Text>
                    </View>
                  </GlassSurface>
                </MotionView>
              </Pressable>
            );
          })()
        ) : null}
      </Animated.View>

      {/* 顶中：主持标签与下载提示分行显示（断线已静默融入左上胶囊） */}
      <View
        style={[
          styles.topCenter,
          { top: topPad + (app.downloadBannerVisible || activeSection === 'manual' || winW < 960 ? 54 : 0) },
        ]}
        pointerEvents="box-none"
      >
        <View pointerEvents="box-none" style={styles.topCenterStack}>
          {app.downloadBannerVisible ? (
            <Pressable
              testID="shell-download-banner"
              accessibilityRole="button"
              accessibilityLabel={
                app.downloadInterrupted
                  ? '下载中断，点这里重试'
                  : `正在下载剧本 ${app.downloadPercent}%`
              }
              onPress={() => {
                playSfx('tap');
                if (app.downloadInterrupted) {
                  void app.restartReaderDownload();
                } else {
                  setDownloadDetailOpen(true);
                }
              }}
              style={styles.downloadBannerHit}
            >
              <GlassSurface borderRadius={16} style={styles.prepBanner}>
                <Text style={{ color: palette.ink2, fontSize: 13 }}>
                  {app.downloadInterrupted
                    ? '下载中断，点这里重试'
                    : `正在下载剧本 ${app.downloadPercent}%`}
                </Text>
                <View style={[styles.prepTrack, { backgroundColor: palette.line }]}>
                  <View
                    style={[
                      styles.prepFill,
                      {
                        backgroundColor: palette.brass,
                        width: `${app.downloadPercent}%`,
                      },
                    ]}
                  />
                </View>
              </GlassSurface>
            </Pressable>
          ) : null}
          {(app.hostSpeaking || app.hostBusy) && !app.immersive ? (
            <GlassSurface borderRadius={18} style={styles.hostPill}>
              <View style={styles.hostInner}>
                <Animated.View
                  style={[styles.hostDot, { backgroundColor: palette.brass }, hostDotStyle]}
                />
                <Text style={[styles.hostText, { color: palette.ink2 }]}>
                  {app.hostPaused ? '已暂停' : app.hostSpeaking ? '主持人正在说' : '主持人在想'}
                </Text>
                {app.hostSpeaking ? (
                  <Pressable
                    testID="shell-stop-speaking-btn"
                    accessibilityRole="button"
                    accessibilityLabel="停止播报"
                    hitSlop={{ top: 11, bottom: 11, left: 10, right: 10 }}
                    onPress={() => app.stopSpeaking()}
                    style={[styles.stopBtn, { backgroundColor: palette.high }]}
                  >
                    <AppIcon name="stop" size={11} color={palette.ink} />
                    <Text style={{ color: palette.ink, fontSize: 12 }}>停止</Text>
                  </Pressable>
                ) : null}
              </View>
            </GlassSurface>
          ) : null}
        </View>
      </View>

      {/* 右上：手册使用 [跳页, 手写批注, 设置]，角色本使用 [导出 PDF, 设置]，其余页面显示设置 */}
      <Animated.View
        style={[styles.tr, { top: topPad }, trStyle]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
        onLayout={(e) => {
          const nextW = Math.ceil(e.nativeEvent.layout.width);
          if (nextW > 0 && nextW !== trWidth) setTrWidth(nextW);
        }}
      >
        {activeSection === 'manual' ? (
          <>
            <ToolButton
              icon="grid"
              label="跳页"
              testID="tool-jump-btn"
              active={app.readerJumpOpen}
              onPress={() => app.setReaderJumpOpen(!app.readerJumpOpen)}
            />
            {Platform.OS !== 'ios' || isNativePencilKitAvailable() ? <ToolButton
              icon="pen"
              label="手写批注"
              testID="tool-pen-btn"
              active={Platform.OS === 'ios' ? app.pencilToolPickerVisible : app.readerPenOpen}
              onPress={() => Platform.OS === 'ios'
                ? app.setPencilToolPickerVisible(!app.pencilToolPickerVisible)
                : app.setReaderPenOpen(!app.readerPenOpen)}
            /> : null}
          </>
        ) : activeSection === 'book' && hasRole ? (
          <>
            <View style={styles.pdfBtnWrap}>
              <ToolButton
                icon="pdf"
                label={
                  pdfPanel === 'generating'
                    ? '正在导出角色本 PDF'
                    : pdfUri
                      ? '已导出角色本 PDF'
                      : '导出角色本 PDF'
                }
                testID="tool-export-pdf"
                active={pdfUri !== null}
                onPress={openPdfPanel}
              />
            </View>
            {app.readerPenOpen ? (
              <ToolButton
                icon="pen"
                label="手写批注"
                testID="tool-pen-btn"
                active={app.readerPenOpen}
                onPress={() => app.setReaderPenOpen(!app.readerPenOpen)}
              />
            ) : null}
          </>
        ) : null}
        <Animated.View
          style={settingsBtnStyle}
          pointerEvents={chromeHidden ? 'none' : 'auto'}
        >
          <ToolButton
            icon="set"
            label="打开设置"
            testID="tool-settings-btn"
            active={app.readingSheetOpen}
            onPress={() => {
              app.readingSheetOpen = true;
              app.notify();
            }}
          />
        </Animated.View>
      </Animated.View>

      {/* 右上：公聊 / 私聊断网视图快速切换 (t6s8)，在设置按钮左侧留出间距避免重叠 */}
      {inChatSection && app.myRoleId && !app.online && !chromeHidden ? (
        <View style={[styles.topChatSwitch, { top: topPad, right: sidePad + 54 }]}>
          <SegmentedControl<'talk' | 'whisper'>
            glassy
            options={[
              { value: 'talk', label: '公聊' },
              { value: 'whisper', label: '私聊' },
            ]}
            value={activeSection === 'whisper' ? 'whisper' : 'talk'}
            onChange={(next) => {
              playSfx('tap');
              app.select(next);
            }}
            testIdPrefix="top-chat-mode"
          />
        </View>
      ) : null}

      {/* 底部液态玻璃胶囊导航 */}
      <Animated.View
        style={[
          styles.capWrap,
          { bottom: 24 },
          bottomChromeStyle,
          app.readingSheetOpen ? { opacity: 0.25 } : null,
        ]}
        pointerEvents={chromeHidden || app.readingSheetOpen || backdropDimmed ? 'none' : 'box-none'}
      >
        <View style={stageBackFilterStyle}>
          <BottomCapsule
            tabs={tabs}
            active={activeSection}
            hasNewCards={app.hasNewCards}
            unreadTalk={app.unreadTalk}
            unreadWhisper={app.unreadWhisper}
            onSelect={(s) => {
              playSfx('tap');
              if (Platform.OS !== 'web') void Haptics.selectionAsync();
              app.select(s);
            }}
          />
        </View>
      </Animated.View>
      {wallBlurred && Platform.OS !== 'web' ? (() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { BlurView: NativeBlurView } = require('expo-blur') as typeof import('expo-blur');
        return (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <NativeBlurView
              intensity={30}
              tint={palette.isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: designAlpha(APP_COLORS.black, palette.isDark ? 0.45 : 0.12) },
              ]}
            />
          </View>
        );
      })() : null}
      </View>

      {pdfPanel !== 'closed' ? (
        <GlassModal visible variant="dialog" dialogMaxWidth={380} onClose={closePdf}>
          <View style={styles.transferPanel}>
            <Text style={[styles.transferTitle, { color: palette.ink }]}>
              {pdfWithInk ? '生成本机批注 PDF' : pdfPanel === 'done' ? 'PDF 已生成' : '导出角色本 PDF，共 ' + pdfTotal + ' 页'}
            </Text>
            {pdfPanel === 'generating' ? (
              <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: pdfOutputTotal, now: pdfPage }}>
                <Text style={[styles.transferCount, { color: palette.ink2 }]}>第 {pdfPage} / {pdfOutputTotal} 页</Text>
                <View style={[styles.prepTrack, { backgroundColor: palette.line }]}>
                  <View style={[styles.prepFill, {
                    backgroundColor: palette.brass,
                    width: `${100 * pdfPage / Math.max(1, pdfOutputTotal)}%`,
                  }]} />
                </View>
              </View>
            ) : null}
            {pdfError ? <Text testID="shell-pdf-error" accessibilityRole="alert" style={{ color: palette.ink }}>{pdfError}</Text> : null}
            {pdfPanel !== 'generating' && pdfOpened > 0 && Platform.OS !== 'web' ? (
              <Pressable accessibilityRole="button" testID="pdf-share-ink" disabled={pdfBusy}
                accessibilityLabel={`分享已拆的 ${pdfOpened} 页，含本机手写批注`}
                accessibilityState={{ disabled: pdfBusy }} onPress={() => startPdfGeneration(true)}
                style={[styles.transferAction, { borderWidth: 1, borderColor: palette.line }]}>
                <Text style={{ color: palette.ink }}>分享已拆的 {pdfOpened} 页（含本机手写批注）</Text>
              </Pressable>
            ) : null}
            <View style={styles.transferActions}>
              <Pressable accessibilityRole="button" testID="pdf-close" accessibilityLabel={pdfPanel === 'done' ? '关闭' : '取消'}
                style={styles.transferAction} onPress={closePdf}>
                <Text style={{ color: palette.ink2 }}>{pdfPanel === 'done' ? '关闭' : '取消'}</Text>
              </Pressable>
              {pdfPanel !== 'generating' ? (
                <Pressable accessibilityRole="button" testID="pdf-primary" disabled={pdfBusy}
                  accessibilityState={{ disabled: pdfBusy }} accessibilityLabel={pdfPanel === 'done' ? '保存或分享' : '生成'}
                  style={[styles.transferAction, { backgroundColor: palette.brass }]}
                  onPress={pdfPanel === 'done' ? sharePdf : () => startPdfGeneration()}>
                  <Text style={{ color: palette.on, fontWeight: '600' }}>{pdfPanel === 'done' ? '保存或分享' : '生成'}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </GlassModal>
      ) : null}

      {detail ? (
        <GlassModal visible variant="dialog" dialogMaxWidth={380} onClose={() => setDownloadDetailOpen(false)}>
          <View style={styles.transferPanel}>
            <Text style={[styles.transferTitle, { color: palette.ink }]}>正在下载剧本 {app.downloadPercent}%</Text>
            {([['role', '角色本'], ['handbook', '手册'], ['truth', '真相'], ['cards', '线索']] as const).map(([key, name]) => (
              <View key={key} style={styles.transferRow}>
                <Text style={{ color: palette.ink }}>{name}</Text>
                <Text style={{ color: palette.ink2 }}>{detail[key].ready} / {detail[key].total}</Text>
              </View>
            ))}
            <Pressable accessibilityRole="button" testID="download-detail-close"
              accessibilityLabel={app.downloadInterrupted ? '重试' : '关闭'} style={styles.transferAction}
              onPress={() => {
                setDownloadDetailOpen(false);
                if (app.downloadInterrupted) void app.restartReaderDownload();
              }}>
              <Text style={{ color: palette.ink }}>{app.downloadInterrupted ? '重试' : '关闭'}</Text>
            </Pressable>
          </View>
        </GlassModal>
      ) : null}

      {/* 抽屉弹窗：阅读设置 / 环节面板 / 我的座位 */}
      <ReadingSheet
        visible={app.readingSheetOpen}
        {...wallpaper}
        onClose={() => {
          app.readingSheetOpen = false;
          app.notify();
        }}
      />
      <PhaseSheet
        visible={app.phaseSheetOpen}
        onVoteCastAnim={(ord) => {
          setFlyingBallotOrd(ord);
          ballotProgress.value = 0;
          ballotProgress.value = withTiming(1, timing('common.settle700'));
          if (!reducedMotion) {
            setPillBump((prev) => ({ name: 't7bump', n: prev.n + 1 }));
          }
          setTimeout(() => setFlyingBallotOrd(null), 740);
        }}
        onClose={() => {
          app.phaseSheetOpen = false;
          app.notify();
        }}
        onOpenDevices={() => {
          // 设计稿 t7s2 第 7 行「管理员授权」点开就是 t7s3 那个设备弹层（面板收起）
          app.phaseSheetOpen = false;
          app.notify();
          setDevicesOpen(true);
        }}
      />
      <RoleSheet
        visible={app.roleSheetOpen}
        onClose={() => {
          app.roleSheetOpen = false;
          app.notify();
        }}
      />
      <DevicesPopover
        visible={devicesOpen && app.isAdmin && !chromeHidden}
        onClose={() => setDevicesOpen(false)}
        anchor="left"
        topOffset={88}
      />

      {flyingBallotOrd ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.flyBallot,
            {
              backgroundColor: palette.paper,
              borderColor: palette.brass,
            },
            ballotAnimStyle,
          ]}
        >
          <Text style={[styles.flyBallotOrd, { color: palette.paperInk, fontFamily: FONT.serif }]}>
            {flyingBallotOrd}
          </Text>
          <Text style={[styles.flyBallotSub, { color: palette.paperInk, fontFamily: FONT.sans }]}>
            匿名选票
          </Text>
        </Animated.View>
      ) : null}

    </View>
  );
}

function ToolButton({
  icon,
  label,
  testID,
  active = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  testID?: string;
  active?: boolean;
  onPress: () => void;
}) {
  const palette = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      hitSlop={{ top: 6, bottom: 6, left: 5, right: 5 }}
      onPress={() => {
        playSfx('tap');
        onPress();
      }}
    >
      <GlassSurface
        borderRadius={19}
        tintColor={active ? designAlpha(palette.brass, 0.22) : undefined}
        style={[
          styles.toolBtn,
          active
            ? {
                borderColor: designAlpha(palette.brass, 0.55),
                borderWidth: 1,
              }
            : null,
        ]}
      >
        <AppIcon
          name={icon}
          size={16}
          color={active ? palette.brass : palette.ink2}
        />
      </GlassSurface>
    </Pressable>
  );
}

function BottomCapsule({
  tabs,
  active,
  hasNewCards,
  unreadTalk,
  unreadWhisper,
  onSelect,
}: {
  tabs: NavTab[];
  active: Section;
  hasNewCards: boolean;
  unreadTalk: number;
  unreadWhisper: number;
  onSelect: (s: Section) => void;
}) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const [indicatorInitialized, setIndicatorInitialized] = useState(false);

  const curLayout = layouts[active];
  useEffect(() => {
    if (!curLayout) return;
    setIndicatorInitialized(true);
  }, [curLayout]);
  const indicatorMotion = designTransition(['left', 'width'], {
    duration: [dur('common.tab450'), dur('common.tab450')],
    timingFunction: [easingSpec('common.tab450'), easingSpec('common.tab450')],
    reducedMotion: reducedMotion || !indicatorInitialized,
  });

  const onTabLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setLayouts((prev) => {
      const existing = prev[key];
      if (existing && existing.x === x && existing.w === width) return prev;
      return { ...prev, [key]: { x, w: width } };
    });
  };

  const webIndShadow: Record<string, unknown> =
    Platform.OS === 'web'
      ? {
          boxShadow: `0 6px 18px -6px ${designAlpha(palette.brass, 0.80)}`,
        }
      : {
          shadowColor: palette.brass,
          shadowOpacity: 0.4,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        };

  return (
    <GlassSurface borderRadius={999} style={styles.capsule}>
      <View style={styles.capRow}>
        {curLayout ? (
          <MotionView
            testID="bottom-capsule-indicator"
            pointerEvents="none"
            style={[
              styles.capIndicator,
              { backgroundColor: palette.brass, left: curLayout.x, width: curLayout.w },
              webIndShadow,
              indicatorMotion,
            ]}
          />
        ) : null}

        {tabs.map((tab) => {
          const on = tab.key === active;
          const showCardDot = tab.key === 'cards' && hasNewCards && !on;
          const showTalkDot = tab.key === 'talk' && unreadTalk > 0 && !on;
          const showWhisperDot = tab.key === 'whisper' && unreadWhisper > 0 && !on;

          return (
            <Pressable
              key={tab.key}
              testID={`tab-${tab.key}`}
              accessibilityRole="button"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: on }}
              onLayout={onTabLayout(tab.key)}
              onPress={() => onSelect(tab.key)}
              style={({ pressed }) => [
                styles.capItem,
                pressed && !reducedMotion ? { transform: [{ scale: 0.92 }] } : null,
              ]}
            >
              <Text
                style={[
                  styles.capLabel,
                  {
                    fontFamily: FONT.sans,
                    color: on ? palette.on : palette.ink2,
                    fontWeight: on ? '600' : '400',
                  },
                ]}
              >
                {tab.label}
              </Text>
              {showCardDot || showTalkDot || showWhisperDot ? (
                <View
                  style={[
                    styles.badgeDot,
                    { backgroundColor: palette.brass },
                    // 设计稿 `.tabbar .bd`（all.src.html:119）：7×7 实心圆点 + `box-shadow: 0 0 0 2px var(--panel)`
                    // 的外扩描边。用 border 会把实心圆吃掉 4px 只剩 3px。
                    Platform.OS === 'web'
                      ? ({ boxShadow: `0 0 0 2px ${palette.panel}` } as unknown as Record<string, unknown>)
                      : { borderWidth: 2, borderColor: palette.panel },
                  ]}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  stage: {
    flex: 1,
  },
  pendingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tl: {
    position: 'absolute',
    left: 36,
    flexDirection: 'row',
    gap: 8,
    zIndex: 12,
  },
  chip: {
    height: 38,
    justifyContent: 'center',
  },
  chipInnerSeat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  seatBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    marginLeft: -8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatNum: {
    fontSize: 13,
    fontWeight: '600',
  },
  chipInnerPhase: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  dotStat: {
    width: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gdot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 6,
  },
  topChatSwitch: {
    position: 'absolute',
    zIndex: 12,
  },
  phasePillWrap: {
    position: 'relative',
    flexShrink: 1,
  },
  reconnectPillMotion: {
    position: 'relative',
  },
  phaseRail: {
    width: 54,
    height: 2,
    borderRadius: 2,
    overflow: 'hidden',
  },
  phaseRailFill: {
    height: '100%',
    borderRadius: 2,
  },
  phaseVoteTag: {
    fontSize: 12,
    paddingLeft: 4,
  },
  flyBallot: {
    position: 'absolute',
    left: '50%',
    marginLeft: 210,
    bottom: 92,
    width: 64,
    height: 82,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    zIndex: 88,
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.45,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  flyBallotOrd: {
    fontSize: 26,
    fontWeight: '300',
  },
  flyBallotSub: {
    fontSize: 11,
    opacity: 0.75,
  },
  chipInnerAdmin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  pdfBtnWrap: {
    position: 'relative',
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transferPanel: { gap: 18, width: '100%' },
  transferTitle: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  transferCount: { fontSize: 16, textAlign: 'center', fontVariant: ['tabular-nums'] },
  transferActions: { flexDirection: 'row', justifyContent: 'center', gap: 12 },
  transferRow: { flexDirection: 'row', justifyContent: 'space-between' },
  transferAction: { minHeight: 48, minWidth: 96, paddingHorizontal: 18, borderRadius: 24,
    alignItems: 'center', justifyContent: 'center' },
  admDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  chipAdminText: {
    fontSize: 14,
    fontWeight: '500',
  },
  chipText: {
    fontSize: 14,
  },
  chipInnerConn: {
    height: 36,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  connDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  chipSub: {
    fontSize: 13,
  },
  topCenterStack: { alignItems: 'center', gap: 4 },
  downloadBannerHit: { minHeight: 48, justifyContent: 'center' },
  topCenter: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 14,
  },
  hostPill: {
    height: 38,
    justifyContent: 'center',
  },
  hostInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
  },
  hostDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  hostText: {
    fontSize: 13,
  },
  stopBtn: {
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  prepBanner: {
    width: 240,
    paddingVertical: 9,
    paddingHorizontal: 16,
  },
  prepTrack: {
    height: 4,
    borderRadius: 2,
    marginTop: 8,
    overflow: 'hidden',
  },
  prepFill: {
    height: '100%',
    borderRadius: 2,
  },
  tr: {
    position: 'absolute',
    right: 36,
    flexDirection: 'row',
    gap: 8,
    zIndex: 12,
  },
  toolBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capWrap: {
    position: 'absolute',
    bottom: 24,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 65,
  },
  capsule: {
    height: 60,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  capRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    position: 'relative',
  },
  capIndicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: 48,
    borderRadius: 999,
  },
  capItem: {
    height: 48,
    paddingHorizontal: 20,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    zIndex: 1,
    position: 'relative',
  },
  capLabel: {
    fontSize: 15,
  },
  badgeDot: {
    position: 'absolute',
    top: 10,
    right: 12,
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  mentionToastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 70,
  },
  mentionToastPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  mentionToastText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
