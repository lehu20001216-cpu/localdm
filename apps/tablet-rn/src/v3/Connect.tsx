import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { LiveStatusRegion, MainRegion, ScreenHeading } from '../v2/kit';
import { Icon, IconButton, Mark, T, Tap, TextTap } from './kit';
import { HEI, SONG, useV3 } from './theme';

export interface ConnectProps {
  /** 取景画面；没有就只留暗色底 */
  camera: React.ReactNode | null;
  /** 相机用不了时写原因，能去系统里开就给按钮 */
  noCamera?: { text: string; onOpen?: () => void };
  /** 正在找上次那台、正在局域网里找 */
  finding?: string;
  onFindAgain?: () => void;
  mode: 'code' | 'address';
  onMode: (mode: 'code' | 'address') => void;
  code: string;
  onCode: (code: string) => void;
  address: string;
  onAddress: (address: string) => void;
  /** 地址是上次连过的那台 */
  remembered?: boolean;
  onConnect: () => void;
  busy?: boolean;
  /** 没连上：一句标题，再说怎么查 */
  error?: { title: string; text: string };
  onSettings: () => void;
}

/** 连接（t01）和连不上（t02）：左边扫码，右边输房间码；连不上时换成地址。 */
export function Connect(p: ConnectProps) {
  const { c, w, h, tall, top, bottom, right } = useV3();
  const s = Math.max(0.6, Math.min(1.2, tall ? Math.min(w / 820, h / 1180) : Math.min(w / 1194, h / 834)));
  const camW = tall ? w : Math.round(w * 0.469), camH = tall ? Math.round(h * 0.4) : h;
  const frame = Math.round(Math.min(300 * s, camW * 0.7, camH * 0.6));
  const keyW = 104 * s, keyH = 76 * s, title = 36 * Math.max(0.8, s);

  // 键盘弹起来时把地址那一行顶上去
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', e => setKeyboard(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  useEffect(() => { if (keyboard) scroll.current?.scrollToEnd({ animated: true }); }, [keyboard]);

  // 接了键盘的平板和网页上，直接敲数字也行
  const latest = useRef(p);
  useEffect(() => { latest.current = p; });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const down = (e: KeyboardEvent) => {
      const { mode, busy, code, onCode } = latest.current;
      if (mode !== 'code' || busy || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (/^\d$/.test(e.key) && code.length < 4) onCode(code + e.key);
      else if (e.key === 'Backspace') onCode(code.slice(0, -1));
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
  const key = (k: string) => {
    if (k === 'del') p.onCode(p.code.slice(0, -1));
    else if (p.code.length < 4) p.onCode(p.code + k);
  };
  const retype = () => { p.onCode(''); p.onMode('code'); };

  const boxes = (
    <View style={{ flexDirection: 'row', gap: 16 * s }}>
      {[0, 1, 2, 3].map(k => (
        <View key={k} style={{ width: 78 * s, height: 104 * s, borderBottomWidth: 4, borderBottomColor: k === p.code.length ? c.fg : c.ln2, justifyContent: 'center' }}>
          <T song bold size={76 * s} style={{ textAlign: 'center', lineHeight: 100 * s }}>{p.code[k] ?? ''}</T>
        </View>
      ))}
    </View>
  );
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }, !tall && { flexDirection: 'row' }]}>
      <View testID="connect-camera" style={[styles.camera, { width: camW, height: camH }]}>
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
          <Defs><RadialGradient id="cam" cx="62%" cy="40%" r="75%"><Stop offset="0" stopColor="#46564e" /><Stop offset=".55" stopColor="#1a2420" /><Stop offset="1" stopColor="#0e1412" /></RadialGradient></Defs>
          <Rect width="100%" height="100%" fill="url(#cam)" />
        </Svg>
        {!!p.camera && <View style={StyleSheet.absoluteFill}>{p.camera}</View>}
        {p.noCamera ? (
          <View testID="connect-no-camera" style={styles.noCam}>
            <T song size={24 * Math.max(0.85, s)} style={styles.onCam}>{p.noCamera.text}</T>
            {p.noCamera.onOpen && <Tap testID="connect-open-settings" accessibilityLabel="去系统设置里打开相机" onPress={p.noCamera.onOpen} style={styles.open}><T bold size={18} style={{ color: '#17201c' }}>去打开</T></Tap>}
          </View>
        ) : (
          <View pointerEvents="none" style={{ alignItems: 'center', gap: 38 * s, marginTop: 72 * s }}>
            {/* 取景框外面压暗一层，框里才是要对准的地方 */}
            <View style={[styles.frame, { width: frame, height: frame }]} />
            <T song size={24 * Math.max(0.8, s)} style={styles.onCam}>对准电脑上的码</T>
          </View>
        )}
        {(!!p.finding || !!p.onFindAgain) && (
          <LiveStatusRegion mode="status" testID="connect-finding" style={[styles.finding, tall ? { top: top + 8 } : { bottom: 26 + bottom }]}>
            {p.finding ? <T size={16} style={styles.onCam2}>{p.finding}</T>
              : <Tap testID="connect-find-again" onPress={p.onFindAgain} style={styles.again}><T size={16} style={styles.onCam2}>自动找一遍</T></Tap>}
          </LiveStatusRegion>
        )}
      </View>

      <View style={{ flex: 1 }}>
        <ScrollView ref={scroll} testID="connect-scroll" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
          contentContainerStyle={[{ flexGrow: 1, paddingBottom: 30 + (keyboard || bottom) }, tall ? { justifyContent: 'center', alignItems: 'center', paddingTop: 30 }
            : { paddingLeft: 80 * s, paddingRight: 40 + right, paddingTop: top + 150 * s }]}>
          <MainRegion testID="connect-panel" style={{ width: Math.min(460 * Math.max(1, s), w - 80, tall ? w : w - camW - 80 * s - 40 - right) }}>
            <LiveStatusRegion mode={p.error ? 'alert' : 'status'} testID="connect-status" style={{ marginBottom: 14 * s, alignItems: 'flex-start' }}>
              {p.error ? <>
                <ScreenHeading level={1} visuallyHidden>{p.error.title}</ScreenHeading>
                <View aria-hidden style={{ marginLeft: -8 }}><Mark size={title}>{p.error.title}</Mark></View>
                <T testID="connect-error" size={18} dim={2} style={{ lineHeight: 31, marginTop: 10 }}>{p.error.text}</T>
              </> : <ScreenHeading level={1} style={{ fontFamily: SONG, fontWeight: '700', fontSize: title, lineHeight: title * 1.4, color: c.fg }}>
                {p.mode === 'address' ? '输电脑的地址' : p.noCamera ? '输房间码' : '或者输房间码'}</ScreenHeading>}
            </LiveStatusRegion>
            {p.mode === 'code' ? <>
              <View testID="connect-code" accessible accessibilityLabel={`4 位房间码，已输入 ${p.code || '空'}`} accessibilityLiveRegion="polite">{boxes}</View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 * s, width: Math.ceil(keyW * 3 + 24 * s) + 1, marginTop: 30 * s }}>
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((k, i) => k ? (
                  <Tap key={i} testID={`connect-key-${k}`} accessibilityLabel={k === 'del' ? '删掉一位' : k} disabled={p.busy} onPress={() => key(k)}
                    style={[styles.key, { width: keyW, height: keyH, backgroundColor: c.sf }]}>
                    {k === 'del' ? <Icon name="del" color={c.fg} /> : <T size={30 * s} style={{ fontWeight: '600' }}>{k}</T>}
                  </Tap>
                ) : <View key={i} style={{ width: keyW }} />)}
              </View>
              <View style={styles.links}><TextTap testID="connect-use-address" label="改用 IP 地址" onPress={() => p.onMode('address')} /></View>
            </> : <>
              {!!p.code && <Tap testID="connect-code" accessibilityLabel={`刚才输的房间码 ${p.code}，点一下重输`} onPress={retype} style={{ alignSelf: 'flex-start' }}>{boxes}</Tap>}
              <View style={[styles.input, { backgroundColor: c.sf, borderColor: c.ln, marginTop: 36 * s }]}>
                <TextInput testID="connect-address" accessibilityLabel="电脑的地址" value={p.address} onChangeText={p.onAddress} onSubmitEditing={p.onConnect} editable={!p.busy}
                  placeholder="192.168.1.20:5188" placeholderTextColor={c.fg3} keyboardType="numbers-and-punctuation" autoCapitalize="none" autoCorrect={false} returnKeyType="go"
                  style={[styles.text, { color: c.fg }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]} />
                <Tap testID="connect-go" accessibilityLabel="连这台" disabled={p.busy || !p.address.trim()} onPress={p.onConnect} style={[styles.go, { backgroundColor: c.btn }]}>
                  <T bold size={17} style={{ color: c.btnf }}>{p.busy ? '正在连' : '连这台'}</T>
                </Tap>
              </View>
              {p.remembered && <T size={16} dim={2} style={{ marginTop: 14 }}>上次连过的电脑，点一下直接试</T>}
              <View style={styles.links}><TextTap testID="connect-use-code" label="重输房间码" onPress={retype} /></View>
            </>}
          </MainRegion>
        </ScrollView>
      </View>
      <View style={{ position: 'absolute', right: right + 20, top: tall ? camH + 12 : top + 16 }}>
        <IconButton testID="connect-settings" icon="set" label="设置" onPress={p.onSettings} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { backgroundColor: '#10171a', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  frame: { borderRadius: 30, borderWidth: 3, borderColor: 'rgba(236,238,230,.85)', boxShadow: '0 0 0 1400px rgba(8,12,10,.45)' },
  noCam: { alignItems: 'center', gap: 26, paddingHorizontal: 44, maxWidth: 460 },
  onCam: { color: '#eceee6', textAlign: 'center', lineHeight: 38 },
  onCam2: { color: 'rgba(236,238,230,.78)' },
  finding: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  open: { height: 56, paddingHorizontal: 32, borderRadius: 16, justifyContent: 'center', backgroundColor: '#eceee6' },
  again: { minHeight: 46, paddingHorizontal: 14, justifyContent: 'center' },
  key: { borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  links: { flexDirection: 'row', marginTop: 14, marginLeft: -10 },
  input: { height: 64, borderRadius: 16, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, gap: 8 },
  text: { flex: 1, minWidth: 0, height: 60, fontFamily: HEI, fontSize: 20 },
  go: { height: 48, paddingHorizontal: 24, borderRadius: 14, justifyContent: 'center' },
});
