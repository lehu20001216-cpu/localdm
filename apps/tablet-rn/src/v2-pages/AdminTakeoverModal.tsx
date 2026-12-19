import React, { useEffect, useId, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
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
import { LiveStatusRegion, Rise, TextButton, V2CodeInput, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, useV2 } from '../v2/theme';
import { BackdropBlur } from './kitExtra';

const PIN_LENGTH = 6;

export interface AdminTakeoverModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (pin: string) => Promise<AdminTakeoverResult>;
}

/**
 * 管理员接管码弹窗（按第二版确认框 .dg.m 与连接页分格输入 .rm 统一外观）：
 * 标题 h2、一行说明/错误提示 p、6 位下划线分格输入、底部「取消」文字按钮 + 圆形主按钮「接管」。
 */
export function AdminTakeoverModal({ visible, onClose, onSubmit }: AdminTakeoverModalProps) {
  const { c, w, h, dark, reduced } = useV2();
  const titleId = useId();
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const [pin, setPin] = useState('');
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

  const dialogW = Math.min(520, Math.max(310, w - 48));
  const compact = dialogW < 420;
  const shortViewport = h < 520;
  const horizontalPad = compact ? 22 : 44;
  const slotGap = compact ? 8 : 12;
  const availableGridW = dialogW - horizontalPad * 2;
  const slotW = Math.min(62, Math.max(36, Math.floor((availableGridW - slotGap * (PIN_LENGTH - 1)) / PIN_LENGTH)));
  const slotH = Math.round(slotW * 1.24);
  const digitFontSize = Math.round(slotW * 0.72);
  const caretHeight = Math.round(slotH * 0.56);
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

  const errorInk = dark ? '#f0a08c' : '#a63621';

  return (
    <WebDialogContainer
      visible={visible}
      onClose={() => {
        if (!submitting) onClose();
      }}
      labelledBy={titleId}
      accessibilityLabel="输入管理员接管码"
      testID="admin-takeover-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.topModal }]}
    >
      <BackdropBlur
        opacity={0.62}
        blurPx={12}
        onPress={() => {
          if (!submitting) onClose();
        }}
        label="关闭输入管理员接管码弹窗"
      />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          shortViewport && styles.dialogCompact,
          {
            width: dialogW,
            maxHeight: Math.round(h * 0.9),
            paddingHorizontal: horizontalPad,
            backgroundColor: c.pop,
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        {/* 标题 h2 */}
        <Text
          id={titleId}
          nativeID={titleId}
          accessibilityRole="header"
          style={[styles.title, shortViewport && styles.titleCompact, { color: c.ink }]}
        >
          输入管理员接管码
        </Text>

        {/* 主体：说明行（码错时在此显示一行错误）+ 6 位分格下划线输入（.rm） */}
        <ScrollView
          testID="admin-takeover-body-scroll"
          keyboardShouldPersistTaps="handled"
          bounces={false}
          showsVerticalScrollIndicator={false}
          style={styles.bodyScroll}
          contentContainerStyle={[
            styles.body,
            shortViewport && styles.bodyCompact,
          ]}
        >
          {errorMessage ? (
            <LiveStatusRegion mode="alert" testID="admin-takeover-error" style={styles.descWrap}>
              <Text accessibilityRole="alert" style={[styles.desc, { color: errorInk }]}>
                {errorMessage}
              </Text>
            </LiveStatusRegion>
          ) : (
            <Text style={[styles.desc, { color: c.ink2 }]}>
              输入电脑端显示的 6 位接管码，3 分钟有效。
            </Text>
          )}

          <V2CodeInput
            ref={inputRef}
            testID="admin-takeover-pin-boxes"
            inputTestID="admin-takeover-pin-input"
            value={pin}
            onChangeText={handleChangeText}
            length={PIN_LENGTH}
            maxLength={null}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            returnKeyType="done"
            onSubmitEditing={() => {
              void handleSubmit();
            }}
            editable={!submitting}
            showCaret={!submitting}
            caretStyle={caretStyle}
            slotWidth={slotW}
            slotHeight={slotH}
            charFontSize={digitFontSize}
            caretHeight={caretHeight}
            containerStyle={[styles.pinRow, { gap: slotGap }]}
            focusRingColor="transparent"
            accessibilityLabel="6位管理员接管码输入框"
          />
        </ScrollView>

        {/* 底部操作：取消文字按钮 + 圆形主按钮 cta */}
        <View style={[styles.actions, shortViewport && styles.actionsCompact]}>
          <TextButton
            testID="admin-takeover-cancel-btn"
            text="取消"
            label="取消"
            disabled={submitting}
            onPress={onClose}
            textStyle={styles.cancelText}
          />

          <V2Pressable
            testID="admin-takeover-submit-btn"
            feedback="scale"
            disabled={!canSubmit}
            accessibilityRole="button"
            accessibilityLabel={submitting ? '正在验证接管码' : '接管'}
            accessibilityState={{ disabled: !canSubmit, busy: submitting }}
            onPress={() => {
              void handleSubmit();
            }}
            style={[
              styles.ctaBtn,
              {
                backgroundColor: c.acc,
              },
            ]}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={c.on} />
            ) : (
              <Text style={[styles.ctaText, { color: c.on }]}>接管</Text>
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
    maxWidth: '92%',
    borderRadius: 28,
    paddingTop: 42,
    paddingBottom: 30,
    alignItems: 'center',
  },
  dialogCompact: {
    paddingTop: 18,
    paddingBottom: 14,
  },
  title: {
    fontFamily: SONG,
    fontSize: 30,
    lineHeight: 40,
    fontWeight: '600',
    textAlign: 'center',
  },
  titleCompact: {
    fontSize: 24,
    lineHeight: 32,
  },
  bodyScroll: {
    flexShrink: 1,
    width: '100%',
  },
  body: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  bodyCompact: {
    paddingVertical: 14,
  },
  descWrap: {
    width: '100%',
    alignItems: 'center',
  },
  desc: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 18,
    lineHeight: 32,
    textAlign: 'center',
  },
  pinRow: {
    marginTop: 22,
    justifyContent: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 40,
    marginTop: 12,
  },
  actionsCompact: {
    marginTop: 8,
  },
  cancelText: {
    fontSize: 18,
  },
  ctaBtn: {
    width: 104,
    height: 104,
    borderRadius: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: {
    fontFamily: SONG,
    fontWeight: '700',
    fontSize: 21,
  },
});
