import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { APP_MOTION } from '../theme/appMotion';
import { Glow, MainRegion, ScreenHeading, TextButton, Toast, V2CodeInput } from '../v2/kit';
import { MOTION } from '../v2/motion';
import { COVER, SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { ExtraIcon } from './icons';
import { AdminNoticeBanner, V2RoundButton } from './kitExtra';

export type ConnectViewStatus =
  | 'probing-saved'
  | 'searching'
  | 'not-found'
  | 'connected'
  | 'invalid-code'
  | 'no-camera';

export type ConnectInputMode = 'code' | 'ip';

export interface ConnectViewProps {
  status: ConnectViewStatus;
  inputMode?: ConnectInputMode;
  onChangeInputMode?: (mode: ConnectInputMode) => void;
  roomCode?: string;
  onChangeRoomCode?: (code: string) => void;
  ipSegments?: readonly [string, string, string, string, string];
  onChangeIpSegments?: (segments: [string, string, string, string, string]) => void;
  connectedAddress?: string;
  errorMessage?: string | null;
  cameraPreview?: React.ReactNode;
  useAppBackground?: boolean;
  webManual?: boolean;
  noCamera?: boolean;
  busy?: boolean;
  connectDisabled?: boolean;
  panelShift?: React.ComponentProps<typeof Animated.View>['style'];
  onPanelLayout?: (layout: { top: number; height: number }) => void;
  onConnect?: () => void;
  onOpenSystemSettings?: () => void;
  adminNotice?: boolean;
  tip?: string | null;
  onDismissTip?: () => void;
}

const DEFAULT_IP: [string, string, string, string, string] = ['', '', '', '', '5188'];
const IP_LABELS = ['地址第一段', '地址第二段', '地址第三段', '地址第四段', '端口'] as const;
const IP_SEPS = ['.', '.', '.', ':', ''] as const;
const IP_MAX = [3, 3, 3, 3, 5] as const;

const QR_CELLS_PATH = (() => {
  let out = '';
  let r = 7;
  const n = 25;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      r = (r * 1103515245 + 12345) % 2147483648;
      if ((x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16)) continue;
      if (r > 1.05e9) out += `M${x} ${y}h1v1h-1z`;
    }
  }
  return out;
})();

function finderPath(x: number, y: number): string {
  return `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`;
}

function SampleQrCard({ size }: { size: number }) {
  return (
    <View
      style={[
        styles.qrBox,
        {
          width: size,
          height: size,
          padding: Math.round(size * 0.07),
          borderRadius: Math.round(size * 0.06),
          backgroundColor: COVER.ink,
          transform: [{ rotate: '-4deg' }],
        },
      ]}
    >
      <Svg width="100%" height="100%" viewBox="0 0 25 25" fill={COVER.lo}>
        <Path d={finderPath(0, 0)} fillRule="evenodd" />
        <Path d={finderPath(18, 0)} fillRule="evenodd" />
        <Path d={finderPath(0, 18)} fillRule="evenodd" />
        <Path d={QR_CELLS_PATH} />
      </Svg>
    </View>
  );
}

function statusCaption(status: ConnectViewStatus, connectedAddress?: string): string {
  switch (status) {
    case 'probing-saved':
      return '正在找上次连过的电脑';
    case 'searching':
      return '正在局域网里找主持电脑';
    case 'connected':
      return connectedAddress ? `已连上 ${connectedAddress}` : '已连上主持电脑';
    case 'invalid-code':
      return '';
    case 'not-found':
    case 'no-camera':
      return '没找到，扫电脑上的二维码或输入房间码';
  }
}

/** 第 7 页：连接主持电脑（对应设计稿 connect 与 ConnectScreen.tsx）。 */
export function ConnectView(p: ConnectViewProps) {
  const { c, w, h, s, tall, dt, db, dl, dr, reduced } = useV2();

  const [localMode, setLocalMode] = useState<ConnectInputMode>(p.inputMode ?? 'code');
  const [localCode, setLocalCode] = useState(p.roomCode ?? '');
  const [localIp, setLocalIp] = useState<[string, string, string, string, string]>(
    p.ipSegments ? [...p.ipSegments] : [...DEFAULT_IP],
  );
  const [focusedIpIdx, setFocusedIpIdx] = useState<number | null>(null);

  const codeInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const ipRefs = useRef<Array<React.ComponentRef<typeof TextInput> | null>>([null, null, null, null, null]);

  const inputMode = p.inputMode ?? localMode;
  const roomCode = p.roomCode ?? localCode;
  const ipSegs = p.ipSegments ?? localIp;

  const setInputMode = (next: ConnectInputMode) => {
    if (p.inputMode === undefined) setLocalMode(next);
    p.onChangeInputMode?.(next);
  };

  const setRoomCode = (next: string) => {
    const clean = next.replace(/\D/g, '').slice(0, 4);
    if (p.roomCode === undefined) setLocalCode(clean);
    p.onChangeRoomCode?.(clean);
  };

  const updateIpSegs = (next: [string, string, string, string, string]) => {
    if (p.ipSegments === undefined) setLocalIp(next);
    p.onChangeIpSegments?.(next);
  };

  const handleIpChange = (idx: number, raw: string) => {
    if (idx === 0 && /[.。:：]/.test(raw)) {
      const cleaned = raw.trim().replace(/[。：]/g, m => (m === '。' ? '.' : ':'));
      const [hostPart, portPart] = cleaned.replace(/^https?:\/\//i, '').replace(/\/$/, '').split(':');
      const parts = (hostPart ?? '').split('.');
      if (parts.length === 4 && parts.every(v => /^\d{1,3}$/.test(v)) && (!portPart || /^\d{1,5}$/.test(portPart))) {
        updateIpSegs([
          parts[0]!.slice(0, 3),
          parts[1]!.slice(0, 3),
          parts[2]!.slice(0, 3),
          parts[3]!.slice(0, 3),
          portPart || '5188',
        ]);
        return;
      }
    }
    const digits = raw.replace(/\D/g, '').slice(0, IP_MAX[idx]);
    const copy: [string, string, string, string, string] = [...ipSegs];
    copy[idx] = digits;
    updateIpSegs(copy);
    if (idx < 4 && digits.length === 3) {
      ipRefs.current[idx + 1]?.focus?.();
    }
  };

  const isBusy = p.status === 'probing-saved' || p.status === 'searching';
  const isLocked = p.status === 'connected';
  const noCamera = p.noCamera || p.status === 'no-camera';
  const searchDisabled = isBusy && inputMode === 'code' && roomCode.length < 4;
  const resolvedError =
    p.errorMessage !== undefined
      ? p.errorMessage
      : p.status === 'invalid-code'
        ? '房间码无效或未连上 Wi-Fi，请改用 IP 地址'
        : null;

  // 扫光与光标闪烁动效
  const beamY = useSharedValue(0);
  const caretOp = useSharedValue(1);

  useEffect(() => {
    if (reduced || isLocked || noCamera) {
      beamY.value = 0;
      return;
    }
    beamY.value = 0;
    beamY.value = withRepeat(withTiming(1, { ...MOTION.float }), -1, true);
  }, [reduced, isLocked, noCamera, beamY]);

  useEffect(() => {
    if (reduced) {
      caretOp.value = 1;
      return;
    }
    caretOp.value = 1;
    caretOp.value = withRepeat(withTiming(0.15, { ...APP_MOTION.ringEnter }), -1, true);
  }, [reduced, caretOp]);

  const stacked = tall || w < 760;
  const horizontalPad = Math.max(16, Math.round((stacked ? 20 : 48) * s));
  const availW = Math.max(240, w - dl - dr - horizontalPad * 2);
  const vfSize = stacked
    ? Math.min(Math.round(500 * s), Math.max(180, Math.floor(Math.min(availW, h * 0.38))))
    : Math.min(Math.round(500 * s), Math.max(220, Math.floor(Math.min(availW * 0.44, h - 140 - dt - db))));
  const vfScale = vfSize / 500;
  const vfInset = Math.round(110 * vfScale);
  const beamTravel = Math.round(230 * vfScale);

  const beamStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -beamTravel + beamY.value * beamTravel }],
  }));

  const caretStyle = useAnimatedStyle(() => ({
    opacity: caretOp.value,
  }));

  const layoutGap = Math.round((stacked ? 24 : 48) * s);
  const panelAvailW = stacked
    ? Math.min(540, availW)
    : Math.max(260, Math.min(520, availW - vfSize - layoutGap));
  const codeSlotGap = Math.min(Math.round(20 * s), Math.max(8, Math.floor(panelAvailW * 0.04)));
  const codeSlotW = Math.min(Math.round(92 * s), Math.max(44, Math.floor((panelAvailW - codeSlotGap * 3) / 4)));
  const codeScale = codeSlotW / 92;
  const ipScale = Math.min(1, panelAvailW / Math.max(1, (72 * 4 + 92 + 4 * 24) * s));

  const cornerSize = Math.round(54 * vfScale);
  const cornerRadius = Math.round(22 * vfScale);
  const cornerScale = isLocked ? 1.15 : 1;

  return (
    <MainRegion testID="connect-view" style={styles.root}>
      {!p.useAppBackground && <Glow />}

      <View
        testID="connect-layout"
        style={[
          styles.layout,
          {
            flexDirection: stacked ? 'column' : 'row',
            paddingTop: 72 + dt,
            paddingBottom: 24 + db,
            paddingLeft: dl + horizontalPad,
            paddingRight: dr + horizontalPad,
            gap: layoutGap,
          },
        ]}
      >
        <View testID="connect-viewfinder-col" style={styles.vfCol}>
          {/* 取景框 .vf */}
          <View
            testID="connect-viewfinder"
            style={[
              styles.vf,
              {
                width: vfSize,
                height: vfSize,
                borderRadius: Math.round(40 * vfScale),
                backgroundColor: COVER.lo,
                boxShadow: '0 30px 80px rgba(0,0,0,.45), inset 0 0 0 0.5px rgba(255,255,255,.2)',
              },
            ]}
          >
        <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="v2vfBg" cx="40%" cy="30%" r="85%">
              <Stop offset="0" stopColor={COVER.hi} stopOpacity={0.72} />
              <Stop offset="0.52" stopColor={COVER.mid} stopOpacity={0.92} />
              <Stop offset="1" stopColor={COVER.lo} stopOpacity={1} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={100} height={100} fill="url(#v2vfBg)" />
        </Svg>

        {noCamera ? (
          <View testID="connect-no-camera" style={[styles.noCamWrap, { gap: Math.round(16 * vfScale) }]}>
            <ExtraIcon name="cam0" size={Math.round(44 * vfScale)} color={mix(COVER.ink, 0.79)} />
            <Text style={[styles.noCamText, { fontSize: Math.max(14, Math.round(19 * vfScale)), color: mix(COVER.ink, 0.79) }]}>
              相机不可用
            </Text>
            {p.webManual ? (
              <Text style={[styles.noCamText, { fontSize: Math.max(14, Math.round(19 * vfScale)), color: COVER.ink }]}>
                请用房间码或 IP 地址连接
              </Text>
            ) : (
              <TextButton
                testID="connect-open-settings-btn"
                label="打开系统设置，配置相机权限"
                text="打开系统设置"
                onPress={p.onOpenSystemSettings}
                textStyle={{ color: c.acc, fontSize: Math.max(14, Math.round(19 * vfScale)) }}
              />
            )}
          </View>
        ) : (
          <>
            {p.cameraPreview ? (
              <View style={StyleSheet.absoluteFill}>{p.cameraPreview}</View>
            ) : (
              <View style={styles.qrCenter} pointerEvents="none">
                <SampleQrCard size={Math.round(200 * vfScale)} />
              </View>
            )}

            {!isLocked && (
              <View
                pointerEvents="none"
                style={[
                  styles.beamClip,
                  {
                    left: vfInset,
                    right: vfInset,
                    top: vfInset,
                    height: Math.round(280 * vfScale),
                  },
                ]}
              >
                <Animated.View style={[StyleSheet.absoluteFill, beamStyle]}>
                  <LinearGradient
                    colors={['transparent', mix(c.acc, 0.26)]}
                    locations={[0.6, 1]}
                    style={[
                      StyleSheet.absoluteFill,
                      { borderBottomWidth: 1.5, borderBottomColor: c.acc },
                    ]}
                  />
                </Animated.View>
              </View>
            )}

            {/* 四角边框 u */}
            {[
              { top: vfInset, left: vfInset, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: cornerRadius },
              { top: vfInset, right: vfInset, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: cornerRadius },
              { bottom: vfInset, left: vfInset, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: cornerRadius },
              { bottom: vfInset, right: vfInset, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: cornerRadius },
            ].map((pos, idx) => (
              <View
                key={idx}
                pointerEvents="none"
                style={[
                  styles.corner,
                  pos,
                  {
                    width: cornerSize,
                    height: cornerSize,
                    borderColor: c.acc,
                    transform: [{ scale: cornerScale }],
                  },
                ]}
              />
            ))}
          </>
        )}
          </View>

          {/* 取景框下方状态 .vst */}
          <Text
            testID="connect-status-text"
            accessibilityRole="text"
            style={[
              styles.vst,
              {
                marginTop: Math.round(16 * s),
                width: vfSize,
                fontSize: Math.max(14, Math.round(18 * s)),
                color: c.ink2,
              },
            ]}
          >
            {p.webManual && p.status === 'no-camera'
              ? '没找到，请确认两台设备连在同一网络'
              : statusCaption(p.status, p.connectedAddress)}
          </Text>
        </View>

        {/* 右侧 / 下方输入面板 .cn0 */}
        <Animated.View
          testID="connect-panel"
          onLayout={e => {
            const { y, height } = e.nativeEvent.layout;
            p.onPanelLayout?.({ top: y, height });
          }}
          style={[
            styles.panel,
            {
              width: stacked ? '100%' : undefined,
              flex: stacked ? 0 : 1,
              maxWidth: panelAvailW,
              alignItems: stacked ? 'center' : 'stretch',
            },
            p.panelShift,
          ]}
        >
        <ScreenHeading
          level={1}
          testID="connect-heading"
          style={[
            styles.heading,
            {
              fontSize: Math.max(28, Math.round(56 * Math.min(s, codeScale * 1.25))),
              lineHeight: Math.max(36, Math.round(56 * 1.2 * Math.min(s, codeScale * 1.25))),
              letterSpacing: Math.round(56 * 0.04 * s),
              color: c.ink,
              textAlign: stacked ? 'center' : 'left',
            },
          ]}
        >
          连上主持电脑
        </ScreenHeading>

        {inputMode === 'code' ? (
          <V2CodeInput
            ref={codeInputRef}
            testID="connect-room-code-box"
            inputTestID="connect-room-code-input"
            value={roomCode}
            onChangeText={setRoomCode}
            length={4}
            keyboardType="number-pad"
            accessibilityLabel="4 位房间码"
            showCaret
            caretStyle={caretStyle}
            slotWidth={codeSlotW}
            slotHeight={Math.round(124 * codeScale)}
            charFontSize={Math.round(92 * codeScale)}
            caretHeight={Math.round(70 * codeScale)}
            containerStyle={{
              gap: codeSlotGap,
              marginTop: Math.round((stacked ? 28 : 52) * s),
              marginBottom: Math.round(12 * s),
              justifyContent: stacked ? 'center' : 'flex-start',
            }}
          />
        ) : (
          <View
            testID="connect-ip-row"
            style={[
              styles.ipsRow,
              {
                marginTop: Math.round((stacked ? 44 : 72) * s),
                marginBottom: Math.round(28 * s),
                justifyContent: stacked ? 'center' : 'flex-start',
              },
            ]}
          >
            {ipSegs.map((val, idx) => (
              <React.Fragment key={idx}>
                <TextInput
                  ref={el => {
                    ipRefs.current[idx] = el;
                  }}
                  testID={`connect-ip-${idx}`}
                  value={val}
                  onChangeText={text => handleIpChange(idx, text)}
                  onFocus={() => setFocusedIpIdx(idx)}
                  onBlur={() => setFocusedIpIdx(prev => (prev === idx ? null : prev))}
                  keyboardType="number-pad"
                  maxLength={idx === 0 ? 32 : IP_MAX[idx]}
                  accessibilityLabel={IP_LABELS[idx]}
                  style={[
                    styles.ipInput,
                    {
                      width: Math.max(idx === 4 ? 48 : 36, Math.floor((idx === 4 ? 92 : 72) * s * ipScale)),
                      fontSize: Math.max(20, Math.round(34 * s * ipScale)),
                      color: c.ink,
                      borderBottomColor: focusedIpIdx === idx ? c.acc : c.ink3,
                    },
                  ]}
                />
                {IP_SEPS[idx] ? (
                  <Text style={[styles.ipSep, { fontSize: Math.max(20, Math.round(34 * s * ipScale)), color: c.ink3 }]}>
                    {IP_SEPS[idx]}
                  </Text>
                ) : null}
              </React.Fragment>
            ))}
          </View>
        )}

        <Text
          testID="connect-error-text"
          accessibilityRole="alert"
          style={[
            styles.errText,
            {
              minHeight: Math.round(28 * s),
              fontSize: Math.round(17 * s),
              lineHeight: Math.round(26 * s),
              color: c.acc,
              textAlign: stacked ? 'center' : 'left',
            },
          ]}
        >
          {resolvedError ?? ''}
        </Text>

        <View
          style={[
            styles.ftRow,
            {
              marginTop: Math.round((stacked ? 28 : 44) * s),
              width: stacked ? '100%' : undefined,
            },
          ]}
        >
          <View testID="connect-toggle-ip-mode">
          <TextButton
            testID="connect-toggle-mode-btn"
            text={inputMode === 'code' ? '改用 IP 地址' : '改用房间码'}
            onPress={() => setInputMode(inputMode === 'code' ? 'ip' : 'code')}
          />
          </View>
          <V2RoundButton
            testID="connect-submit-btn"
            text={searchDisabled ? '搜索中' : p.connectDisabled ? '演示中' : '连接'}
            accessibilityLabel={searchDisabled ? '搜索中' : p.connectDisabled ? '演示模式下不可连接' : '连接'}
            size={Math.max(84, Math.round(112 * s))}
            fontSize={Math.max(18, Math.round(24 * s))}
            disabled={searchDisabled || Boolean(p.connectDisabled)}
            busy={p.busy || searchDisabled}
            hollow={(searchDisabled || Boolean(p.connectDisabled)) && !p.busy}
            hitSlop={{ top: 3, bottom: 3, left: 4, right: 4 }}
            onPress={p.onConnect}
          />
        </View>
        </Animated.View>
      </View>

      {p.tip ? <Toast text={p.tip} bottom={120} onPress={p.onDismissTip} /> : null}
      <AdminNoticeBanner visible={Boolean(p.adminNotice)} />
    </MainRegion>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  layout: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vfCol: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  vf: {
    overflow: 'hidden',
  },
  qrCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.82,
  },
  qrBox: {
    overflow: 'hidden',
  },
  beamClip: {
    position: 'absolute',
    overflow: 'hidden',
  },
  corner: {
    position: 'absolute',
  },
  noCamWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noCamText: {
    fontFamily: SONG,
    fontWeight: '500',
  },
  vst: {
    textAlign: 'center',
    fontFamily: SONG,
    fontWeight: '500',
  },
  panel: {
    minWidth: 0,
  },
  heading: {
    fontFamily: SONG,
    fontWeight: '600',
  },
  ipsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
  },
  ipInput: {
    borderBottomWidth: 2,
    textAlign: 'center',
    fontFamily: SONG,
    fontWeight: '500',
    paddingVertical: 4,
  },
  ipSep: {
    fontFamily: SONG,
    fontWeight: '500',
    paddingBottom: 4,
  },
  errText: {
    fontFamily: SONG,
    fontWeight: '500',
  },
  ftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
