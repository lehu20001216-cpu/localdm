import * as Haptics from 'expo-haptics';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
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
import { AmbientBackdrop } from '../components/AmbientBackdrop';
import { AppIcon, type IconName } from '../components/AppIcon';
import { SpinningArc } from '../components/ChatPendingTag';
import { DevicesPopover } from '../components/DevicesPopover';
import { GlassSurface } from '../components/GlassSurface';
import { PhaseSheet } from '../components/PhaseSheet';
import { ReadingSheet } from '../components/ReadingSheet';
import { RoleSheet } from '../components/RoleSheet';
import { SegmentedControl } from '../components/SegmentedControl';
import { SideDrawer, toggleDrawerTab, setDrawerTab } from '../components/SideDrawer';
import { useAndroidBack } from '../components/androidSystemUi';
import { readerDrawerWidth } from '../utils/readerLayout';
import { isNativePencilKitAvailable } from '../data/nativeBridge';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardThumbImageSource, pageImageSource } from '../data/pageImages';
import { getPref, removePref, setPref } from '../data/storage';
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
 * - 右上：笔记 / 草稿 / 设置 三个玻璃按钮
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
  useAndroidBack(70, app.scratchPanelOpen || app.readerNotes.notebookVisible, () => {
    setDrawerTab(app, null);
    return true;
  });
  useAndroidBack(60, app.immersive, () => { app.toggleImmersive(false); return true; });
  const palette = useTheme();
  const [wallpaperUri, setWallpaperUri] = useState<string | null>(null);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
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
  const wallpaperOperation = useRef(false);
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < 900;
  const reducedMotion = useAppReducedMotion();
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 32 : 36;
  const sidePad = isPortrait ? 32 : 36;
  // 抽屉占用的右侧宽度，顶部工具栏据此让位
  const drawerReserve = useSharedValue(0);

  useEffect(() => {
    let active = true;
    void getPref('localdm.wallpaper.uri').then((uri) => {
      if (!active || !uri) return;
      if (Platform.OS === 'web') {
        setWallpaperUri(uri);
        return;
      }
      const wallpaper = new File(uri);
      if (wallpaper.exists) {
        setWallpaperUri(uri);
      } else {
        void removePref('localdm.wallpaper.uri');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const hasManual =
    app.handbookPageCount > 0 || (app.truthUnlocked && app.truthPageCount > 0);
  const hasRole = Boolean(app.myRoleId);
  const activeSection: Section =
    !hasRole && app.section === 'whisper' ? 'talk' : app.section;

  // 切离角色本/手册时自动关闭抽屉；切回来不必自动重开
  const prevSectionRef = useRef<Section>(activeSection);
  useEffect(() => {
    const prev = prevSectionRef.current;
    prevSectionRef.current = activeSection;
    if (prev !== activeSection && activeSection !== 'book' && activeSection !== 'manual') {
      if (app.readerNotes?.notebookVisible || app.scratchPanelOpen) {
        setDrawerTab(app, null);
      }
    }
  }, [activeSection, app]);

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

  const chooseWallpaper = async () => {
    if (wallpaperOperation.current) return;
    wallpaperOperation.current = true;
    setWallpaperError(null);
    setWallpaperBusy(true);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setWallpaperError('请允许读取照片图库后再选择壁纸');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.9,
      });
      if (result.canceled || !result.assets[0]) return;

      const asset = result.assets[0];
      if (Platform.OS === 'web') {
        await setPref('localdm.wallpaper.uri', asset.uri);
        setWallpaperUri(asset.uri);
        return;
      }
      const extension =
        asset.fileName?.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase() ??
        asset.uri.match(/\.([a-zA-Z0-9]+)(?:$|\?)/)?.[1]?.toLowerCase() ??
        'jpg';
      const folder = new Directory(Paths.document, 'wallpaper');
      folder.create({ idempotent: true, intermediates: true });
      const destination = new File(folder, `background-${Crypto.randomUUID()}.${extension}`);
      await new File(asset.uri).copy(destination);
      const previousUri = wallpaperUri;
      await setPref('localdm.wallpaper.uri', destination.uri);
      setWallpaperUri(destination.uri);
      if (previousUri) {
        const previous = new File(previousUri);
        try {
          if (previous.exists) previous.delete();
        } catch {
          // The replacement is already saved. Keep an old file if cleanup fails.
        }
      }
    } catch (error) {
      setWallpaperError(`壁纸保存失败：${String(error)}`);
    } finally {
      wallpaperOperation.current = false;
      setWallpaperBusy(false);
    }
  };

  const resetWallpaper = async () => {
    if (!wallpaperUri || wallpaperOperation.current) return;
    wallpaperOperation.current = true;
    setWallpaperError(null);
    setWallpaperBusy(true);
    try {
      if (Platform.OS === 'web') {
        await removePref('localdm.wallpaper.uri');
        setWallpaperUri(null);
        return;
      }
      const previous = new File(wallpaperUri);
      await removePref('localdm.wallpaper.uri');
      setWallpaperUri(null);
      try {
        if (previous.exists) previous.delete();
      } catch {
        // Restoring the default does not depend on removing the old file.
      }
    } catch (error) {
      setWallpaperError(`恢复默认壁纸失败：${String(error)}`);
    } finally {
      wallpaperOperation.current = false;
      setWallpaperBusy(false);
    }
  };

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

  // 沉浸时笔记/草稿保留半透明，书本视图时全隐藏，设置键随 chrome 退场
  const bookViewOpen = app.bookViewOpen;
  const drawerOpen = Boolean(app.readerNotes?.notebookVisible || app.scratchPanelOpen);
  const drawerOpenSV = useSharedValue(drawerOpen ? 1 : 0);
  useEffect(() => {
    drawerOpenSV.value = drawerOpen ? 1 : 0;
  }, [drawerOpen, drawerOpenSV]);

  const drawerShiftTarget =
    drawerOpen && winW >= 960
      ? -Math.round(readerDrawerWidth(winW, app.scratchPanelFraction, app.scratchPanelOpen ? 'draft' : 'note') / 2)
      : 0;
  const drawerShiftX = useSharedValue(drawerShiftTarget);
  useEffect(() => {
    drawerShiftX.value = withTiming(drawerShiftTarget, timing('common.settle420'));
  }, [drawerShiftTarget, drawerShiftX]);

  const winWSV = useSharedValue(winW);
  useEffect(() => {
    winWSV.value = winW;
  }, [winW, winWSV]);
  const [trWidth, setTrWidth] = useState(46);

  const trStyle = useAnimatedStyle(() => ({
    opacity:
      chromeHiddenSV.value === 1
        ? chromeProgress.value
        : drawerOpenSV.value === 1
          ? 1
          : 0.5 + 0.5 * chromeProgress.value,
    right: sidePad + (winWSV.value >= 960 && drawerReserve.value > 0 ? drawerReserve.value + 12 : 0),
  }));

  const settingsBtnStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
  }));

  const bottomChromeStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
    transform: [
      { translateX: drawerShiftX.value },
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
                  <Text style={[styles.chipSub, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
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

      {/* 顶中：主持人正在说小标签 / 准备线索卡横幅（断线已静默融入左上胶囊） */}
      <View
        style={[
          styles.topCenter,
          activeSection === 'manual' || (activeSection === 'cards' && winW < 960)
            ? { top: topPad + 46, alignItems: 'flex-start', paddingLeft: sidePad }
            : { top: topPad },
          activeSection !== 'manual' && activeSection !== 'cards' && winW < 960
            ? { alignItems: 'flex-end', paddingRight: sidePad + trWidth + 12 }
            : null,
        ]}
        pointerEvents="box-none"
      >
        {app.readerCacheBusy && app.cardsToPrepare > 0 && app.cardsPrepared < app.cardsToPrepare ? (
          <GlassSurface borderRadius={16} style={styles.prepBanner}>
            <Text style={{ color: palette.ink2, fontSize: 13 }}>
              正在准备线索卡 {app.cardsPrepared} / {app.cardsToPrepare}
            </Text>
            <View style={[styles.prepTrack, { backgroundColor: palette.line }]}>
              <View
                style={[
                  styles.prepFill,
                  {
                    backgroundColor: palette.brass,
                    width: `${Math.round((app.cardsPrepared / app.cardsToPrepare) * 100)}%`,
                  },
                ]}
              />
            </View>
          </GlassSurface>
        ) : (app.hostSpeaking || app.hostBusy) && !app.immersive ? (
          <GlassSurface borderRadius={18} style={styles.hostPill}>
            <View style={styles.hostInner}>
              <Animated.View
                style={[styles.hostDot, { backgroundColor: palette.brass }, hostDotStyle]}
              />
              <Text style={[styles.hostText, { color: palette.ink2 }]}>
                {app.hostSpeaking ? '主持人正在说' : '主持人在想'}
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

      {/* 右上：手册 / 阅读视图使用 [跳页, 手写批注, 设置]，角色本保留 [笔记, 草稿, 设置]，其余页面显示设置 */}
      <Animated.View
        style={[styles.tr, { top: topPad }, trStyle]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
        onLayout={(e) => {
          const nextW = Math.ceil(e.nativeEvent.layout.width);
          if (nextW > 0 && nextW !== trWidth) setTrWidth(nextW);
        }}
      >
        {!drawerOpen && activeSection === 'manual' ? (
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
        ) : !drawerOpen && activeSection === 'book' ? (
          <>
            <ToolButton
              icon="note"
              label="打开笔记"
              testID="tool-note-btn"
              active={app.readerNotes.notebookVisible}
              onPress={() => toggleDrawerTab(app, 'note')}
            />
            {app.readerPenOpen ? (
              <ToolButton
                icon="pen"
                label="手写批注"
                testID="tool-pen-btn"
                active={app.readerPenOpen}
                onPress={() => app.setReaderPenOpen(!app.readerPenOpen)}
              />
            ) : (
              <ToolButton
                icon="draft"
                label="打开草稿"
                testID="tool-draft-btn"
                active={app.scratchPanelOpen}
                onPress={() => toggleDrawerTab(app, 'draft')}
              />
            )}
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

      {/* 右侧玻璃抽屉：笔记 / 草稿 */}
      <SideDrawer reserve={drawerReserve} />

      {/* 抽屉弹窗：阅读设置 / 环节面板 / 我的座位 */}
      <ReadingSheet
        visible={app.readingSheetOpen}
        wallpaperUri={wallpaperUri}
        wallpaperBusy={wallpaperBusy}
        wallpaperError={wallpaperError}
        onChooseWallpaper={() => void chooseWallpaper()}
        onResetWallpaper={() => void resetWallpaper()}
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
    fontSize: 10,
    opacity: 0.75,
  },
  chipInnerAdmin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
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
    width: 340,
    paddingVertical: 10,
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
});
