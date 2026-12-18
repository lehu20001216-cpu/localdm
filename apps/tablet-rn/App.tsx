import React, { useEffect, useRef, useState } from 'react';
import { AppState as RNAppState, Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AmbientBackdrop } from './src/components/AmbientBackdrop';
import type { TabletApi } from './src/data/api';
import { AppState } from './src/data/appState';
import { friction } from './src/data/friction';
import { ExperienceSampler } from './src/components/ExperienceSampler';
import { AppStateProvider, useAppState } from './src/data/AppStateContext';
import { FIXTURE_WHISPER } from './src/data/fixtures';
import { parsePrivateMessages, type Section, type Stage } from './src/data/models';
import { applyParitySceneQuery } from './src/data/parityShowcase';
import { watchParityDeepLink } from './src/data/parityDeepLink';
import { DownloadScreen } from './src/screens/DownloadScreen';
import { ConnectScreen } from './src/screens/ConnectScreen';
import { RolePickScreen } from './src/screens/RolePickScreen';
import { Shell } from './src/screens/Shell';
import { WaitingScreen } from './src/screens/WaitingScreen';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { V2Screen } from './src/screens/V2Screen';
import { DisconnectConfirmModal } from './src/v2-pages/DisconnectConfirmModal';
import { AdminNoticeBanner } from './src/v2-pages/kitExtra';
import { MiniGameProvider, useMiniGames } from './src/features/minigames/host/MiniGameContext';
import { MiniGameHost } from './src/features/minigames/host/MiniGameHost';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { ensureLocalFonts } from './src/theme/loadFonts';
import { ensureWebFonts } from './src/theme/webFonts';
import { AndroidSystemUi, useAndroidBack } from './src/components/androidSystemUi';
import { COLORS } from './src/theme/design';

ensureWebFonts();
void ensureLocalFonts();

function applyWebQueryShowcase(app: AppState): { forceCameraUnavailable: boolean } {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { forceCameraUnavailable: false };
  }
  const params = new URLSearchParams(window.location.search);
  const parityRes = applyParitySceneQuery(app, params);
  if (parityRes.active) {
    return { forceCameraUnavailable: parityRes.forceCameraUnavailable };
  }
  const stageParam = params.get('stage') as Stage | null;
  if (!stageParam && params.get('demo') !== '1') {
    return { forceCameraUnavailable: false };
  }

  app.loadFixtures();
  app.showDemoMode = true;
  app.serverAddress = '192.168.1.20:5188';
  if (stageParam) app.stage = stageParam;
  const sec = params.get('section');
  if (sec === 'book' || sec === 'cards' || sec === 'manual' || sec === 'talk' || sec === 'whisper') {
    app.section = sec;
  }
  const theme = params.get('theme');
  if (theme === 'light' || theme === 'dark') app.themePref = theme;
  if (params.get('offline') === '1') app.setOnline(false);
  if (params.get('speaking') === '1') app.hostSpeaking = true;
  if (params.get('admin') === '1') app.isAdmin = true;
  if (params.get('admin') === '0') app.isAdmin = false;
  if (params.get('empty') === '1') {
    app.catalog = { ...app.catalog, cards: [] };
    app.cardsToPrepare = 14;
    app.cardsPrepared = 9;
  }
  if (params.get('newcard') === '1') app.hasNewCards = true;
  const sheet = params.get('sheet');
  if (sheet === 'reading') app.readingSheetOpen = true;
  if (sheet === 'phase') app.phaseSheetOpen = true;
  if (sheet === 'role') app.roleSheetOpen = true;
  if (params.get('immersive') === '1') app.immersive = true;

  app.catalog = {
    ...app.catalog,
    devices: [
      { id: 'd1', label: '1号 · 林夕的 iPad', isAdmin: app.isAdmin, isSelf: true, roleName: '沈知微', online: true },
      { id: 'd2', label: '2号 · 陈默的 iPad', isAdmin: false, isSelf: false, roleName: '顾言', online: true },
      { id: 'd3', label: '3号 · 阿木的 iPad', isAdmin: true, isSelf: false, roleName: '陆明', online: true },
      { id: 'd4', label: '4号 · 朵拉的 iPad', isAdmin: true, isSelf: false, roleName: '还没选角色', online: false },
    ],
  };

  if (params.get('lobby') === '1') {
    app.stage = 'waitingStory';
    app.online = true;
    if (params.get('admin') !== '0') app.isAdmin = true;
    const isLobbyEmpty = params.get('empty') === '1';
    app.catalog = {
      ...app.catalog,
      storyState: 'None',
      taskIdentity: {
        sessionId: '',
        generation: 1,
        roleId: null,
        claimEpoch: 0,
        transitionEpoch: 0,
        instanceId: 'demo-lobby',
      },
      devices: [
        { id: 'd1', label: '1号 · 林夕的 iPad', isAdmin: app.isAdmin, isSelf: true, roleName: null, online: true },
        { id: 'd2', label: '2号 · 陈默的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
        { id: 'd3', label: '3号 · 阿木的 iPad', isAdmin: true, isSelf: false, roleName: null, online: true },
        { id: 'd4', label: '4号 · 朵拉的 iPad', isAdmin: false, isSelf: false, roleName: null, online: false },
      ],
    };
    const demoPackages = isLobbyEmpty
      ? []
      : [
          {
            id: 'pkg-rain',
            title: '雨停之前',
            playerCount: 6,
            durationMinutes: 240,
            synopsis: '暴雨封山的老宅里，每个人都有一句不能在天亮前说出口的话。',
            roles: [
              { name: '沈知微', description: '茶庄大小姐', imageUrl: null },
              { name: '顾言', description: '住店画师', imageUrl: null },
              { name: '陆明', description: '老宅管家', imageUrl: null },
              { name: '苏晚', description: '远房表妹', imageUrl: null },
              { name: '周泊', description: '镇上医生', imageUrl: null },
              { name: '温岚', description: '剧社女伶', imageUrl: null },
            ],
          },
          {
            id: 'pkg-night',
            title: '白夜行馆',
            playerCount: 7,
            durationMinutes: 270,
            synopsis: '钟楼停在十一点三刻的那晚，七位客人各自藏起了半封信。',
            roles: [
              { name: '江淮', description: '', imageUrl: null },
              { name: '叶青', description: '', imageUrl: null },
              { name: '程远', description: '', imageUrl: null },
              { name: '何念', description: '', imageUrl: null },
            ],
          },
          {
            id: 'pkg-fog',
            title: '雾港钟声',
            playerCount: 5,
            durationMinutes: 180,
            synopsis: '雾散之后的码头，最后一班渡轮只在汽笛响三声时靠岸。',
            roles: [
              { name: '唐宁', description: '', imageUrl: null },
              { name: '林栖', description: '', imageUrl: null },
              { name: '宋越', description: '', imageUrl: null },
              { name: '许诺', description: '', imageUrl: null },
            ],
          },
        ];
    app.api = {
      base: 'http://192.168.1.20:5188',
      device: 'demo-device',
      secret: 'demo-secret',
      json: async () => ({ ok: true, packages: demoPackages }),
      post: async () => new Response(JSON.stringify({ ok: true, message: '演示操作已执行' }), { status: 200 }),
    } as unknown as TabletApi;
  }

  const downloadMode = params.get('download');
  if (downloadMode === 'running' || downloadMode === 'space' || downloadMode === 'done' || downloadMode === 'offline') {
    app.stage = 'inGame';
    app.myRoleId = 'role-3';
    app.catalog.claimedRoles.add('role-3');
    app.applyDownloadShowcase(downloadMode);
  }

  if (params.get('book') === '1') {
    app.stage = 'inGame';
    app.section = 'book';
    app.downloadSkipped = true;
    app.openedPages = Math.max(1, Number(params.get('opened') ?? 5));
    app.page = Math.max(1, Number(params.get('page') ?? 4));
    app.bookViewOpen = true;
  }

  const pageParam = params.get('page');
  if (pageParam && params.get('book') !== '1') {
    app.page = Math.max(1, Number(pageParam));
  }
  const openedParam = params.get('opened');
  if (openedParam) {
    app.openedPages = Math.max(1, Number(openedParam));
  }

  if (app.stage === 'inGame') {
    app.myRoleId = 'role-3';
    app.catalog.claimedRoles.add('role-3');
    app.whisperMessages = parsePrivateMessages(FIXTURE_WHISPER);
  }
  if (!app.myRoleId && app.section === 'whisper') {
    app.section = 'talk';
  }
  if (typeof window !== 'undefined') {
    (window as unknown as { __tabletShowcase?: AppState }).__tabletShowcase = app;
  }
  return { forceCameraUnavailable: params.get('camoff') === '1' };
}

function MainAppContentContainer({ children }: { children: React.ReactNode }) {
  const { isOpen } = useMiniGames();
  return (
    <View
      testID="main-app-content-container"
      style={styles.root}
      importantForAccessibility={isOpen ? 'no-hide-descendants' : 'auto'}
      pointerEvents={isOpen ? 'none' : 'auto'}
    >
      {children}
    </View>
  );
}

export function RootRouter({ forceCameraUnavailable }: { forceCameraUnavailable: boolean }) {
  const app = useAppState();
  const prevStageRef = useRef<Stage>(app.stage);
  const [cacheWaitTimedOut, setCacheWaitTimedOut] = useState(false);
  const [adminNotice, setAdminNotice] = useState(false);
  const prevIsAdminRef = useRef<boolean>(Boolean(app.isAdmin));
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const isSetupStage =
    app.stage === 'waitingStory' ||
    app.stage === 'preparing' ||
    app.stage === 'pickRole' ||
    app.stage === 'waitingSeats';

  useEffect(() => {
    if (!isSetupStage) setDisconnectConfirmOpen(false);
  }, [isSetupStage]);

  useEffect(() => {
    const wasAdmin = prevIsAdminRef.current;
    prevIsAdminRef.current = Boolean(app.isAdmin);
    if (!app.isAdmin) {
      setAdminNotice(false);
      return;
    }
    if (!wasAdmin) {
      setAdminNotice(true);
      const timer = setTimeout(() => setAdminNotice(false), 3500);
      return () => clearTimeout(timer);
    }
  }, [app.isAdmin]);

  useAndroidBack(0, true, () => {
    if (isSetupStage) {
      setDisconnectConfirmOpen(true);
    } else if (app.stage === 'inGame' && app.section !== 'book') {
      app.select('book');
    }
    // 连接首页和角色本根页不退出应用，避免误触断局。
    return true;
  });

  const shouldWaitCacheIdentity =
    app.stage === 'inGame' &&
    !app.readerCacheAvailable &&
    !app.downloadSkipped &&
    !app.downloadDisabled &&
    app.online &&
    app.api !== null &&
    !app.showDemoMode;

  useEffect(() => {
    if (!shouldWaitCacheIdentity) {
      setCacheWaitTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setCacheWaitTimedOut(true), 4000);
    return () => clearTimeout(timer);
  }, [shouldWaitCacheIdentity]);

  const waitingForCache = shouldWaitCacheIdentity && !cacheWaitTimedOut;
  const showLobby = app.stage === 'waitingStory' && app.online && !!app.api && app.catalog.storyState !== 'Ready';
  const showDownload =
    app.stage === 'inGame' &&
    app.readerCacheAvailable &&
    !app.downloadSkipped &&
    !app.downloadDisabled;
  const inShell = app.stage === 'inGame' && !waitingForCache && !showDownload;
  useEffect(() => {
    // 下载期间仍保留原选角过渡；真正进入书本后，退场清缓存不再重新挂出旧座位图。
    if (app.stage !== 'inGame' || (!waitingForCache && !showDownload)) {
      prevStageRef.current = app.stage;
    }
  }, [app.stage, waitingForCache, showDownload]);

  const palette = useTheme();
  return (
    <MiniGameProvider>
      <View style={[styles.root, { backgroundColor: palette.bg }]}>
        {Platform.OS === 'android' ? <AndroidSystemUi /> : null}
        {Platform.OS !== 'web' && app.stage === 'inGame' && !app.showDemoMode && friction.epoch > 0
          ? <ExperienceSampler epoch={friction.epoch} /> : null}
        <MainAppContentContainer>
          {app.stage !== 'inGame' || showDownload || waitingForCache ? <AmbientBackdrop /> : null}
          {app.stage === 'connect' ? (
            <ConnectScreen forceCameraUnavailable={forceCameraUnavailable} />
          ) : app.stage === 'waitingStory' || app.stage === 'preparing' ? (
            showLobby ? <LobbyScreen adminNotice={adminNotice && app.isAdmin} /> : <WaitingScreen />
          ) : app.stage === 'pickRole' || app.stage === 'waitingSeats' ? (
            <RolePickScreen />
          ) : waitingForCache ? (
            prevStageRef.current === 'pickRole' || prevStageRef.current === 'waitingSeats' ? <RolePickScreen /> : <View style={styles.root} />
          ) : showDownload ? (
            <DownloadScreen />
          ) : (
            <Shell adminNotice={adminNotice && app.isAdmin} />
          )}
          {adminNotice && app.isAdmin && !showLobby && !inShell && !disconnectConfirmOpen && !app.readingSheetOpen && !app.phaseSheetOpen && !app.roleSheetOpen && (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 45 }]}>
              <V2Screen>
                <AdminNoticeBanner visible />
              </V2Screen>
            </View>
          )}
        </MainAppContentContainer>
        <MiniGameHost />
        {disconnectConfirmOpen && isSetupStage && (
          <View style={[StyleSheet.absoluteFill, { zIndex: 64 }]} pointerEvents="box-none">
            <V2Screen>
              <DisconnectConfirmModal
                visible
                onCancel={() => setDisconnectConfirmOpen(false)}
                onConfirm={() => {
                  setDisconnectConfirmOpen(false);
                  void app.disconnect();
                }}
              />
            </V2Screen>
          </View>
        )}
      </View>
    </MiniGameProvider>
  );
}

export default function App() {
  const appRef = useRef<AppState | null>(null);
  if (!appRef.current) {
    appRef.current = new AppState();
  }
  const app = appRef.current;
  const [camOff, setCamOff] = useState(false);
  const [ready, setReady] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);

  useEffect(() => {
    let active = true;
    const { forceCameraUnavailable } = applyWebQueryShowcase(app);
    if (forceCameraUnavailable) setCamOff(true);
    // 原生端入口：只有模拟器构建（EXPO_PUBLIC_PARITY=1）才订阅 `localdm://parity?scene=…`，
    // 走的是 parityShowcase 里同一套数据注入；ipa / 真机构建里 watchParityDeepLink 直接返回空订阅。
    const stopParityLink = watchParityDeepLink(app, (res) => {
      if (res.forceCameraUnavailable) setCamOff(true);
    });

    void (async () => {
      await Promise.all([
        app.showDemoMode ? Promise.resolve() : app.loadLocalPrefs(),
        ensureLocalFonts(),
      ]);
      if (!active) return;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        (window as unknown as { __tabletFontsReady?: boolean }).__tabletFontsReady = true;
      }
      setFontsReady(true);
      setReady(true);
      if (!app.showDemoMode) void app.autoConnect();
    })();

    const sub = RNAppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') void friction.snapshot();
      if (nextState === 'active' && app.api) {
        void app.refreshNow();
      }
    });

    return () => {
      active = false;
      stopParityLink();
      sub.remove();
      app.dispose();
    };
  }, [app]);

  if (!fontsReady || (!ready && !app.showDemoMode)) {
    return (
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.root, { backgroundColor: COLORS.night.bg }]} />
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <AppStateProvider state={app}>
          <ThemeProvider>
            <RootRouter forceCameraUnavailable={camOff} />
          </ThemeProvider>
        </AppStateProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
});
