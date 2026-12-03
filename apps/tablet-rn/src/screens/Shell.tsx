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
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AmbientBackdrop } from '../components/AmbientBackdrop';
import { AppIcon, type IconName } from '../components/AppIcon';
import { DevicesPopover } from '../components/DevicesPopover';
import { GlassSurface } from '../components/GlassSurface';
import { PhaseSheet } from '../components/PhaseSheet';
import { ReadingSheet } from '../components/ReadingSheet';
import { RoleSheet } from '../components/RoleSheet';
import { SideDrawer, toggleDrawerTab, setDrawerTab } from '../components/SideDrawer';
import { useAndroidBack } from '../components/androidSystemUi';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardImageSource, pageImageSource } from '../data/pageImages';
import { getPref, removePref, setPref } from '../data/storage';
import type { Section } from '../data/models';
import { CardsScreen } from '../screens/CardsScreen';
import { ReaderScreen } from '../screens/ReaderScreen';
import { TalkScreen, type TalkDraftState } from '../screens/TalkScreen';
import { WhisperScreen, type WhisperDraftState } from '../screens/WhisperScreen';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';
import { getPhaseProgress } from '../utils/phaseGroups';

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
    talk: { text: '', attachedCardId: null, voiceInsertion: null, pendingVoice: null },
    whisper: { text: '', attachedCardId: null },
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
  const [savedConversationDrafts, setSavedConversationDrafts] = useState<ConversationDrafts>(
    () => emptyConversationDrafts(conversationIdentity),
  );
  const conversationDrafts = savedConversationDrafts.identity === conversationIdentity
    ? savedConversationDrafts
    : emptyConversationDrafts(conversationIdentity);
  useEffect(() => {
    setSavedConversationDrafts((previous) => previous.identity === conversationIdentity
      ? previous
      : emptyConversationDrafts(conversationIdentity));
  }, [conversationIdentity]);
  const updateTalkDraft: React.Dispatch<React.SetStateAction<TalkDraftState>> = useCallback((action) => {
    setSavedConversationDrafts((previous) => {
      const current = previous.identity === conversationIdentity
        ? previous
        : emptyConversationDrafts(conversationIdentity);
      return {
        ...current,
        talk: typeof action === 'function' ? action(current.talk) : action,
      };
    });
  }, [conversationIdentity]);
  const updateWhisperDraft: React.Dispatch<React.SetStateAction<WhisperDraftState>> = useCallback((action) => {
    setSavedConversationDrafts((previous) => {
      const current = previous.identity === conversationIdentity
        ? previous
        : emptyConversationDrafts(conversationIdentity);
      return {
        ...current,
        whisper: typeof action === 'function' ? action(current.whisper) : action,
      };
    });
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
  const wallpaperOperation = useRef(false);
  const insets = useSafeAreaInsets();
  // 状态栏图标高度；设备没给安全区时也留 24
  const topPad = insets.top > 0 ? insets.top : 24;
  // 抽屉占用的右侧宽度，顶部工具栏据此让位
  const drawerReserve = useSharedValue(0);

  useEffect(() => {
    let active = true;
    void getPref('localdm.wallpaper.uri').then((uri) => {
      if (!active || !uri) return;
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
        return resolveImageSource(cardImageSource(app, firstCard.cardId, 'front'));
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

  // 顶栏/底栏全屏退场动画（motion.html lines 18-19；桌面摊开书本时全数隐去）
  const chromeHidden = app.immersive || app.bookViewOpen;
  const chromeProgress = useSharedValue(1);
  useEffect(() => {
    chromeProgress.value = withTiming(chromeHidden ? 0 : 1, {
      duration: 360,
      easing: MOTION.easeIos,
    });
  }, [chromeHidden, chromeProgress]);

  const topChromeStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
    transform: [{ translateY: (1 - chromeProgress.value) * -28 }],
  }));

  // 沉浸时笔记/草稿保留半透明，书本视图时全隐藏，设置键随 chrome 退场
  const bookViewOpen = app.bookViewOpen;
  const trStyle = useAnimatedStyle(() => ({
    opacity: bookViewOpen ? chromeProgress.value : 0.5 + 0.5 * chromeProgress.value,
    right: 20 + (drawerReserve.value > 0 ? drawerReserve.value + 12 : 0),
  }));

  const settingsBtnStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
  }));

  const bottomChromeStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
    transform: [{ translateY: (1 - chromeProgress.value) * 44 }],
  }));

  // 页面切换淡入 + 轻缩放（motion.html lines 20-21）
  const viewOpacity = useSharedValue(1);
  const viewScale = useSharedValue(1);
  useEffect(() => {
    viewOpacity.value = 0.2;
    viewScale.value = 0.975;
    viewOpacity.value = withTiming(1, { duration: 280, easing: MOTION.easeIos });
    viewScale.value = withTiming(1, { duration: 340, easing: MOTION.easeIos });
  }, [app.section, viewOpacity, viewScale]);

  const bodyAnimStyle = useAnimatedStyle(() => ({
    opacity: viewOpacity.value,
    transform: [{ scale: viewScale.value }],
  }));

  // 主持人正在说脉冲圆点
  const hostPulse = useSharedValue(1);
  useEffect(() => {
    if (app.hostSpeaking || app.hostBusy) {
      hostPulse.value = withRepeat(
        withTiming(0.35, { duration: 650, easing: Easing.inOut(Easing.ease) }),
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

  return (
    <View style={styles.root}>
      <AmbientBackdrop ambientSource={ambientSrc} wallpaperUri={wallpaperUri} />

      {/* 主内容舞台 */}
      <Animated.View style={[styles.stage, bodyAnimStyle]}>
        {app.readerAuthorizationPending && activeSection !== 'talk' && activeSection !== 'whisper' ? (
          <View style={styles.pendingWrap}>
            <Text style={{ color: palette.ink2, fontSize: 16 }}>
              正在重新确认阅读授权，暂不可读取。
            </Text>
          </View>
        ) : activeSection === 'book' ? (
          <ReaderScreen mode="role" />
        ) : activeSection === 'manual' ? (
          <ReaderScreen mode="manual" />
        ) : activeSection === 'cards' ? (
          <CardsScreen />
        ) : activeSection === 'whisper' ? (
          <WhisperScreen
            draftState={conversationDrafts.whisper}
            onDraftStateChange={updateWhisperDraft}
          />
        ) : (
          <TalkScreen
            draftState={conversationDrafts.talk}
            onDraftStateChange={updateTalkDraft}
          />
        )}
      </Animated.View>

      {/* 左上：座位 + 环节 */}
      <Animated.View
        style={[styles.tl, { top: topPad + 16 }, topChromeStyle]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
      >
        <Pressable onPress={() => { app.roleSheetOpen = true; app.notify(); }}>
          <GlassSurface borderRadius={18} style={styles.chip}>
            <View style={styles.chipInnerSeat}>
              <View style={[styles.seatBadge, { backgroundColor: palette.brass }]}>
                <Text style={[styles.seatNum, { color: palette.on }]}>{roleNum}</Text>
              </View>
              <Text style={[styles.chipText, { color: palette.ink2 }]}>{roleName}</Text>
            </View>
          </GlassSurface>
        </Pressable>

        {app.isAdmin ? (
          <Pressable
            onPress={() => setDevicesOpen((v) => !v)}
            accessibilityLabel="管理平板权限"
          >
            <GlassSurface
              borderRadius={18}
              style={[
                styles.chip,
                {
                  borderColor:
                    app.night === 'off'
                      ? 'rgba(142, 43, 51, 0.55)'
                      : 'rgba(217, 178, 111, 0.55)',
                },
              ]}
            >
              <View style={styles.chipInnerAdmin}>
                <Text style={[styles.chipAdminText, { color: palette.brass }]}>管理员</Text>
              </View>
            </GlassSurface>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: app.phaseSheetOpen }}
          onPress={() => { app.phaseSheetOpen = true; app.notify(); }}
        >
          <GlassSurface borderRadius={18} style={styles.chip}>
            <View style={styles.chipInnerPhase}>
              <Text style={[styles.chipText, { color: palette.ink2 }]}>
                {app.ui.phaseTitle}
              </Text>
              <Text style={[styles.chipSub, { color: palette.ink3 }]}>
                {app.ui.phaseIndex} / {app.ui.phaseCount}
              </Text>
            </View>
            <View style={[styles.phaseRail, { backgroundColor: palette.line }]} pointerEvents="none">
              <View
                style={[
                  styles.phaseRailFill,
                  {
                    width: `${100 * getPhaseProgress(app.ui.phaseIndex, app.ui.phaseCount)}%`,
                    backgroundColor: palette.brass,
                  },
                ]}
              />
            </View>
          </GlassSurface>
        </Pressable>
      </Animated.View>

      {/* 顶中：主持人正在说小标签 / 断线横幅 / 准备线索卡横幅 */}
      <View style={[styles.topCenter, { top: topPad + 16 }]} pointerEvents="box-none">
        {!app.online ? (
          <View style={styles.offlineBanner}>
            <AppIcon name="off" size={16} color="#FFF" />
            <Text style={styles.offlineText}>
              正在重连，只能读已下载的内容
            </Text>
            <Pressable
              onPress={() => void app.refreshNow()}
              style={styles.offlineBtn}
            >
              <Text style={styles.offlineBtnText}>重试</Text>
            </Pressable>
            <Pressable
              onPress={() => void app.disconnect()}
              style={styles.offlineBtn}
            >
              <Text style={styles.offlineBtnText}>重新扫码</Text>
            </Pressable>
          </View>
        ) : app.readerCacheBusy && app.cardsToPrepare > 0 && app.cardsPrepared < app.cardsToPrepare ? (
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

      {/* 右上：笔记 / 草稿 / 设置 */}
      <Animated.View
        style={[styles.tr, { top: topPad + 16 }, trStyle]}
        pointerEvents={app.bookViewOpen ? 'none' : 'box-none'}
      >
        <ToolButton
          icon="note"
          label="打开笔记"
          active={app.readerNotes.notebookVisible}
          onPress={() => toggleDrawerTab(app, 'note')}
        />
        <ToolButton
          icon="draft"
          label="打开草稿"
          active={app.scratchPanelOpen}
          onPress={() => toggleDrawerTab(app, 'draft')}
        />
        <Animated.View
          style={settingsBtnStyle}
          pointerEvents={chromeHidden ? 'none' : 'auto'}
        >
          <ToolButton
            icon="set"
            label="打开设置"
            onPress={() => {
              app.readingSheetOpen = true;
              app.notify();
            }}
          />
        </Animated.View>
      </Animated.View>

      {/* 底部液态玻璃胶囊导航 */}
      <Animated.View
        style={[styles.capWrap, bottomChromeStyle]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
      >
        <BottomCapsule
          tabs={tabs}
          active={activeSection}
          hasNewCards={app.hasNewCards}
          unreadTalk={app.unreadTalk}
          unreadWhisper={app.unreadWhisper}
          onSelect={(s) => {
            if (Platform.OS !== 'web') void Haptics.selectionAsync();
            app.select(s);
          }}
        />
      </Animated.View>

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
        onClose={() => {
          app.phaseSheetOpen = false;
          app.notify();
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
        topOffset={topPad + 60}
      />

    </View>
  );
}

function ToolButton({
  icon,
  label,
  active = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  const palette = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
    >
      <GlassSurface
        borderRadius={18}
        tintColor={active ? palette.brass : undefined}
        style={styles.toolBtn}
      >
        <AppIcon
          name={icon}
          size={16}
          color={active ? palette.on : palette.ink2}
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
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const indX = useSharedValue(0);
  const indW = useSharedValue(0);

  const curLayout = layouts[active];
  useEffect(() => {
    if (!curLayout) return;
    indX.value = withSpring(curLayout.x, MOTION.bounceSpring);
    indW.value = withSpring(curLayout.w, MOTION.bounceSpring);
  }, [curLayout?.x, curLayout?.w]);

  const indicatorAnim = useAnimatedStyle(() => ({
    transform: [{ translateX: indX.value }],
    width: indW.value,
  }));

  const onTabLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setLayouts((prev) => {
      const existing = prev[key];
      if (existing && existing.x === x && existing.w === width) return prev;
      return { ...prev, [key]: { x, w: width } };
    });
  };

  return (
    <GlassSurface borderRadius={31} style={styles.capsule}>
      <View style={styles.capRow}>
        {curLayout ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.capIndicator,
              {
                backgroundColor: palette.brass,
                shadowColor: palette.brass,
              },
              indicatorAnim,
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
              onLayout={onTabLayout(tab.key)}
              onPress={() => onSelect(tab.key)}
              style={styles.capItem}
            >
              <AppIcon
                name={tab.icon}
                size={18}
                color={on ? palette.on : palette.ink2}
              />
              <Text
                style={[
                  styles.capLabel,
                  {
                    color: on ? palette.on : palette.ink2,
                    fontWeight: on ? '600' : '400',
                  },
                ]}
              >
                {tab.label}
              </Text>
              {showCardDot || showTalkDot || showWhisperDot ? (
                <View style={[styles.badgeDot, { backgroundColor: palette.brass }]} />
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
    left: 20,
    flexDirection: 'row',
    gap: 8,
    zIndex: 12,
  },
  chip: {
    height: 36,
    justifyContent: 'center',
  },
  chipInnerSeat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 4,
    paddingRight: 14,
  },
  seatBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatNum: {
    fontSize: 14,
    fontWeight: '600',
  },
  chipInnerPhase: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  phaseRail: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 2,
    height: 2,
    borderRadius: 2,
    overflow: 'hidden',
  },
  phaseRailFill: {
    height: '100%',
    borderRadius: 2,
  },
  chipInnerAdmin: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  chipAdminText: {
    fontSize: 13,
    fontWeight: '600',
  },
  chipText: {
    fontSize: 13,
  },
  chipSub: {
    fontSize: 12,
  },
  topCenter: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 14,
  },
  hostPill: {
    height: 36,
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
  offlineBanner: {
    height: 44,
    borderRadius: 22,
    backgroundColor: '#B8462F',
    paddingLeft: 16,
    paddingRight: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  offlineText: {
    color: '#FFF',
    fontSize: 14,
  },
  offlineBtn: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
  },
  offlineBtnText: {
    color: '#FFF',
    fontSize: 13,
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
    right: 20,
    flexDirection: 'row',
    gap: 8,
    zIndex: 12,
  },
  toolBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capWrap: {
    position: 'absolute',
    bottom: 18,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 12,
  },
  capsule: {
    height: 62,
    justifyContent: 'center',
    paddingHorizontal: 7,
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
    height: 44,
    borderRadius: 22,
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  capItem: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 1,
    position: 'relative',
  },
  capLabel: {
    fontSize: 14,
  },
  badgeDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 4,
  },
});
