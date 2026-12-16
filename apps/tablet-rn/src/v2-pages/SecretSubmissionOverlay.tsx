import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, Rise, RoundButton } from '../v2/kit';
import { SONG, useV2 } from '../v2/theme';
import { BackdropBlur, FloatingPill, PageDots } from './kitExtra';

export type SecretQuestionItem =
  | {
      id: string;
      kind: 'SecretText';
      title: string;
      placeholder?: string;
    }
  | {
      id: string;
      kind: 'Passcode';
      title: string;
    }
  | {
      id: string;
      kind: 'SecretChoice';
      title: string;
      options: readonly string[];
      allowMultiple?: boolean;
    };

export interface SecretSubmissionProps {
  items: readonly SecretQuestionItem[];
  /** 已保存的文字/密码草稿：key 为 questionId */
  drafts: Readonly<Record<string, string>>;
  /** 已保存的选项草稿：key 为 questionId */
  selections: Readonly<Record<string, readonly string[]>>;
  expanded: boolean;
  submitted: boolean;
  sending?: boolean;
  online: boolean;
  error?: string | null;
  belowDownload?: boolean;
  submittedCount?: number;
  requiredCount?: number;
  onToggleExpanded: (expanded: boolean) => void;
  onChangeDraft: (id: string, value: string) => void;
  onToggleOption: (id: string, option: string) => void;
  onSubmit: () => void;
}

/** 私密答题悬浮胶囊与全屏专注作答面板（支持多题左右翻题、草稿保留、4 位密码掩码与秘密抉择）。 */
export function SecretSubmissionOverlay(p: SecretSubmissionProps) {
  const { c, w, tall, dt, db } = useV2();
  const keyboardInset = useKeyboardInset();
  const [index, setIndex] = useState(0);
  const [emptyHint, setEmptyHint] = useState(false);
  const passcodeInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const keyboardPadStyle = useAnimatedStyle(() => ({
    paddingBottom: keyboardInset.value > 0 ? Math.max(db, keyboardInset.value + 12) : db,
  }), [db, keyboardInset]);

  useEffect(() => {
    setEmptyHint(false);
  }, [p.drafts, p.selections, index]);

  useEffect(() => {
    if (index >= p.items.length) setIndex(Math.max(0, p.items.length - 1));
  }, [index, p.items.length]);

  useAndroidBack(62, p.expanded, () => {
    p.onToggleExpanded(false);
    return true;
  });

  if (!p.items.length) return null;

  const hasPasscode = p.items.some(it => it.kind === 'Passcode');
  const hasChoice = p.items.some(it => it.kind === 'SecretChoice');
  const collapsedTitle = p.submitted
    ? '已私密提交'
    : hasPasscode
      ? '输入密码'
      : hasChoice && p.items.length === 1
        ? '秘密抉择'
        : `有 ${p.items.length} 道题，可以不答`;

  const current = p.items[index] ?? p.items[0]!;
  const draft = p.drafts[current.id] ?? '';
  const selected = p.selections[current.id] ?? [];

  const canStep = p.items.length > 1 && !p.submitted && !p.sending;
  const step = (delta: number) => {
    if (!canStep) return;
    const next = Math.max(0, Math.min(p.items.length - 1, index + delta));
    setIndex(next);
  };

  const swipe = Gesture.Pan()
    .enabled(canStep)
    .activeOffsetX([-18, 18])
    .failOffsetY([-24, 24])
    .onEnd(e => {
      if (Math.abs(e.translationX) > 48) {
        runOnJS(step)(e.translationX < 0 ? 1 : -1);
      }
    });

  const allReady = p.items.every(item => {
    if (item.kind === 'SecretChoice') return (p.selections[item.id]?.length ?? 0) > 0;
    const val = (p.drafts[item.id] ?? '').trim();
    return item.kind === 'Passcode' ? val.length === 4 : val.length > 0;
  });
  const submitBlocked = p.submitted || Boolean(p.sending) || !p.online;

  const leftHint = !p.online
    ? '网络连接异常，草稿已保留，请稍后重试'
    : p.error
      ? p.error
      : emptyHint
        ? '请先填完再提交'
        : '只有主持人看得到';
  const leftIsError = !p.online || Boolean(p.error) || emptyHint;

  if (!p.expanded) {
    return (
      <FloatingPill
        top={(p.belowDownload ? 130 : 74) + dt}
        testID="secret-toggle"
        label={collapsedTitle}
        onPress={() => p.onToggleExpanded(true)}
      >
        <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink }}>{collapsedTitle}</Text>
      </FloatingPill>
    );
  }

  const cardW = Math.min(tall ? 660 : 760, w - 48);

  return (
    <View accessibilityViewIsModal testID="secret-overlay" style={[StyleSheet.absoluteFill, styles.center, { zIndex: 62 }]}>
      <BackdropBlur opacity={0.92} blurPx={26} onPress={() => p.onToggleExpanded(false)} label="收起私密答题" />
      <View style={[styles.closeBtn, { top: 20 + dt, right: 34 }]}>
        <IconButton testID="secret-toggle" icon="x" label="收起" onPress={() => p.onToggleExpanded(false)} />
      </View>

      <Animated.View
        testID="secret-keyboard-avoid"
        pointerEvents="box-none"
        style={[styles.modalAvoid, { paddingTop: 24 + dt }, keyboardPadStyle]}
      >
        <ScrollView
          testID="secret-scroll"
          style={[styles.modalScroll, { width: cardW }]}
          contentContainerStyle={styles.modalScrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
        >
          <GestureDetector gesture={swipe}>
            <View collapsable={false} style={{ width: '100%', alignItems: 'center' }}>
              <Rise from={22} duration={APP_MOTION.ringEnter.duration} style={{ width: '100%', alignItems: 'center' }}>
            {p.submitted ? (
              <View testID="secret-sealed" style={{ alignItems: 'center', width: '100%' }}>
                <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 38, lineHeight: 59, color: c.ink, textAlign: 'center' }}>
                  已提交
                </Text>
                <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 19, color: c.ink2, marginTop: 10 }}>
                  只有主持人可见
                </Text>
                {typeof p.submittedCount === 'number' && typeof p.requiredCount === 'number' && p.requiredCount > 0 && (
                  <Text style={{ fontFamily: SONG, fontSize: 15, color: c.ink3, marginTop: 8 }}>
                    {p.submittedCount} / {p.requiredCount}
                  </Text>
                )}
              </View>
            ) : (
              <View style={{ width: '100%', alignItems: 'center' }}>
                <View style={styles.questionBox}>
                  <Text
                    testID="secret-question"
                    style={{
                      fontFamily: SONG,
                      fontWeight: '600',
                      fontSize: 38,
                      lineHeight: 59,
                      color: c.ink,
                      textAlign: 'center',
                    }}
                  >
                    {current.title}
                  </Text>
                </View>

                {current.kind === 'SecretChoice' && (
                  <ScrollView style={{ maxHeight: 300, width: '100%', marginTop: 30 }} contentContainerStyle={{ gap: 6 }}>
                    {current.options.map((opt, idx) => {
                      const on = selected.includes(opt);
                      return (
                        <Pressable
                          key={opt}
                          testID={`secret-opt-press-${idx}`}
                          accessibilityRole="button"
                          accessibilityLabel={opt}
                          accessibilityState={{ selected: on }}
                          onPress={() => p.onToggleOption(current.id, opt)}
                          style={styles.optionRow}
                        >
                          <Text
                            style={{
                              fontFamily: SONG,
                              fontSize: on ? 32 : 27,
                              lineHeight: on ? 42 : 36,
                              fontWeight: on ? '700' : '500',
                              color: on ? c.acc : c.ink2,
                              textAlign: 'center',
                            }}
                          >
                            {opt}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}

                {current.kind === 'SecretText' && (
                  <TextInput
                    testID="secret-text-input"
                    multiline
                    editable={!p.sending}
                    value={draft}
                    onChangeText={val => p.onChangeDraft(current.id, val.slice(0, 60))}
                    maxLength={60}
                    placeholder={current.placeholder ?? '写下你的回答'}
                    placeholderTextColor={c.ink3}
                    accessibilityLabel="秘密回答"
                    style={[
                      styles.textArea,
                      {
                        color: c.ink,
                        borderBottomColor: draft.length > 0 ? c.acc : c.ink3,
                      },
                    ]}
                  />
                )}

                {current.kind === 'Passcode' && (
                  <Pressable
                    testID="secret-code"
                    accessibilityRole="button"
                    accessibilityLabel={`输入密码，已输入 ${draft.length} 位`}
                    onPress={() => passcodeInputRef.current?.focus()}
                    style={styles.codeRow}
                  >
                    {[0, 1, 2, 3].map(slot => {
                      const active = slot === draft.length && !p.submitted;
                      const filled = slot < draft.length;
                      return (
                        <View
                          key={slot}
                          style={[
                            styles.codeSlot,
                            { borderBottomColor: active ? c.acc : c.ink3 },
                          ]}
                        >
                          {filled ? (
                            <View style={[styles.codeDot, { backgroundColor: c.ink }]} />
                          ) : active ? (
                            <View style={[styles.codeCaret, { backgroundColor: c.acc }]} />
                          ) : null}
                        </View>
                      );
                    })}
                    <TextInput
                      ref={passcodeInputRef}
                      testID="secret-code-input"
                      value={draft}
                      editable={!p.sending}
                      onChangeText={val => p.onChangeDraft(current.id, val.replace(/\s+/g, '').slice(0, 4))}
                      autoCorrect={false} autoCapitalize="none" secureTextEntry
                      maxLength={4}
                      accessibilityLabel="输入密码"
                      style={styles.hiddenCodeInput}
                    />
                  </Pressable>
                )}

                <View style={styles.footer}>
                  <View style={styles.footerLeft}>
                    <Text
                      testID={leftIsError ? 'secret-submit-error' : undefined}
                      accessibilityRole={leftIsError ? 'alert' : 'text'}
                      style={{
                        fontFamily: SONG,
                        fontWeight: '500',
                        fontSize: 17,
                        color: leftIsError ? c.acc : c.ink2,
                        textAlign: 'left',
                      }}
                    >
                      {leftHint}
                    </Text>
                  </View>

                  <View style={styles.footerMid}>
                    {p.items.length > 1 && (
                      <View style={styles.pagerRow}>
                        <IconButton icon="prv" label="上一题" disabled={index === 0 || p.sending} onPress={() => step(-1)} />
                        <PageDots total={p.items.length} current={index} label={`第 ${index + 1} 题，共 ${p.items.length} 题`} />
                        <IconButton icon="nxt" label="下一题" disabled={index >= p.items.length - 1 || p.sending} onPress={() => step(1)} />
                      </View>
                    )}
                  </View>

                  <View style={styles.footerRight}>
                    {submitBlocked ? (
                      <Pressable
                        testID="secret-submit-btn"
                        disabled
                        accessibilityRole="button"
                        accessibilityLabel="私密提交"
                        accessibilityState={{ disabled: true, busy: !!p.sending }}
                        style={[styles.disabledSubmitBtn, { borderColor: c.ink3 }]}
                      >
                        <Text allowFontScaling={false} style={[styles.disabledSubmitText, { color: c.ink3 }]}>
                          提交
                        </Text>
                      </Pressable>
                    ) : (
                      <RoundButton
                        testID="secret-submit-btn"
                        text="提交"
                        label="私密提交"
                        size={96}
                        fontSize={21}
                        onPress={() => {
                          if (!allReady) {
                            setEmptyHint(true);
                            return;
                          }
                          p.onSubmit();
                        }}
                      />
                    )}
                  </View>
                </View>
              </View>
            )}
              </Rise>
            </View>
          </GestureDetector>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  closeBtn: { position: 'absolute', zIndex: 63 },
  modalAvoid: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' },
  modalScroll: { flexGrow: 0, flexShrink: 1, maxWidth: '100%', maxHeight: '100%' },
  modalScrollContent: { alignItems: 'center', paddingVertical: 16 },
  questionBox: { minHeight: 118, justifyContent: 'center', width: '100%' },
  optionRow: {
    minHeight: 68,
    paddingVertical: 10,
    paddingHorizontal: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  textArea: {
    width: '100%',
    height: 120,
    marginTop: 34,
    borderBottomWidth: 1.5,
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 24,
    lineHeight: 40,
    textAlign: 'center',
    textAlignVertical: 'center',
    outlineStyle: 'none',
  } as object,
  codeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 20,
    marginTop: 40,
    position: 'relative',
  },
  codeSlot: {
    width: 92,
    height: 124,
    borderBottomWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  codeCaret: {
    width: 2,
    height: 70,
  },
  hiddenCodeInput: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    opacity: 0.01,
    fontSize: 20,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginTop: 44,
    minHeight: 104,
  },
  footerLeft: { flex: 1, alignItems: 'flex-start', paddingRight: 12 },
  footerMid: { alignItems: 'center', justifyContent: 'center' },
  footerRight: { flex: 1, alignItems: 'flex-end' },
  pagerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  disabledSubmitBtn: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledSubmitText: {
    fontFamily: SONG,
    fontWeight: '700',
    fontSize: 21,
    letterSpacing: 1.26,
  },
});
