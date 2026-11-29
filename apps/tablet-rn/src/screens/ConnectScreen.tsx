import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { AppState } from '../data/appState';
import { useAppState } from '../data/AppStateContext';
import { AppIcon } from '../components/AppIcon';
import { GlassSurface } from '../components/GlassSurface';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';

export function ConnectScreen({
  forceCameraUnavailable = false,
}: {
  forceCameraUnavailable?: boolean;
}) {
  const app = useAppState();
  const palette = useTheme();
  const [address, setAddress] = useState(app.serverAddress || '192.168.1.20:5188');
  const [addrError, setAddrError] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scannedRef = useRef(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const scanY = useSharedValue(0.18);
  useEffect(() => {
    scanY.value = withRepeat(
      withTiming(0.82, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [scanY]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = () => {
      setKeyboardVisible(true);
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 60);
    };
    const onHide = () => setKeyboardVisible(false);
    const showSub = Keyboard.addListener(showEvent, onShow);
    const hideSub = Keyboard.addListener(hideEvent, onHide);
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const keyboardInset = useKeyboardInset();
  const keyboardPadStyle = useAnimatedStyle(() => ({ paddingBottom: keyboardInset.value }));

  const scanLineStyle = useAnimatedStyle(() => ({
    top: `${scanY.value * 100}%` as `${number}%`,
  }));

  const isWeb = Platform.OS === 'web';
  const cameraDenied = forceCameraUnavailable || (permission != null && !permission.granted && !permission.canAskAgain);
  const showCamera = !forceCameraUnavailable && !isWeb && permission?.granted === true;

  const handleBarcode = ({ data }: { data: string }) => {
    if (scannedRef.current) return;
    const normalized = AppState.normalizeAddress(data);
    if (!normalized) return;
    scannedRef.current = true;
    setAddrError('');
    if (Platform.OS !== 'web') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    void app.connect(normalized);
  };

  const handleConnect = () => {
    Keyboard.dismiss();
    const normalized = AppState.normalizeAddress(address);
    if (!normalized) {
      setAddrError('请输入正确的局域网地址，例如 192.168.1.101:5188');
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }
      return;
    }
    setAddrError('');
    if (Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    void app.connect(normalized);
  };

  return (
    <Animated.View style={[styles.kav, keyboardPadStyle]}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.container, keyboardVisible && styles.containerKeyboard]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={styles.leftCol}>
          <View style={[styles.viewfinder, keyboardVisible && styles.viewfinderKeyboard]}>
            {showCamera ? (
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={handleBarcode}
              />
            ) : null}
            {/* 四角遮罩暗层 */}
            <View pointerEvents="none" style={styles.maskFrame}>
              <View style={[styles.corner, styles.cTL, { borderColor: '#D9B26F' }]} />
              <View style={[styles.corner, styles.cTR, { borderColor: '#D9B26F' }]} />
              <View style={[styles.corner, styles.cBL, { borderColor: '#D9B26F' }]} />
              <View style={[styles.corner, styles.cBR, { borderColor: '#D9B26F' }]} />
              {!cameraDenied ? (
                <Animated.View
                  style={[styles.scanLine, { backgroundColor: '#D9B26F' }, scanLineStyle]}
                />
              ) : null}
            </View>

            {!showCamera ? (
              <View style={styles.camOverlay}>
                {cameraDenied ? (
                  <>
                    <AppIcon name="off" size={34} color="#9A8274" />
                    <Text style={styles.offTitle}>相机不可用</Text>
                    <Text style={styles.offSub}>
                      到系统设置里允许相机，或在右边手动输入
                    </Text>
                  </>
                ) : permission && !permission.granted && !isWeb ? (
                  <Pressable onPress={() => void requestPermission()} style={styles.permBtn}>
                    <Text style={styles.permText}>点击开启相机扫码</Text>
                  </Pressable>
                ) : (
                  <Text style={styles.offSub}>将电脑上的二维码放进框内</Text>
                )}
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.rightCol}>
          <Text style={[styles.title, keyboardVisible && styles.titleKeyboard, { color: palette.ink }]}>
            连上主持电脑
          </Text>
          <Text style={[styles.lead, keyboardVisible && styles.leadKeyboard, { color: palette.ink3 }]}>
            {app.discoveryStatus === 'searching' ? '正在自动查找局域网内的主持电脑…' :
              app.discoveryStatus === 'notFound' ? '未找到电脑。请确认本地网络权限和 Wi-Fi；若电脑 5188 端口被占用并使用随机端口，请扫码。' :
                "扫电脑屏幕上的二维码。扫不了就输地址。"}
          </Text>
          <Pressable disabled={app.discoveryStatus === 'searching'} onPress={() => void app.autoConnect()}>
            <Text style={{ color: palette.brass, marginBottom: 12 }}>重新自动查找</Text>
          </Pressable>
          <Text style={{ color: palette.ink3 }}>
          </Text>

          <GlassSurface borderRadius={18} style={styles.addrWrap}>
            <View style={styles.addrRow}>
              <TextInput
                value={address}
                onChangeText={(text) => {
                  setAddress(text);
                  if (addrError) setAddrError('');
                }}
                onFocus={() => {
                  setTimeout(() => {
                    scrollRef.current?.scrollToEnd({ animated: true });
                  }, 80);
                }}
                placeholder="192.168.1.101:5188"
                placeholderTextColor={palette.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="go"
                onSubmitEditing={handleConnect}
                style={[styles.addrInput, { color: palette.ink }]}
              />
              <Pressable
                onPress={handleConnect}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="连接"
                style={({ pressed }) => [
                  styles.connectBtn,
                  {
                    backgroundColor: palette.brass,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Text style={[styles.connectLabel, { color: palette.on }]}>连接</Text>
              </Pressable>
            </View>
          </GlassSurface>

          {addrError ? (
            <Text style={[styles.errHint, { color: palette.warn }]}>{addrError}</Text>
          ) : null}

          <Text style={[styles.hint, { color: palette.ink3 }]}>
            连同一个 Wi-Fi 后扫描电脑二维码，或输入电脑「设置 › 平板」里的局域网地址
          </Text>
        </View>
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  kav: {
    flex: 1,
  },
  container: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 80,
    paddingVertical: 24,
    gap: 60,
  },
  containerKeyboard: {
    paddingHorizontal: 48,
    paddingVertical: 16,
    gap: 36,
  },
  leftCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewfinder: {
    width: '100%',
    maxWidth: 440,
    aspectRatio: 1,
    borderRadius: 28,
    backgroundColor: '#0D0D0D',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewfinderKeyboard: {
    maxWidth: 240,
    maxHeight: 240,
  },
  maskFrame: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  corner: {
    position: 'absolute',
    width: 44,
    height: 44,
  },
  cTL: {
    left: '18%',
    top: '18%',
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 14,
  },
  cTR: {
    right: '18%',
    top: '18%',
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 14,
  },
  cBL: {
    left: '18%',
    bottom: '18%',
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 14,
  },
  cBR: {
    right: '18%',
    bottom: '18%',
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 14,
  },
  scanLine: {
    position: 'absolute',
    left: '20%',
    right: '20%',
    height: 2,
    opacity: 0.8,
    borderRadius: 1,
  },
  camOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
  offTitle: {
    color: '#CDB9A8',
    fontSize: 16,
    fontWeight: '600',
  },
  offSub: {
    color: '#9A8274',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
  },
  permBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(217,178,111,0.45)',
    backgroundColor: 'rgba(217,178,111,0.14)',
  },
  permText: {
    color: '#D9B26F',
    fontSize: 14,
    fontWeight: '500',
  },
  rightCol: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    fontSize: 40,
    fontWeight: '500',
    letterSpacing: 3,
    marginBottom: 12,
  },
  titleKeyboard: {
    fontSize: 28,
    marginBottom: 6,
  },
  lead: {
    fontSize: 16,
    lineHeight: 26,
    marginBottom: 30,
  },
  leadKeyboard: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 14,
  },
  addrWrap: {
    height: 58,
    justifyContent: 'center',
  },
  addrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 6,
    gap: 10,
  },
  addrInput: {
    flex: 1,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
    height: 46,
  },
  connectBtn: {
    height: 46,
    paddingHorizontal: 22,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  errHint: {
    fontSize: 13,
    marginTop: 10,
  },
  hint: {
    fontSize: 13,
    marginTop: 14,
  },
});
