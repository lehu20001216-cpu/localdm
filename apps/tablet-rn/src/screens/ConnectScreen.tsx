import { CameraView, useCameraPermissions } from 'expo-camera';
import React, { useEffect, useRef, useState } from 'react';
import { AppState as NativeApp, Keyboard, Linking, Platform, StyleSheet } from 'react-native';
import { TabletApi } from '../data/api';
import { AppState } from '../data/appState';
import { useAppState } from '../data/AppStateContext';
import { decodeRoomCode, localIp, probeIdentify } from '../data/discovery';
import { playSfx } from '../utils/sfx';
import { Connect, type ConnectProps } from '../v3/Connect';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

const NO_ROOM = { title: '没有这个房间', text: '码每次开局都会换，看一眼电脑上现在的数字。平板和电脑还要连同一个 Wi-Fi。' };
const NO_WIFI = { title: '先连上 Wi-Fi', text: '平板要和电脑连同一个 Wi-Fi，房间码才认得出电脑。连好再输一遍，或者直接输电脑的地址。' };
const BAD_QR = { title: '这不是开局的码', text: '扫电脑上「平板入口」里的那个码。' };
const BAD_ADDRESS = { title: '地址不对', text: '照着电脑上写的输，像 192.168.1.20:5188 这样。' };
const NO_HOST = {
  title: '这个地址连不上',
  text: Platform.OS === 'ios' ? '电脑上的主持程序要开着，两边连同一个 Wi-Fi。还不行就去 iPad 设置里打开「本地网络」权限。' : '电脑上的主持程序要开着，两边连同一个 Wi-Fi。',
};

/** 手输的地址。写成四段数字的要真是 IP，端口不写就用默认的。 */
export function typedAddress(raw: string): string {
  const target = AppState.normalizeAddress(raw.replace(/\s+/g, ''));
  const host = raw.replace(/\s+/g, '').replace(/：/g, ':').replace(/。/g, '.').replace(/^https?:\/\//, '').split(/[:/]/)[0]!;
  // 浏览器和系统会把 192.168.1 补成 192.168.0.1，少输一段时不能连到别处去
  if (/^[\d.]+$/.test(host) && (host.split('.').length !== 4 || host.split('.').some(v => !/^\d{1,3}$/.test(v) || Number(v) > 255))) return '';
  return target;
}

export function ConnectScreen({ forceCameraUnavailable = false }: { forceCameraUnavailable?: boolean }) {
  const app = useAppState();
  const controls = useTabletControls();
  const settings = controls.settings.visible;
  const [permission, askPermission, refreshPermission] = useCameraPermissions();
  const requested = useRef(false);
  const web = Platform.OS === 'web';
  const [cameraError, setCameraError] = useState(false);
  const [mode, setMode] = useState<ConnectProps['mode']>('code');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [saved, setSaved] = useState('');
  const [error, setError] = useState<ConnectProps['error']>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const active = useRef(false);
  const [keyboardUp, setKeyboardUp] = useState(false);

  useEffect(() => {
    active.current = true;
    // 自动找电脑时会把连不上的旧地址清掉，所以一进来就先记住
    void TabletApi.savedAddress().then(value => {
      if (!active.current || !value) return;
      setSaved(value);
      setAddress(old => old || value);
    }).catch(() => {});
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));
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

  const refused = permission != null && !permission.granted;
  const noCamera: ConnectProps['noCamera'] = web ? { text: '网页里扫不了码，输房间码或地址' }
    : forceCameraUnavailable || cameraError ? { text: '相机打不开，输房间码也行' }
    : refused ? { text: '没有相机权限，扫不了码', onOpen: () => {
      if (permission.canAskAgain) void askPermission().catch(() => setCameraError(true));
      else void Linking.openSettings().catch(() => setCameraError(true));
    } } : undefined;
  const live = !noCamera && permission?.granted && !app.showDemoMode && !settings && !keyboardUp && !busy;

  const fail = (reason: ConnectProps['error'], next = mode) => { setError(reason); setMode(next); };
  const connect = async (from: { qr: string } | { code: string } | { address: string }) => {
    if (lock.current || !active.current || settings || app.showDemoMode) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    const alive = () => active.current && app.stage === 'connect';
    try {
      let target: string, hostId: string | null = null;
      if ('qr' in from) {
        target = AppState.normalizeAddress(from.qr);
        if (!target) { fail(BAD_QR); return; }
      } else {
        if ('code' in from) {
          // 网页是电脑发来的，页面地址就在同一个网段
          const ip = web ? window.location.hostname : await localIp().catch(() => '');
          if (!alive()) return;
          target = decodeRoomCode(from.code, ip) ?? '';
          // 码本身合格还算不出地址，就是平板没连上局域网
          if (!target) { fail(decodeRoomCode(from.code, '192.168.1.1') ? NO_WIFI : NO_ROOM, 'address'); return; }
        } else {
          target = typedAddress(from.address);
          if (!target) { fail(BAD_ADDRESS); return; }
        }
        // 先问一声那台电脑在不在，不在就留在这一页说清楚，不带人进一个连不上的房间
        const info = await probeIdentify(target);
        if (!alive()) return;
        if (!info) { fail('code' in from ? NO_ROOM : NO_HOST, 'address'); return; }
        hostId = info.hostId;
      }
      if (!alive()) return;
      Keyboard.dismiss();
      playSfx('qr' in from ? 'land' : 'done');
      await app.connect(target, hostId);
    } catch {
      if (active.current) fail(NO_HOST);
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  };

  const searching = app.discoveryStatus === 'probingSaved' || app.discoveryStatus === 'searching';
  return (
    <V2Screen>
      <Connect noCamera={noCamera} mode={mode} onMode={next => { setMode(next); setError(undefined); }}
        camera={live ? <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onMountError={() => setCameraError(true)} onBarcodeScanned={({ data }) => void connect({ qr: data })} /> : null}
        finding={app.showDemoMode ? '演示模式，不用连电脑' : busy ? '正在连' : app.discoveryStatus === 'probingSaved' ? '正在找上次那台电脑' : searching ? '正在同一个 Wi-Fi 里找电脑' : undefined}
        onFindAgain={() => { playSfx('tap'); setError(undefined); void app.autoConnect(); }}
        code={code} onCode={value => { playSfx('tap'); setCode(value); setError(undefined); if (value.length === 4) void connect({ code: value }); }}
        address={address} onAddress={value => { setAddress(value); setError(undefined); }} remembered={!!saved && address === saved}
        onConnect={() => void connect({ address })} busy={busy} error={error}
        onSettings={() => { Keyboard.dismiss(); controls.openSettings(); }} />
      <ReadingSettingsModal {...controls.settings} />
    </V2Screen>
  );
}
