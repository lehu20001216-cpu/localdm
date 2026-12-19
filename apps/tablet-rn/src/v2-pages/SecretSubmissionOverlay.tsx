import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, type TextInput } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { APP_MOTION } from '../theme/appMotion';
import { Capsule, IconButton, Rise, TextButton, V2Pressable, V2TextInput } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SONG, useV2 } from '../v2/theme';
import { BackdropBlur, FloatingPill, PageDots, V2RoundButton } from './kitExtra';

export const PASSCODE_MAX_LENGTH = 128;
export const SECRET_TEXT_MAX_LENGTH = 500;

export type SecretQuestionItem =
  | {
      id: string;
      kind: 'SecretText';
      title: string;
      placeholder?: string;
      revealed?: boolean;
    }
  | {
      id: string;
      kind: 'Passcode';
      title: string;
      revealed?: boolean;
    }
  | {
      id: string;
      kind: 'SecretChoice';
      title: string;
      options: readonly string[];
      allowMultiple?: boolean;
      revealed?: boolean;
    };

export interface SecretSubmissionProps {
  items: readonly SecretQuestionItem[];
  /** 已保存的文字/密码草稿：key 为 questionId */
  drafts: Readonly<Record<string, string>>;
  /** 已保存的选项草稿：key 为 questionId */
  selections: Readonly<Record<string, readonly string[]>>;
  /** 受控当前题索引（与 SecretSubmissionCard 报错跳转联动）；不传时内部自管 */
  activeIndex?: number;
  onChangeIndex?: (index: number) => void;
  expanded: boolean;
  submitted: boolean;
  /** 揭晓前允许修改已提交答案 */
  canEdit?: boolean;
  editing?: boolean;
  onStartEdit?: () => void;
  onCancelEdit?: () => void;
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

function isItemReady(
  item: SecretQuestionItem,
  drafts: Readonly<Record<string, string>>,
  selections: Readonly<Record<string, readonly string[]>>,
): boolean {
  if (item.kind === 'SecretChoice') return (selections[item.id]?.length ?? 0) > 0;
  const val = (drafts[item.id] ?? '').trim();
  const maxLen = item.kind === 'Passcode' ? PASSCODE_MAX_LENGTH : SECRET_TEXT_MAX_LENGTH;
  return val.length > 0 && val.length <= maxLen;
}

/** 私密答题悬浮胶囊与全屏专注作答面板（支持多题左右翻题、草稿保留、最长 128 位密码与 500 字简答、揭晓前修改）。 */
export function SecretSubmissionOverlay(p: SecretSubmissionProps) {
  const { c, w, tall, dt, db } = useV2();
  const keyboardInset = useKeyboardInset();
  const [localIndex, setLocalIndex] = useState(0);
  const [emptyHint, setEmptyHint] = useState(false);
  const [textFocused, setTextFocused] = useState(false);
  const [codeFocused, setCodeFocused] = useState(false);
  const passcodeInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const isControlledIndex = typeof p.activeIndex === 'number';
  const rawIndex = isControlledIndex ? p.activeIndex! : localIndex;
  const index = p.items.length > 0 ? Math.max(0, Math.min(p.items.length - 1, rawIndex)) : 0;

  const setActiveIndex = (next: number) => {
    const clamped = Math.max(0, Math.min(p.items.length - 1, next));
    if (!isControlledIndex) setLocalIndex(clamped);
    p.onChangeIndex?.(clamped);
  };

  const keyboardPadStyle = useAnimatedStyle(() => ({
    paddingBottom: keyboardInset.value > 0 ? Math.max(db, keyboardInset.value + 12) : db,
  }), [db, keyboardInset]);

  useEffect(() => {
    setEmptyHint(false);
  }, [p.drafts, p.selections]);

  useEffect(() => {
    if (!isControlledIndex && localIndex >= p.items.length) {
      setLocalIndex(Math.max(0, p.items.length - 1));
    }
  }, [isControlledIndex, localIndex, p.items.length]);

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

  const sealed = p.submitted && !p.editing;
  const current = p.items[index] ?? p.items[0]!;
  const draft = p.drafts[current.id] ?? '';
  const selected = p.selections[current.id] ?? [];
  const itemLocked = Boolean(current.revealed) || Boolean(p.sending);

  const canStep = p.items.length > 1 && !sealed && !p.sending;
  const step = (delta: number) => {
    if (!canStep) return;
    setEmptyHint(false);
    setActiveIndex(index + delta);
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

  const firstIncompleteIndex = p.items.findIndex(item => !isItemReady(item, p.drafts, p.selections));
  const allReady = firstIncompleteIndex === -1;
  const submitDisabled = sealed || !p.online;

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
    <WebDialogContainer
      visible={p.expanded}
      onClose={() => p.onToggleExpanded(false)}
      dismissible={!p.sending}
      accessibilityLabel={p.submitted ? '已私密提交' : current.title}
      accessibilityViewIsModal
      testID="secret-overlay"
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
    >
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
            {sealed ? (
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
                {p.canEdit && p.onStartEdit && (
                  <View style={{ marginTop: 24 }}>
                    <Capsule>
                      <TextButton
                        testID="secret-edit-btn"
                        text="修改答案"
                        label="修改答案"
                        onPress={p.onStartEdit}
                        style={{ paddingHorizontal: 20 }}
                      />
                    </Capsule>
                  </View>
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
                  <View testID="secret-options-list" style={{ width: '100%', marginTop: 30, gap: 6 }}>
                    {(current.options ?? []).map((opt, idx) => {
                      const on = selected.includes(opt);
                      return (
                        <V2Pressable
                          key={opt}
                          testID={`secret-opt-press-${idx}`}
                          feedback="soft"
                          accessibilityRole={current.allowMultiple ? 'checkbox' : 'radio'}
                          accessibilityLabel={opt}
                          accessibilityState={{ checked: on }}
                          disabled={itemLocked}
                          onPress={() => { if (!itemLocked) p.onToggleOption(current.id, opt); }}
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
                        </V2Pressable>
                      );
                    })}
                  </View>
                )}

                {current.kind === 'SecretText' && (
                  <View style={{ width: '100%', alignItems: 'center' }}>
                    <V2TextInput
                      testID="secret-text-input"
                      multiline
                      editable={!itemLocked}
                      value={draft}
                      onChangeText={val => p.onChangeDraft(current.id, val.slice(0, SECRET_TEXT_MAX_LENGTH))}
                      onFocusChange={setTextFocused}
                      maxLength={SECRET_TEXT_MAX_LENGTH}
                      placeholder={current.placeholder ?? '写下你的回答'}
                      placeholderTextColor={c.ink3}
                      accessibilityLabel="秘密回答"
                      style={[
                        styles.textArea,
                        {
                          color: c.ink,
                          borderBottomColor: textFocused || draft.length > 0 ? c.acc : c.ink3,
                        },
                      ]}
                    />
                    <Text
                      testID="secret-text-count"
                      style={[styles.charCounter, { color: c.ink3 }]}
                    >
                      {draft.length} / {SECRET_TEXT_MAX_LENGTH}
                    </Text>
                  </View>
                )}

                {current.kind === 'Passcode' && (
                  <View
                    testID="secret-code"
                    style={styles.codeBox}
                  >
                    <V2TextInput
                      ref={passcodeInputRef}
                      testID="secret-code-input"
                      value={draft}
                      editable={!itemLocked}
                      onChangeText={val => p.onChangeDraft(current.id, val.replace(/\s+/g, '').slice(0, PASSCODE_MAX_LENGTH))}
                      onFocusChange={setCodeFocused}
                      autoCorrect={false}
                      autoCapitalize="none"
                      secureTextEntry
                      maxLength={PASSCODE_MAX_LENGTH}
                      placeholder="输入密码"
                      placeholderTextColor={c.ink3}
                      accessibilityLabel="输入密码"
                      style={[
                        styles.codeInput,
                        {
                          color: c.ink,
                          borderBottomColor: codeFocused || draft.length > 0 ? c.acc : c.ink3,
                        },
                      ]}
                    />
                    <Text
                      testID="secret-code-count"
                      style={[styles.charCounter, { color: c.ink3 }]}
                    >
                      {draft.length} / {PASSCODE_MAX_LENGTH}
                    </Text>
                  </View>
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
                    {p.submitted && p.editing && p.onCancelEdit && (
                      <TextButton
                        testID="secret-cancel-edit-btn"
                        text="取消修改"
                        label="取消修改"
                        disabled={Boolean(p.sending)}
                        onPress={p.onCancelEdit}
                        style={{ paddingHorizontal: 12 }}
                      />
                    )}
                    <V2RoundButton
                      testID="secret-submit-btn"
                      text={p.sending ? '提交中' : '提交'}
                      label={p.sending ? '提交中，正在私密提交' : '提交，私密提交'}
                      size={96}
                      fontSize={p.sending ? 18 : 21}
                      disabled={submitDisabled}
                      busy={Boolean(p.sending)}
                      hollow={!allReady && !p.sending ? true : undefined}
                      onPress={() => {
                        if (!allReady) {
                          if (firstIncompleteIndex >= 0 && firstIncompleteIndex !== index) {
                            setActiveIndex(firstIncompleteIndex);
                          }
                          setEmptyHint(true);
                          return;
                        }
                        p.onSubmit();
                      }}
                    />
                  </View>
                </View>
              </View>
            )}
              </Rise>
            </View>
          </GestureDetector>
        </ScrollView>
      </Animated.View>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  closeBtn: { position: 'absolute', zIndex: V2_LAYERS.modalClose },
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
  },
  charCounter: {
    marginTop: 8,
    fontFamily: SONG,
    fontSize: 14,
    lineHeight: 20,
    alignSelf: 'flex-end',
  },
  codeBox: {
    width: '100%',
    marginTop: 34,
    alignItems: 'center',
  },
  codeInput: {
    width: '100%',
    minHeight: 68,
    paddingVertical: 12,
    borderBottomWidth: 1.5,
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 24,
    lineHeight: 36,
    textAlign: 'center',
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
  footerRight: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12 },
  pagerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
