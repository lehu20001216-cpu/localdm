import React, { useEffect, useRef, useState } from 'react';
import { AppState as RNAppState, Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AmbientBackdrop } from './src/components/AmbientBackdrop';
import { AppState } from './src/data/appState';
import { AppStateProvider, useAppState } from './src/data/AppStateContext';
import type { Section, Stage } from './src/data/models';
import { DownloadScreen } from './src/screens/DownloadScreen';
import { ConnectScreen } from './src/screens/ConnectScreen';
import { RolePickScreen } from './src/screens/RolePickScreen';
import { Shell } from './src/screens/Shell';
import { WaitingScreen } from './src/screens/WaitingScreen';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { ThemeProvider } from './src/theme/ThemeContext';
import { AndroidSystemUi, useAndroidBack } from './src/components/androidSystemUi';

function applyWebQueryShowcase(app: AppState): { forceCameraUnavailable: boolean } {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { forceCameraUnavailable: false };
  }
  const params = new URLSearchParams(window.location.search);
  const stageParam = params.get('stage') as Stage | null;
  if (!stageParam && params.get('demo') !== '1') {
    return { forceCameraUnavailable: false };
  }

  app.loadFixtures();
  app.showDemoMode = true;
  app.serverAddress = '192.168.1.20:5188';
  if (stageParam) app.stage = stageParam;
  const sec = params.get('section') as Section | null;
  if (sec) app.section = sec;
  const theme = params.get('theme');
  if (theme === 'light' || theme === 'dark') app.themePref = theme;
  if (params.get('offline') === '1') app.setOnline(false);
  if (params.get('speaking') === '1') app.hostSpeaking = true;
  if (params.get('admin') === '1') app.isAdmin = true;
  if (params.get('scratch') === '1') app.scratchPanelOpen = true;
  if (params.get('notebook') === '1') {
    void app.bindReaderNotes().then(() => {
      app.readerNotes.addText('时间线核对：八点半之前他还在廊下。', 2);
      app.readerNotes.setNotebookVisible(true);
    });
  }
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

  if (app.stage === 'inGame') {
    app.myRoleId = 'role-3';
    app.catalog.claimedRoles.add('role-3');
  }
  return { forceCameraUnavailable: params.get('camoff') === '1' };
}

function RootRouter({ forceCameraUnavailable }: { forceCameraUnavailable: boolean }) {
  const app = useAppState();
  useAndroidBack(0, true, () => {
    if (app.stage === 'waitingStory' || app.stage === 'preparing' || app.stage === 'pickRole') {
      void app.disconnect();
    } else if (app.stage === 'inGame' && app.section !== 'book') {
      app.select('book');
    }
    // 连接首页和角色本根页不退出应用，避免误触断局。
    return true;
  });

  return (
    <View style={styles.root}>
      {Platform.OS === 'android' ? <AndroidSystemUi /> : null}
      {app.stage !== 'inGame' ? <AmbientBackdrop /> : null}
      {app.stage === 'connect' ? (
        <ConnectScreen forceCameraUnavailable={forceCameraUnavailable} />
      ) : app.stage === 'waitingStory' || app.stage === 'preparing' ? (
        app.stage === 'waitingStory' && app.online && app.api ? <LobbyScreen /> : <WaitingScreen />
      ) : app.stage === 'pickRole' ? (
        <RolePickScreen />
      ) : app.readerCacheAvailable && !app.downloadSkipped && !app.downloadDisabled ? (
        <DownloadScreen />
      ) : (
        <Shell />
      )}
    </View>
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

  useEffect(() => {
    let active = true;
    const { forceCameraUnavailable } = applyWebQueryShowcase(app);
    if (forceCameraUnavailable) setCamOff(true);

    void (async () => {
      await app.loadLocalPrefs();
      if (!active) return;
      setReady(true);
      if (!app.showDemoMode) void app.autoConnect();
    })();

    const sub = RNAppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && app.api) {
        void app.refreshNow();
      }
    });

    return () => {
      active = false;
      sub.remove();
      app.dispose();
    };
  }, [app]);

  if (!ready && !app.showDemoMode) {
    return (
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.root, { backgroundColor: '#1B0A0E' }]} />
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
  },
});
