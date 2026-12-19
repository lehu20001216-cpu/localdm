import React, { useEffect, useId, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import type { AdminTakeoverResult } from '../data/api';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, LiveStatusRegion, Rise, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { BackdropBlur } from './kitExtra';

const PIN_LENGTH = 6;

export interface AdminTakeoverModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (pin: string) => Promise<AdminTakeoverResult>;
}

/**
 * 统一管理员紧急接管弹窗（匹配第二版幽夜松墨与拉丝黄铜视觉语言）：
 * 6 位数字分格输入、3 分钟 / 5 次锁定提示、错误横幅与剩余次数反馈。
 */
export function AdminTakeoverModal({ visible, onClose, onSubmit }: AdminTakeoverModalProps) {
  const { c, w, h, dark, reduced } = useV2();
  const titleId = useId();
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const [pin, setPin] = useState('');
  const [focused, setFocused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);

  const caretOpacity = useSharedValue(1);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      submittingRef.current = false;
      setPin('');
      setErrorMessage(null);
      setSubmitting(false);
      setFocused(false);
      return;
    }
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [visible]);

  useEffect(() => {
    if (!visible || reduced) {
      caretOpacity.value = 1;
      return;
    }
    caretOpacity.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 520 }),
        withTiming(0, { duration: 520 }),
      ),
      -1,
      false,
    );
  }, [visible, reduced, caretOpacity]);

  const caretStyle = useAnimatedStyle(() => ({
    opacity: caretOpacity.value,
  }));

  useAndroidBack(110, visible, () => {
    if (!submitting && !submittingRef.current) {
      onClose();
    }
    return true;
  });

  if (!visible) return null;

  const dialogW = Math.min(560, Math.max(310, w - 48));
  const compact = dialogW < 420;
  const shortViewport = h < 520;
  const slotGap = compact ? 8 : 12;
  const horizontalPad = compact ? 22 : 34;
  const availableGridW = dialogW - horizontalPad * 2;
  const slotW = Math.min(62, Math.max(40, Math.floor((availableGridW - slotGap * (PIN_LENGTH - 1)) / PIN_LENGTH)));
  const slotH = Math.round(slotW * 1.12);
  const digitFontSize = Math.round(slotW * 0.56);
  const canSubmit = pin.length === PIN_LENGTH && !submitting;

  const handleChangeText = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, PIN_LENGTH);
    setPin(digits);
    if (errorMessage) {
      setErrorMessage(null);
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setErrorMessage(null);
    let shouldRefocus = false;
    try {
      const result = await onSubmit(pin);
      if (!mountedRef.current) return;
      if (result.ok) {
        onClose();
        return;
      }
      setErrorMessage(result.message || '接管失败，请重试。');
      shouldRefocus = true;
    } catch {
      if (!mountedRef.current) return;
      setErrorMessage('请求失败，请检查与主持电脑的连接后重试。');
      shouldRefocus = true;
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
        if (shouldRefocus) {
          setTimeout(() => {
            if (mountedRef.current) {
              inputRef.current?.focus();
            }
          }, 0);
        }
      }
    }
  };

  const slotBg = dark ? mix(c.bg, 0.92) : mix(c.soft, 0.95);
  const emptySlotBg = dark ? mix(c.bg, 0.65) : mix(c.soft, 0.65);
  const dangerTone = dark ? '#f0a08c' : '#a63621';
  const errorBg = mix(dangerTone, dark ? 0.16 : 0.11);
  const errorBorder = mix(dangerTone, dark ? 0.44 : 0.38);
  const errorInk = dark ? '#f5b8a8' : '#8c2817';

  return (
    <WebDialogContainer
      visible={visible}
      onClose={() => {
        if (!submitting) onClose();
      }}
      labelledBy={titleId}
      accessibilityLabel="接管管理员"
      testID="admin-takeover-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.topModal }]}
    >
      <BackdropBlur
        opacity={0.72}
        blurPx={12}
        onPress={() => {
          if (!submitting) onClose();
        }}
        label="关闭接管管理员弹窗"
      />
      <Rise
        from={20}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            maxHeight: Math.round(h * 0.9),
            backgroundColor: mix(c.pop, 0.96),
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        {/* 顶栏 */}
        <View
          style={[
            styles.header,
            shortViewport && styles.headerCompact,
            { paddingHorizontal: horizontalPad, borderBottomColor: c.hair },
          ]}
        >
          <View style={styles.headerTextWrap}>
            <Text
              id={titleId}
              nativeID={titleId}
              accessibilityRole="header"
              style={[styles.title, { color: c.ink }]}
            >
              接管管理员
            </Text>
            <Text style={[styles.subtitle, shortViewport && styles.subtitleCompact, { color: c.ink2 }]}>
              请输入电脑端显示的 6 位管理员接管码，校验通过后本机将接管控场权限。
            </Text>
          </View>
          <IconButton
            testID="admin-takeover-close-btn"
            icon="x"
            label="关闭"
            disabled={submitting}
            onPress={onClose}
          />
        </View>

        {/* 6 位分格输入区 */}
        <ScrollView
          testID="admin-takeover-body-scroll"
          keyboardShouldPersistTaps="handled"
          bounces={false}
          showsVerticalScrollIndicator={false}
          style={styles.bodyScroll}
          contentContainerStyle={[
            styles.body,
            shortViewport && styles.bodyCompact,
            { paddingHorizontal: horizontalPad },
          ]}
        >
          <View
            testID="admin-takeover-pin-boxes"
            style={[styles.pinRow, { gap: slotGap }]}
          >
            {Array.from({ length: PIN_LENGTH }, (_, idx) => {
              const digit = pin[idx] ?? '';
              const isActive = idx === pin.length || (pin.length === PIN_LENGTH && idx === PIN_LENGTH - 1);
              const showActiveBorder = (focused || pin.length < PIN_LENGTH) && isActive && !submitting;
              return (
                <View
                  key={idx}
                  pointerEvents="none"
                  style={[
                    styles.pinBox,
                    {
                      width: slotW,
                      height: slotH,
                      backgroundColor: digit || showActiveBorder ? slotBg : emptySlotBg,
                      borderWidth: showActiveBorder ? 2 : 1,
                      borderColor: showActiveBorder ? c.acc : digit ? c.controlBorder : c.hair,
                    },
                  ]}
                >
                  {digit ? (
                    <Text
                      style={[
                        styles.pinDigit,
                        {
                          fontSize: digitFontSize,
                          color: c.ink,
                        },
                      ]}
                    >
                      {digit}
                    </Text>
                  ) : showActiveBorder ? (
                    <Animated.View
                      style={[
                        styles.caret,
                        { height: Math.round(slotH * 0.44), backgroundColor: c.acc },
                        caretStyle,
                      ]}
                    />
                  ) : null}
                </View>
              );
            })}
            <TextInput
              ref={inputRef}
              testID="admin-takeover-pin-input"
              value={pin}
              onChangeText={handleChangeText}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              editable={!submitting}
              returnKeyType="done"
              onSubmitEditing={() => {
                void handleSubmit();
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              caretHidden={Platform.OS !== 'web'}
              accessibilityLabel="6位管理员接管码输入框"
              style={styles.hiddenInput}
            />
          </View>

          <Text style={[styles.hint, shortViewport && styles.hintCompact, { color: c.ink3 }]}>
            接管码 3 分钟内有效，连续输错 5 次将锁定
          </Text>

          {errorMessage ? (
            <LiveStatusRegion
              mode="alert"
              testID="admin-takeover-error"
              style={[
                styles.errorBanner,
                shortViewport && styles.errorBannerCompact,
                {
                  backgroundColor: errorBg,
                  borderColor: errorBorder,
                },
              ]}
            >
              <Text accessibilityRole="alert" style={[styles.errorText, { color: errorInk }]}>
                {errorMessage}
              </Text>
            </LiveStatusRegion>
          ) : null}
        </ScrollView>

        {/* 底部操作栏 */}
        <View
          style={[
            styles.footer,
            shortViewport && styles.footerCompact,
            {
              paddingHorizontal: horizontalPad,
              borderTopColor: c.hair,
              backgroundColor: mix(c.bg, dark ? 0.35 : 0.45),
            },
          ]}
        >
          <V2Pressable
            testID="admin-takeover-cancel-btn"
            feedback="soft"
            disabled={submitting}
            accessibilityRole="button"
            accessibilityLabel="取消"
            accessibilityState={{ disabled: submitting }}
            onPress={onClose}
            style={styles.cancelBtn}
          >
            <Text style={[styles.cancelText, { color: c.ink2 }]}>取消</Text>
          </V2Pressable>

          <V2Pressable
            testID="admin-takeover-submit-btn"
            feedback="scale"
            disabled={!canSubmit}
            accessibilityRole="button"
            accessibilityLabel={submitting ? '正在验证接管码' : '确认接管'}
            accessibilityState={{ disabled: !canSubmit, busy: submitting }}
            onPress={() => {
              void handleSubmit();
            }}
            style={[
              styles.submitBtn,
              {
                backgroundColor: c.acc,
              },
            ]}
          >
            {submitting ? (
              <View style={styles.submitLoadingRow}>
                <ActivityIndicator size="small" color={c.on} />
                <Text style={[styles.submitText, { color: c.on }]}>正在验证...</Text>
              </View>
            ) : (
              <Text style={[styles.submitText, { color: c.on }]}>确认接管</Text>
            )}
          </V2Pressable>
        </View>
      </Rise>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 14,
    paddingTop: 26,
    paddingBottom: 18,
    borderBottomWidth: 1,
  },
  headerCompact: {
    paddingTop: 14,
    paddingBottom: 12,
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: SONG,
    fontSize: 24,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  subtitle: {
    marginTop: 8,
    fontFamily: SONG,
    fontSize: 15,
    lineHeight: 22,
  },
  subtitleCompact: {
    marginTop: 4,
  },
  bodyScroll: {
    flexShrink: 1,
  },
  body: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  bodyCompact: {
    paddingVertical: 14,
  },
  pinRow: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinBox: {
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinDigit: {
    fontFamily: SONG,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  caret: {
    width: 2,
    borderRadius: 1,
  },
  hiddenInput: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.02,
    color: 'transparent',
  },
  hint: {
    marginTop: 18,
    fontFamily: SONG,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  hintCompact: {
    marginTop: 10,
  },
  errorBanner: {
    marginTop: 16,
    width: '100%',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorBannerCompact: {
    marginTop: 10,
    paddingVertical: 8,
  },
  errorText: {
    fontFamily: SONG,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 18,
    borderTopWidth: 1,
  },
  footerCompact: {
    paddingVertical: 12,
  },
  cancelBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  cancelText: {
    fontFamily: SONG,
    fontSize: 16,
    fontWeight: '500',
  },
  submitBtn: {
    paddingHorizontal: 28,
    paddingVertical: 11,
    borderRadius: 999,
    minWidth: 124,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  submitText: {
    fontFamily: SONG,
    fontSize: 16,
    fontWeight: '600',
  },
});
