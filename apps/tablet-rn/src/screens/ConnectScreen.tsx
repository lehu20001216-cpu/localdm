import { ActionPressable } from '../components/ActionPressable';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { GlassSurface } from '../components/GlassSurface';
import { SegmentedControl } from '../components/SegmentedControl';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { AppState } from '../data/appState';
import { useAppState } from '../data/AppStateContext';
import { decodeRoomCode, localIp } from '../data/discovery';
import { useAppReducedMotion } from '../theme/motion';
import { designAnimation, designTransition } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { useTheme } from '../theme/ThemeContext';
import { FONT, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { useControlFeedback } from '../theme/controlFeedback';
import { LEADING, SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

type ConnectMode = 'scan' | 'manual' | 'nocam';

const MODE_OPTIONS: ReadonlyArray<{ value: ConnectMode; label: string }> = [
  { value: 'scan', label: '扫码' },
  { value: 'manual', label: '输入地址' },
  { value: 'nocam', label: '相机不可用' },
];

const PLACEHOLDERS = ['192', '168', '1', '20', '5188'] as const;
const ARIA_LABELS = ['地址第一段', '地址第二段', '地址第三段', '地址第四段', '端口'] as const;
const MAX_LENGTHS = [3, 3, 3, 3, 5] as const;
const DEFAULT_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * 平板连接电脑端界面（1:1 对齐 t1s1 横屏 / t1s2 竖屏改造稿）：
 * 右上三段式切换（扫码 · 输入地址 · 相机不可用）、四角呼吸取景框与扫码成功收角闪光、
 * 分段 IP + 端口数字输入（全部填齐亮起金色按钮）与连接成功胶囊。
 */
export function ConnectScreen({
  forceCameraUnavailable = false,
}: {
  forceCameraUnavailable?: boolean;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const insets = useContext(SafeAreaInsetsContext) ?? DEFAULT_INSETS;
  const keyboardInset = useKeyboardInset();
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < winH;
  const isWeb = Platform?.OS === 'web';
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);
  useEffect(() => {
    if (Platform?.OS !== 'android' || typeof Keyboard?.addListener !== 'function') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setAndroidKeyboardHeight(e?.endCoordinates?.height ?? 300);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const topPad = insets.top > 0 ? insets.top + 14 : 36;
  const sideLeft = Math.max(36, insets.left + 20);
  const sideRight = Math.max(36, insets.right + 20);
  const bottomPad = insets.bottom > 0 ? insets.bottom + 12 : 24;
  const safeW = Math.max(320, winW - insets.left - insets.right);
  const safeH = Math.max(320, winH - insets.top - insets.bottom);
  const baseW = isPortrait ? 820 : 1180;
  const baseH = isPortrait ? 1180 : 820;
  const stageOffX = insets.left + Math.max(0, (safeW - baseW) / 2);
  const stageOffY = insets.top + Math.max(0, (safeH - baseH) / 2);

  const [permission, requestPermission] = useCameraPermissions();
  const initialScanPermissionRequested = useRef(false);
  const cameraDenied =
    forceCameraUnavailable ||
    (permission != null && !permission.granted && !permission.canAskAgain);

  const [mode, setMode] = useState<ConnectMode>(() => (cameraDenied ? 'nocam' : isWeb ? 'manual' : 'scan'));
  const [inputKind, setInputKind] = useState<'roomCode' | 'ip'>('roomCode');
  const [roomCode, setRoomCode] = useState('');
  const [roomCodeError, setRoomCodeError] = useState<string | null>(null);
  const [qrLocked, setQrLocked] = useState<boolean>(false);
  const [okAddress, setOkAddress] = useState<string | null>(null);
  const [segs, setSegs] = useState<string[]>(['', '', '', '', '']);
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  const [poppedIdx, setPoppedIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cameraDenied) {
      setMode('nocam');
      return;
    }
    if (isWeb || forceCameraUnavailable || app.showDemoMode || mode !== 'scan' || !permission || permission.granted ||
      !permission.canAskAgain || initialScanPermissionRequested.current) return;
    initialScanPermissionRequested.current = true;
    void requestPermission();
  }, [app.showDemoMode, cameraDenied, forceCameraUnavailable, isWeb, mode, permission, requestPermission]);

  const inputRefs = useRef<Array<React.ComponentRef<typeof TextInput> | null>>([null, null, null, null, null]);
  const roomCodeInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const titleTapCountRef = useRef<{ count: number; ts: number }>({ count: 0, ts: 0 });

  const showCamera =
    !forceCameraUnavailable &&
    !isWeb &&
    mode === 'scan' &&
    permission?.granted === true;

  const allFilled = useMemo(
    () => (inputKind === 'roomCode' ? roomCode.trim().length === 4 : segs.every((s) => s.trim().length > 0)),
    [inputKind, roomCode, segs],
  );

  // 取景框动效全部照设计稿搬（`#t1s1 .vf` 那一组规则）：
  //   四角呼吸 t1Breathe 2.8s、扫光 t1Scan 2.4s（50% 下移到 290px）、
  //   锁定金光 t1Flash .65s forwards、收角 inset .55s cubic-bezier(.3,1.4,.45,1)、
  //   二维码浮出 opacity .35s + transform .5s cubic-bezier(.3,1.4,.45,1)。
  const vfSize = isPortrait ? Math.min(460, safeW - 96) : 440;
  const cornerInset = qrLocked ? 134 : 54;
  const [flashCount, setFlashCount] = useState(0);
  useEffect(() => {
    if (qrLocked && !reducedMotion) setFlashCount((n) => n + 1);
  }, [qrLocked, reducedMotion]);

  const cornersBreathe = designAnimation('t1Breathe', '#t1s1 .vf .corners i', { reducedMotion });
  const beamScan = designAnimation('t1Scan', '#t1s1 .vf .beam', { reducedMotion });
  const flashAnim = useMemo(
    () => (flashCount === 0 ? null : designAnimation('t1Flash', '#t1s1 .vf.locked .flash', { reducedMotion })),
    [flashCount, reducedMotion],
  );
  const cornersShift = designTransition(['top', 'left', 'right', 'bottom', 'opacity'], {
    duration: [550, 550, 550, 550, 400],
    timingFunction: [[0.3, 1.4, 0.45, 1], [0.3, 1.4, 0.45, 1], [0.3, 1.4, 0.45, 1], [0.3, 1.4, 0.45, 1], 'ease'],
    reducedMotion,
  });
  const qrRevealMotion = designTransition(['opacity', 'transform'], {
    duration: [350, 500],
    timingFunction: ['ease', [0.3, 1.4, 0.45, 1]],
    reducedMotion,
  });
  const okPillMotion = designTransition(['opacity', 'transform'], {
    duration: [500, 500],
    timingFunction: [[0.25, 1.5, 0.4, 1], [0.25, 1.5, 0.4, 1]],
    reducedMotion,
  });

  const cornersStyle = [
    styles.cornersWrap,
    {
      top: cornerInset,
      left: cornerInset,
      right: cornerInset,
      bottom: cornerInset,
      opacity: qrLocked ? 1 : mode === 'nocam' ? 0.18 : 0.85,
    },
    cornersShift,
    !qrLocked && reducedMotion === false ? cornersBreathe : null,
  ];
  const beamStyle = [
    styles.beamWrap,
    { opacity: qrLocked ? 0 : mode === 'nocam' ? 0.18 : 0.85 },
    qrLocked ? null : beamScan,
  ];
  const qrCardStyle = [
    styles.qrCard,
    { backgroundColor: palette.paper },
    { opacity: qrLocked ? 1 : 0, transform: [{ scale: qrLocked ? 1 : 1.18 }] },
    qrRevealMotion,
  ];
  const flashStyle = [StyleSheet.absoluteFill, { opacity: 0, backgroundColor: designAlpha(palette.brass, 0.45) }, flashAnim];
  const okPillStyle = [
    styles.okPillWrap,
    { opacity: okAddress ? 1 : 0, transform: [{ translateY: okAddress ? 0 : 10 }, { scale: okAddress ? 1 : 0.94 }] },
    okPillMotion,
  ];

  const handleSwitchMode = useCallback(
    (nextMode: ConnectMode) => {
      setMode(nextMode);
      setQrLocked(false);
      setOkAddress(null);
      setRoomCodeError(null);
      if (nextMode === 'manual') {
        setSegs(['', '', '', '', '']);
        setRoomCode('');
        setFocusedIdx(null);
      } else if (nextMode === 'nocam') {
        if (inputKind === 'roomCode') {
          setFocusedIdx(0);
          setTimeout(() => (roomCodeInputRef.current as { focus?: () => void } | null)?.focus?.(), 40);
        } else {
          const targetIdx = segs.findIndex((s) => !s.trim());
          const focusTarget = targetIdx >= 0 ? targetIdx : 0;
          setFocusedIdx(focusTarget);
          setTimeout(() => (inputRefs.current[focusTarget] as { focus?: () => void } | null)?.focus?.(), 40);
        }
      } else {
        setFocusedIdx(null);
      }
      if (nextMode === 'scan' && !forceCameraUnavailable && !isWeb && !permission?.granted && permission?.canAskAgain) {
        void requestPermission();
      }
    },
    [forceCameraUnavailable, inputKind, isWeb, permission, requestPermission, segs],
  );

  const handleSegmentChange = (idx: number, raw: string) => {
    // 粘贴完整地址如 192.168.1.20:5188 时自动切分填入五段
    if (idx === 0 && (raw.includes('.') || raw.includes('。') || raw.includes(':'))) {
      const normalizedPaste = AppState.normalizeAddress(raw);
      if (normalizedPaste) {
        const [host, port = '5188'] = normalizedPaste.split(':');
        const parts = (host || '').split('.');
        if (parts.length === 4) {
          setSegs([parts[0]!, parts[1]!, parts[2]!, parts[3]!, port]);
          setFocusedIdx(null);
          return;
        }
      }
    }
    const digits = raw.replace(/\D/g, '');
    setSegs((prev) => {
      const copy = [...prev];
      copy[idx] = digits;
      return copy;
    });
    if (idx < 4 && digits.length >= (idx === 0 || idx === 1 ? 3 : 2)) {
      setFocusedIdx(idx + 1);
      (inputRefs.current[idx + 1] as { focus?: () => void } | null)?.focus?.();
    }
  };

  const handleManualConnect = async () => {
    if (busy) return;
    const isSearching = app.discoveryStatus === 'searching' || app.discoveryStatus === 'probingSaved';
    if (!allFilled) {
      if (!app.showDemoMode && !isSearching) {
        playSfx('tap');
        void app.autoConnect();
      }
      return;
    }

    let normalized: string | null = null;
    let hostOnly = '';
    if (inputKind === 'roomCode') {
      setRoomCodeError(null);
      let ip = '';
      try { ip = await localIp(); } catch { ip = ''; }
      const decoded = decodeRoomCode(roomCode, ip);
      if (!decoded) {
        setRoomCodeError('房间码无效或未连上 Wi-Fi，请改用 IP 地址');
        return;
      }
      normalized = decoded;
      hostOnly = decoded.split(':')[0] || decoded;
    } else {
      const composed = `${segs[0]}.${segs[1]}.${segs[2]}.${segs[3]}:${segs[4]}`;
      normalized = AppState.normalizeAddress(composed);
      if (!normalized) return;
      hostOnly = `${segs[0]}.${segs[1]}.${segs[2]}.${segs[3]}`;
    }

    playSfx('done');
    setOkAddress(hostOnly);
    setFocusedIdx(null);
    if (app.showDemoMode) return;

    setBusy(true);
    try {
      await app.connect(normalized);
    } finally {
      setBusy(false);
    }
  };

  const handleBarcode = ({ data }: { data: string }) => {
    const normalized = AppState.normalizeAddress(data);
    if (!normalized || busy) return;
    setQrLocked(true);
    playSfx('land');
    const hostOnly = normalized.split(':')[0] || normalized;
    setOkAddress(hostOnly);
    playSfx('done');
    if (app.showDemoMode) return;
    void app.connect(normalized);
  };

  const vfTop = isPortrait
    ? Math.max(topPad + 56, Math.round(stageOffY + 128))
    : Math.max(topPad + 56, Math.round(stageOffY + 190));

  const vfStyle = isPortrait
    ? {
        left: Math.round(insets.left + (safeW - vfSize) / 2),
        top: vfTop,
        width: vfSize,
        height: vfSize,
      }
    : {
        left: Math.max(insets.left + 24, Math.round(stageOffX + 92)),
        top: vfTop,
        width: vfSize,
        height: vfSize,
      };

  const rawPanelTop = isPortrait
    ? Math.max(vfTop + vfSize + 40, Math.round(stageOffY + 654))
    : Math.max(topPad + 56, Math.round(stageOffY + 256));
  const panelHeightEst = isPortrait ? 270 : 210;
  const panelTop =
    androidKeyboardHeight > 0
      ? Math.max(topPad + 52, Math.min(rawPanelTop, winH - panelHeightEst - bottomPad))
      : rawPanelTop;
  const maxLiftUp = Math.max(0, panelTop - (topPad + 52));
  const winHeight = winH;
  const bottomClearance = bottomPad;
  const cpanelLiftStyle = useAnimatedStyle(() => {
    if (keyboardInset.value <= 0) {
      return { transform: [{ translateY: 0 }] };
    }
    const availableBottom = winHeight - keyboardInset.value - bottomClearance;
    const overlap = Math.max(0, panelTop + panelHeightEst - availableBottom);
    const shift = Math.min(maxLiftUp, overlap);
    return { transform: [{ translateY: -shift }] };
  });

  const panelStyle = isPortrait
    ? {
        left: Math.max(insets.left + 24, Math.round(stageOffX + 110)),
        right: Math.max(insets.right + 24, Math.round(winW - stageOffX - baseW + 110)),
        top: panelTop,
        alignItems: 'center' as const,
      }
    : {
        left: Math.round(stageOffX + 596),
        right: Math.max(sideRight, Math.round(winW - stageOffX - 1180 + 84)),
        top: panelTop,
        alignItems: 'flex-start' as const,
      };

  const stageMinHeight = isPortrait
    ? Math.max(winH, Math.round(panelTop + panelHeightEst + bottomPad))
    : Math.max(winH, Math.round(vfTop + vfSize + bottomPad));

  const cornerBorderColor = palette.brass;
  const okText = okAddress ? `已连上 ${okAddress}` : '已连上 192.168.1.20';
  const isDiscovering = app.discoveryStatus === 'searching' || app.discoveryStatus === 'probingSaved';
  const connecting = busy || (!allFilled && isDiscovering);
  const connectFeedback = useControlFeedback(reducedMotion, connecting, connecting);
  const discoveryFeedback = app.discoveryStatus === 'probingSaved'
    ? '正在找上次连过的电脑'
    : app.discoveryStatus === 'searching'
      ? '正在局域网里找主持电脑'
      : app.discoveryStatus === 'notFound'
        ? '没找到，扫电脑上的二维码或输入房间码'
        : '';

  return (
    <View style={styles.root}>
      {/* 顶部模式切换分段控件 */}
      <View testID="connect-tbar" style={[styles.tbar, { top: topPad, left: sideLeft, right: sideRight }]}>
        <View style={{ flex: 1 }} />
        <SegmentedControl
          options={MODE_OPTIONS}
          value={mode}
          onChange={handleSwitchMode}
          glassy
          testIdPrefix="connect-mode"
        />
      </View>

      <ScrollView
        testID="connect-scroll"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scrollContent, { minHeight: stageMinHeight }]}
      >
      {/* 左 / 上：取景框 */}
      <GlassSurface
        borderRadius={SHAPE.glass}
        style={[
          styles.vf,
          vfStyle,
          { opacity: mode === 'manual' ? 0.58 : 1 },
        ]}
      >
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor:
                palette.isDark ? designAlpha(COLORS.night.brass, 0.06) : 'transparent',
            },
          ]}
        />

        {showCamera ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={handleBarcode}
          />
        ) : null}

        {/* 四角取景框线 */}
        <MotionView pointerEvents="none" style={cornersStyle}>
          <View style={[styles.corner, styles.cornerTL, { borderColor: cornerBorderColor }]} />
          <View style={[styles.corner, styles.cornerTR, { borderColor: cornerBorderColor }]} />
          <View style={[styles.corner, styles.cornerBL, { borderColor: cornerBorderColor }]} />
          <View style={[styles.corner, styles.cornerBR, { borderColor: cornerBorderColor }]} />
        </MotionView>

        {/* 上下扫光带 */}
        <MotionView pointerEvents="none" style={beamStyle}>
          <LinearGradient
            colors={['transparent', palette.brass, 'transparent']}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={[
              styles.beamLine,
              isWeb
                ? ({
                    boxShadow: `0 0 18px 2px ${designAlpha(palette.brass, 0.55)}`,
                  } as unknown as Record<string, unknown>)
                : {},
            ]}
          />
        </MotionView>

        {!qrLocked && mode !== 'nocam' ? (
          app.showDemoMode ? (
            <Pressable
              testID="connect-vf-demo-scan"
              accessibilityRole="button"
              accessibilityLabel="模拟扫码连接"
              onPress={() => handleBarcode({ data: '192.168.1.20:5188' })}
              style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}
            >
              <Text style={[styles.vfHint, { color: palette.ink3, fontFamily: FONT.sans }]}>
                将电脑上的二维码放进框内
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.vfHint, { color: palette.ink3, fontFamily: FONT.sans }]}>
              将电脑上的二维码放进框内
            </Text>
          )
        ) : null}

        {/* 扫码锁定瞬间二维码浮出与金光闪 */}
        <MotionView
          pointerEvents="none"
          style={qrCardStyle}
        >
          <Svg viewBox="0 0 21 21" width="100%" height="100%">
            <Path
              fill={palette.paperInk}
              d="M0 0h7v7H0zm1 1v5h5V1zm1 1h3v3H2zM14 0h7v7h-7zm1 1v5h5V1zm1 1h3v3h-3zM0 14h7v7H0zm1 1v5h5v-5zm1 1h3v3H2zM9 1h2v2H9zm3 0h1v3h-1zM9 5h1v2H9zm2 1h2v2h-2zM1 9h2v2H1zm4 0h3v1H5zm4 0h2v2H9zm4 0h2v1h-2zm4 0h3v2h-3zM2 12h2v1H2zm4-1h2v2H6zm4 1h2v2h-2zm3-1h2v2h-2zm3 1h3v1h-3zM9 15h2v2H9zm4 0h2v2h-2zm4-1h2v3h-2zM10 18h3v2h-3zm4 1h2v2h-2zm3-1h4v2h-4z"
            />
          </Svg>
        </MotionView>
        <MotionView pointerEvents="none" style={flashStyle} />

        {/* 相机不可用毛玻璃占位 */}
        {mode === 'nocam' ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.nocamOverlay,
              {
                backgroundColor: `${palette.panel}D6`,
              },
              isWeb
                ? ({
                    backdropFilter: 'blur(26px)',
                    WebkitBackdropFilter: 'blur(26px)',
                  } as unknown as Record<string, unknown>)
                : {},
            ]}
          >
            <Svg width={42} height={42} viewBox="0 0 24 24" fill="none">
              <Path
                d="M3 3l18 18M10.6 6H15l2 2h3a2 2 0 0 1 2 2v8a2 2 0 0 1-.4 1.2M18 19H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h2.6M9.8 10.6A3 3 0 0 0 14 14.8"
                stroke={palette.ink2}
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
            <Text style={[styles.nocamText, { color: palette.ink2, fontFamily: FONT.sans }]}>
              相机不可用
            </Text>
            {!forceCameraUnavailable && permission && !permission.granted && !permission.canAskAgain ? (
              <ActionPressable accessibilityRole="button" accessibilityLabel="打开相机设置" hitSlop={12} onPress={() => void Linking.openSettings()}>
                <Text style={[styles.nocamText, { color: palette.brass, fontFamily: FONT.sans }]}>打开系统设置</Text>
              </ActionPressable>
            ) : null}
          </View>
        ) : null}
      </GlassSurface>

      {/* 扫码区下方单行状态 */}
      {discoveryFeedback ? (
        <Text
          testID="connect-discovery-feedback"
          accessibilityRole="status"
          numberOfLines={1}
          style={[
            styles.vfStatus,
            {
              left: vfStyle.left,
              top: vfTop + vfSize + 10,
              width: vfSize,
              color: palette.ink2,
              fontFamily: FONT.sans,
            },
          ]}
        >
          {discoveryFeedback}
        </Text>
      ) : null}

      {/* 右 / 下：房间码或分段 IP + 端口输入面板 */}
      <Animated.View testID="connect-panel" style={[styles.cpanel, panelStyle, cpanelLiftStyle]}>
        <Pressable
          accessibilityLabel="连上主持电脑"
          onPress={() => {
            if (!__DEV__ && Platform.OS !== 'web') return;
            const now = Date.now();
            if (now - titleTapCountRef.current.ts < 900) {
              titleTapCountRef.current.count += 1;
            } else {
              titleTapCountRef.current.count = 1;
            }
            titleTapCountRef.current.ts = now;
            if (titleTapCountRef.current.count >= 3) {
              titleTapCountRef.current.count = 0;
              app.loadFixtures();
              app.showDemoMode = true;
              app.notify();
            }
          }}
        >
          <Text
            style={[
              styles.heading,
              {
                fontSize: isPortrait ? 38 : 40,
                lineHeight: isPortrait ? 60.8 : 64,
                textAlign: isPortrait ? 'center' : 'left',
                color: palette.ink,
                fontFamily: FONT.disp,
              },
            ]}
          >
            连上主持电脑
          </Text>
        </Pressable>

        <GlassSurface
          borderRadius={SHAPE.card + (isPortrait ? SHAPE.glassPad : SHAPE.inset) + SHAPE.rim}
          style={[
            styles.ipwrap,
            isPortrait ? styles.ipwrapPortrait : styles.ipwrapLandscape,
          ]}
        >
          {inputKind === 'roomCode' ? (
            <View style={styles.roomCodeRow}>
              <TextInput
                ref={roomCodeInputRef}
                testID="connect-room-code-input"
                value={roomCode}
                onChangeText={(txt) => {
                  setRoomCodeError(null);
                  setRoomCode(txt.replace(/\D/g, '').slice(0, 4));
                }}
                onFocus={() => setFocusedIdx(0)}
                onBlur={() => setFocusedIdx(null)}
                placeholder="0000"
                placeholderTextColor={
                  palette.isDark ? designAlpha(COLORS.night.ink, 0.34) : designAlpha(APP_COLORS.dayText, 0.34)
                }
                keyboardType="number-pad"
                maxLength={4}
                accessibilityLabel="4 位房间码"
                style={[
                  styles.roomCodeInput,
                  {
                    color: palette.ink,
                    fontFamily: FONT.serif,
                    borderColor: focusedIdx === 0 ? palette.brass : designAlpha(palette.ink, 0.12),
                    backgroundColor: focusedIdx === 0
                      ? designAlpha(palette.brass, 0.08)
                      : designAlpha(palette.ink, 0.06),
                  },
                  focusedIdx === 0 && isWeb
                    ? ({
                        outlineStyle: 'none',
                        boxShadow: `0 0 0 3px ${designAlpha(palette.brass, 0.22)}`,
                      } as unknown as Record<string, unknown>)
                    : isWeb
                      ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>)
                      : {},
                ]}
              />
            </View>
          ) : (
          <View style={styles.iprow}>
            {segs.map((val, idx) => {
              const isPort = idx === 4;
              const isFocused = focusedIdx === idx;
              const isPopped = poppedIdx === idx;
              return (
                <React.Fragment key={ARIA_LABELS[idx]}>
                  {idx > 0 && idx < 4 ? (
                    <Text style={[styles.sep, { color: palette.ink3 }]}>.</Text>
                  ) : null}
                  {idx === 4 ? (
                    <Text style={[styles.sep, { color: palette.ink3 }]}>:</Text>
                  ) : null}
                  <TextInput
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    testID={`connect-seg-${idx}`}
                    value={val}
                    onChangeText={(txt) => handleSegmentChange(idx, txt)}
                    onFocus={() => setFocusedIdx(idx)}
                    onBlur={() => setFocusedIdx((cur) => (cur === idx ? null : cur))}
                    placeholder={PLACEHOLDERS[idx]}
                    placeholderTextColor={
                      palette.isDark ? designAlpha(COLORS.night.ink, 0.34) : designAlpha(APP_COLORS.dayText, 0.34)
                    }
                    keyboardType="number-pad"
                    maxLength={MAX_LENGTHS[idx]}
                    accessibilityLabel={ARIA_LABELS[idx]}
                    style={[
                      styles.segInput,
                      {
                        width: isPort ? 68 : 54,
                        color: palette.ink,
                        fontFamily: FONT.serif,
                        borderColor: isFocused ? palette.brass : designAlpha(palette.ink, 0.12),
                        backgroundColor: isFocused
                          ? designAlpha(palette.brass, 0.08)
                          : designAlpha(palette.ink, 0.06),
                        transform: [{ scale: isPopped ? 1.06 : 1 }],
                      },
                      isFocused && isWeb
                        ? ({
                            outlineStyle: 'none',
                            boxShadow: `0 0 0 3px ${designAlpha(palette.brass, 0.22)}`,
                          } as unknown as Record<string, unknown>)
                        : isWeb
                          ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>)
                          : {},
                    ]}
                  />
                </React.Fragment>
              );
            })}
          </View>
          )}

          <Pressable
            testID="connect-submit-btn"
            accessibilityRole="button"
            accessibilityLabel={allFilled ? '连接主持电脑' : '自动发现并连接主持电脑'}
            accessibilityState={{ disabled: connecting, busy: connecting }}
            {...connectFeedback.events}
            disabled={connecting}
            hitSlop={{ top: 3, bottom: 3, left: 4, right: 4 }}
            onPress={() => void handleManualConnect()}
            style={isPortrait ? styles.connBtnWrapPortrait : null}
          >
            <Animated.View
              testID="connect-submit-surface"
              style={[
                styles.connBtn,
                isPortrait ? styles.connBtnPortrait : null,
                {
                  backgroundColor: allFilled ? palette.brass : 'transparent',
                  borderColor: connectFeedback.state === 'focus-visible'
                    ? palette.ink
                    : connectFeedback.state === 'hover' ? palette.brass
                    : allFilled ? 'transparent' : designAlpha(palette.ink, 0.16),
                  opacity: connecting ? 0.72 : 1,
                },
                allFilled && isWeb
                  ? ({
                      boxShadow: `0 6px 20px -6px ${designAlpha(palette.brass, 0.70)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                    } as unknown as Record<string, unknown>)
                  : {},
                connectFeedback.animation,
              ]}
            >
              <Text
                style={[
                  styles.connBtnText,
                  {
                    color: allFilled ? palette.on : palette.ink2,
                    fontFamily: FONT.sans,
                  },
                ]}
              >
                {busy ? '连接中…' : !allFilled && isDiscovering ? '搜索中…' : '连接'}
              </Text>
            </Animated.View>
          </Pressable>
        </GlassSurface>

        <View style={[styles.modeSwitchRow, isPortrait ? styles.modeSwitchRowPortrait : null]}>
          <ActionPressable
            testID="connect-toggle-ip-mode"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              setRoomCodeError(null);
              setFocusedIdx(null);
              setInputKind((cur) => (cur === 'roomCode' ? 'ip' : 'roomCode'));
            }}
          >
            <Text style={[styles.modeSwitchText, { color: palette.ink3, fontFamily: FONT.sans }]}>
              {inputKind === 'roomCode' ? '改用 IP 地址' : '改用房间码'}
            </Text>
          </ActionPressable>
          {roomCodeError ? (
            <Text
              testID="connect-room-code-error"
              accessibilityRole="alert"
              style={[styles.roomCodeError, { color: palette.brass, fontFamily: FONT.sans }]}
            >
              {roomCodeError}
            </Text>
          ) : null}
        </View>

        <MotionView
          pointerEvents={okAddress ? 'auto' : 'none'}
          style={okPillStyle}
        >
          <GlassSurface
            borderRadius={SHAPE.cap}
            style={[
              styles.okPill,
              {
                borderColor: palette.isDark
                  ? designAlpha(COLORS.night.brass, 0.45)
                  : designAlpha(COLORS.night.accent, 0.45),
              },
            ]}
          >
            <View style={[styles.dot, { backgroundColor: palette.brass }]} />
            <Text
              style={[
                styles.okText,
                { color: palette.ink, fontFamily: FONT.sans },
                FONT.tabularNums,
              ]}
            >
              {okText}
            </Text>
          </GlassSurface>
        </MotionView>
      </Animated.View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  scrollContent: {
    position: 'relative',
  },
  tbar: {
    position: 'absolute',
    left: 36,
    right: 36,
    top: 36,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 8,
  },
  vf: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cornersWrap: {
    position: 'absolute',
  },
  corner: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderWidth: 2,
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: 14,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: 14,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: 14,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: 14,
  },
  beamWrap: {
    position: 'absolute',
    left: 64,
    right: 64,
    top: 72,
    height: 2,
  },
  beamLine: {
    flex: 1,
  },
  vfHint: {
    fontSize: 13,
    letterSpacing: 1.5,
    zIndex: 2,
  },
  qrCard: {
    position: 'absolute',
    width: 136,
    height: 136,
    padding: 12,
    borderRadius: 16,
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.45,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    zIndex: 3,
  },
  nocamOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[4],
    zIndex: 5,
  },
  nocamText: {
    fontSize: 15,
    letterSpacing: 2.4,
  },
  cpanel: {
    position: 'absolute',
    zIndex: 6,
  },
  heading: {
    fontWeight: '400',
    lineHeight: 48,
    letterSpacing: 7,
    marginBottom: SPACE[4],
  },
  ipwrap: {
    width: '100%',
    alignItems: 'center',
  },
  ipwrapLandscape: {
    flexDirection: 'row',
    paddingVertical: SPACE[4],
    paddingHorizontal: SHAPE.inset,
    gap: SPACE[2],
  },
  ipwrapPortrait: {
    flexDirection: 'column',
    paddingVertical: SPACE[4],
    paddingHorizontal: SHAPE.glassPad,
    gap: SPACE[4],
  },
  iprow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    gap: SPACE[1],
  },
  segInput: {
    fontVariant: ['tabular-nums'],
    height: 44,
    borderRadius: SHAPE.card,
    borderWidth: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '400',
    paddingHorizontal: 4,
  },
  sep: {
    fontSize: 15,
    fontWeight: '600',
    paddingHorizontal: 1,
  },
  connBtn: {
    height: 44,
    paddingHorizontal: SPACE[6],
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connBtnWrapPortrait: { width: '100%' },
  connBtnPortrait: {
    width: '100%',
    height: 48,
  },
  connBtnText: {
    lineHeight: LEADING.control,
    fontSize: 14,
    fontWeight: '600',
  },
  vfStatus: {
    position: 'absolute',
    textAlign: 'center',
    fontSize: 13,
    lineHeight: 20,
    zIndex: 6,
  },
  roomCodeRow: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomCodeInput: {
    fontVariant: ['tabular-nums'],
    width: 148,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: 6,
    paddingHorizontal: SPACE[2],
  },
  modeSwitchRow: {
    marginTop: SPACE[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  modeSwitchRowPortrait: {
    justifyContent: 'center',
  },
  modeSwitchText: {
    fontSize: 12,
    lineHeight: 18,
  },
  roomCodeError: {
    fontSize: 12,
    lineHeight: 18,
  },
  okPillWrap: {
    marginTop: 20,
  },
  okPill: {
    height: 44,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  okText: {
    fontSize: 14,
  },
});
