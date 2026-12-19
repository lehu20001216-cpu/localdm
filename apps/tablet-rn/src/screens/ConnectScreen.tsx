import { CameraView, useCameraPermissions } from 'expo-camera';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { AppState as NativeApp, Keyboard, Linking, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useAnimatedStyle } from 'react-native-reanimated';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { AppState } from '../data/appState';
import { useAppState } from '../data/AppStateContext';
import { decodeRoomCode, localIp } from '../data/discovery';
import { playSfx } from '../utils/sfx';
import { Capsule, IconButton, TextButton } from '../v2/kit';
import { ConnectView, type ConnectInputMode, type ConnectViewStatus } from '../v2-pages/ConnectView';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

type Segments = [string, string, string, string, string];

export function ConnectScreen({ forceCameraUnavailable = false }: { forceCameraUnavailable?: boolean }) {
  const app = useAppState();
  const controls = useTabletControls();
  const settings = controls.settings.visible;
  const [permission, askPermission, refreshPermission] = useCameraPermissions();
  const requested = useRef(false);
  const web = Platform.OS === 'web';
  const [scan, setScan] = useState(!web);
  const [cameraError, setCameraError] = useState(false);
  const [input, setInput] = useState<ConnectInputMode>('code');
  const [code, setCode] = useState('');
  const [segments, setSegments] = useState<Segments>(['', '', '', '', '']);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const active = useRef(false);
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const { width, height } = useWindowDimensions();
  const keyboard = useKeyboardInset();
  const [androidKeyboard, setAndroidKeyboard] = useState(0);
  const [keyboardUp, setKeyboardUp] = useState(false);

  useEffect(() => {
    active.current = true;
    const show = Keyboard.addListener('keyboardDidShow', e => {
      setKeyboardUp(true);
      if (Platform.OS === 'android') setAndroidKeyboard(e.endCoordinates.height);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => { setKeyboardUp(false); setAndroidKeyboard(0); });
    return () => { active.current = false; show.remove(); hide.remove(); };
  }, []);
  useEffect(() => {
    if (web || forceCameraUnavailable || app.showDemoMode) return;
    if (permission && !permission.granted && permission.canAskAgain && !requested.current) {
      requested.current = true;
      void askPermission().catch(() => setCameraError(true));
    }
    const sub = NativeApp.addEventListener('change', state => {
      if (state === 'active' && refreshPermission) {
        void refreshPermission().then(() => setCameraError(false)).catch(() => setCameraError(true));
      }
    });
    return () => sub.remove();
  }, [web, forceCameraUnavailable, app.showDemoMode, permission, askPermission, refreshPermission]);

  const denied = web || forceCameraUnavailable || cameraError || (permission != null && !permission.granted);
  const cameraLive = !denied && scan && permission?.granted && !app.showDemoMode && !settings && !keyboardUp && !busy;
  const searching = app.discoveryStatus === 'probingSaved' || app.discoveryStatus === 'searching';
  const connected = app.stage !== 'connect' && app.api != null && app.online;
  const status: ConnectViewStatus = connected ? 'connected'
    : error ? 'invalid-code'
    : app.discoveryStatus === 'probingSaved' ? 'probing-saved'
    : searching ? 'searching'
    : denied ? 'no-camera' : 'not-found';

  const connect = async (qr?: string) => {
    if (lock.current || !active.current || settings) return;
    if (app.showDemoMode) {
      setError('演示模式下无需连接主持电脑');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      let target = '';
      if (qr !== undefined) {
        target = AppState.normalizeAddress(qr);
        if (!target) { setError('二维码无效，请扫描主持电脑上的二维码'); return; }
      } else if (input === 'code' && code.length === 4) {
        const ip = await localIp().catch(() => '');
        if (!active.current) return;
        target = decodeRoomCode(code, ip) ?? '';
        if (!target) { setError('房间码无效或未连上 Wi-Fi，请改用 IP 地址'); return; }
      } else if (input === 'code' && code.length > 0) {
        setError('请输入完整的 4 位房间码');
        return;
      } else if (input === 'ip' && segments.some(Boolean)) {
        const parts = segments.slice(0, 4);
        const port = Number(segments[4] || '5188');
        if (parts.some(v => !/^\d{1,3}$/.test(v) || Number(v) > 255) || port < 1 || port > 65535) {
          setError('请检查四段地址和端口');
          return;
        }
        target = AppState.normalizeAddress(parts.map(Number).join('.') + ':' + port);
        if (!target) { setError('地址无效，请检查后重试'); return; }
      } else {
        if (!searching) { playSfx('tap'); lock.current = false; setBusy(false); void app.autoConnect(); }
        return;
      }
      if (!active.current || app.stage !== 'connect') return;
      Keyboard.dismiss();
      playSfx(qr === undefined ? 'done' : 'land');
      await app.connect(target);
    } catch {
      if (active.current) setError('没有连上，请核对地址后重试');
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  };

  const returnToScan = () => {
    Keyboard.dismiss();
    setScan(true);
    setCameraError(false);
    if (!permission?.granted && permission?.canAskAgain) {
      void askPermission().catch(() => setCameraError(true));
    }
  };
  const openSettings = () => {
    if (web) {
      setError('网页端请在浏览器地址栏设置相机权限');
      return;
    }
    void Linking.openSettings().catch(() => setError('请在系统设置里允许相机访问'));
  };
  const [measuredPanel, setMeasuredPanel] = useState<{ top: number; height: number } | null>(null);
  const tall = height > width;
  const stacked = tall || width < 760;
  const scale = Math.max(0.6, Math.min(1.25, tall ? Math.min(width / 834, height / 1194) : Math.min(width / 1194, height / 834)));
  const tbarTop = insets.top + 14;
  const tbarHeight = 52;
  const tbarSafeBottom = tbarTop + tbarHeight + 12;
  const fallbackPanelTop = stacked
    ? Math.max(tbarSafeBottom + Math.round(220 * scale), Math.round(height * 0.48))
    : Math.max(tbarSafeBottom + 40, Math.round(150 * scale + Math.max(0, insets.top - 12)));
  const fallbackPanelHeight = Math.round((stacked ? 380 : 420) * scale);
  const panelTop = measuredPanel ? measuredPanel.top : fallbackPanelTop;
  const panelBottom = panelTop + (measuredPanel ? measuredPanel.height : fallbackPanelHeight);
  const insetBottom = insets.bottom;
  const maxUpwardShift = Math.max(0, panelTop - tbarSafeBottom);
  const panelShift = useAnimatedStyle(() => {
    const blocked = Math.max(keyboard.value, androidKeyboard);
    const overlap = blocked > 0 ? Math.max(0, panelBottom + insetBottom + 12 - (height - blocked)) : 0;
    return { transform: [{ translateY: -Math.min(maxUpwardShift, overlap) }] };
  }, [androidKeyboard, height, insetBottom, keyboard, maxUpwardShift, panelBottom]);

  return (
    <V2Screen>
      <ScrollView testID="connect-scroll" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ minHeight: Math.max(height, panelBottom + insetBottom + 12), flexGrow: 1 }}>
        <ConnectView status={status} busy={busy} connectDisabled={app.showDemoMode} panelShift={panelShift} onPanelLayout={setMeasuredPanel}
          noCamera={denied} webManual={web}
          cameraPreview={cameraLive
            ? <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onMountError={() => setCameraError(true)} onBarcodeScanned={({ data }) => void connect(data)} />
            : <View />}
          inputMode={input} onChangeInputMode={next => { setInput(next); setError(''); }}
          roomCode={code} onChangeRoomCode={value => { setCode(value); setError(''); }}
          ipSegments={segments} onChangeIpSegments={value => { setSegments(value); setError(''); }}
          connectedAddress={connected ? app.serverAddress?.split(':')[0] : undefined}
          errorMessage={error} onConnect={() => void connect()} onOpenSystemSettings={openSettings} />
      </ScrollView>
      <View testID="connect-tbar" style={{ position: 'absolute', top: tbarTop,
        left: Math.max(36, insets.left + 20), right: Math.max(36, insets.right + 20),
        flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        <Capsule>
          {!web && <TextButton testID="connect-mode-scan" label={scan && !denied ? '手动输入' : '扫码'} text={scan && !denied ? '手动输入' : '扫码'}
            style={{ paddingHorizontal: 14 }}
            onPress={() => scan && !denied ? setScan(false) : returnToScan()} />}
          <IconButton icon="set" label="设置" onPress={() => { Keyboard.dismiss(); controls.openSettings(); }} />
        </Capsule>
      </View>
      <ReadingSettingsModal {...controls.settings} />
    </V2Screen>
  );
}
