import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { Button, Mark, T, Tap, TextTap } from './kit';
import { Field } from './ReaderTools';
import { MARK, SONG, useV3 } from './theme';

export const CODE_MAX = 128;
export const TEXT_MAX = 500;

export type SecretItem = { id: string; title: string; /** 主持人已经揭晓，不能再改 */ revealed?: boolean } & (
  | { kind: 'SecretText'; placeholder?: string }
  | { kind: 'Passcode' }
  | { kind: 'SecretChoice'; options: readonly string[]; allowMultiple?: boolean });

export interface SecretProps {
  items: readonly SecretItem[];
  drafts: Readonly<Record<string, string>>;
  selections: Readonly<Record<string, readonly string[]>>;
  activeIndex: number;
  onChangeIndex: (index: number) => void;
  expanded: boolean;
  submitted: boolean;
  /** 揭晓前还能改 */
  canEdit?: boolean;
  editing?: boolean;
  onStartEdit?: () => void;
  onCancelEdit?: () => void;
  sending?: boolean;
  online: boolean;
  error?: string | null;
  /** 收着时让开顶上的下载进度 */
  belowDownload?: boolean;
  submittedCount?: number;
  requiredCount?: number;
  onToggleExpanded: (expanded: boolean) => void;
  onChangeDraft: (id: string, value: string) => void;
  onToggleOption: (id: string, option: string) => void;
  onSubmit: () => void;
}

const answered = (item: SecretItem, p: SecretProps) => item.kind === 'SecretChoice' ? !!p.selections[item.id]?.length : !!p.drafts[item.id]?.trim();

/** 写私密答案（t31）。收着时是右上角一个按钮，铺开是整屏，只有题和写的地方。 */
export function Secret(p: SecretProps) {
  const { c, w, h, main, top, bottom, left, right } = useV3();
  const [nudge, setNudge] = useState(false);
  const inset = useKeyboardInset();
  const { items } = p;
  useEffect(() => { setNudge(false); }, [p.drafts, p.selections]);
  useAndroidBack(62, p.expanded, () => { if (!p.sending) p.onToggleExpanded(false); return true; });
  const pad = useAnimatedStyle(() => ({ paddingBottom: Math.max(bottom + (h < 700 ? 24 : 44), inset.value + 14) }), [bottom, h]);
  if (!items.length) return null;

  const index = Math.max(0, Math.min(items.length - 1, p.activeIndex)), item = items[index]!;
  const sealed = p.submitted && !p.editing;
  if (!p.expanded) {
    const label = p.submitted ? '答案交上去了' : items.some(x => x.kind === 'Passcode') ? '输入密码' : items.length === 1 && item.kind === 'SecretChoice' ? '秘密抉择' : `有 ${items.length} 道题，可以不答`;
    return (
      <View pointerEvents="box-none" style={[styles.closed, { top: main.top + (p.belowDownload && main.width < 760 ? 62 : 6), right: right + 24 }]}>
        <Tap testID="secret-toggle" accessibilityLabel={label} onPress={() => p.onToggleExpanded(true)} style={[styles.pill, { backgroundColor: p.submitted ? c.sf : MARK, borderColor: p.submitted ? c.ln : MARK }]}>
          <T bold style={!p.submitted && { color: '#17201c' }}>{label}</T>
        </Tap>
      </View>
    );
  }

  const go = (to: number) => { if (to >= 0 && to < items.length && !p.sending) { setNudge(false); p.onChangeIndex(to); } };
  const missing = items.findIndex(x => !answered(x, p));
  const submit = () => {
    if (missing < 0) return p.onSubmit();
    p.onChangeIndex(missing);
    setNudge(true);
  };
  const note = !p.online ? '断线了，写的都在，连上再交' : p.error || (nudge ? '这道还没写' : null);
  const swipe = Gesture.Pan().enabled(items.length > 1 && !sealed && !p.sending).activeOffsetX([-18, 18]).failOffsetY([-24, 24])
    .onEnd(e => { 'worklet'; if (Math.abs(e.translationX) > 48) runOnJS(go)(index + (e.translationX < 0 ? 1 : -1)); });
  const side = w < 600 ? 24 : Math.min(88, w * 0.074), size = w < 600 ? 30 : [...item.title].length > 40 ? 34 : 44;
  const locked = !!item.revealed || !!p.sending, draft = p.drafts[item.id] ?? '', chosen = p.selections[item.id] ?? [];
  const max = item.kind === 'Passcode' ? CODE_MAX : TEXT_MAX;
  return (
    <WebDialogContainer visible onClose={() => p.onToggleExpanded(false)} dismissible={!p.sending} accessibilityLabel={sealed ? '答案交上去了' : item.title} accessibilityViewIsModal testID="secret-overlay" style={[StyleSheet.absoluteFill, { zIndex: 60, backgroundColor: c.bg }]}>
      <Animated.View testID="secret-keyboard-avoid" style={[{ flex: 1, paddingTop: top + (h < 700 ? 28 : 84), paddingLeft: left + side, paddingRight: right + side }, pad]}>
        <GestureDetector gesture={swipe}>
          <ScrollView testID="secret-scroll" style={{ flex: 1, marginHorizontal: -4 }} contentContainerStyle={{ flexGrow: 1, paddingBottom: 20, paddingHorizontal: 4 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {sealed ? (
              <View testID="secret-done" style={{ flex: 1, justifyContent: 'center', gap: 14 }}>
                <T song bold size={size} style={{ lineHeight: size * 1.45 }}>交上去了</T>
                <T size={18} dim={2}>{!!p.requiredCount && p.requiredCount > 1 ? `只有主持人看得到。${p.requiredCount} 个人里交了 ${p.submittedCount ?? 0} 个` : '只有主持人看得到'}</T>
              </View>
            ) : <>
              <T size={18} dim={2} style={{ marginBottom: 14 }}>只有主持人看得到</T>
              <Text testID="secret-question" accessibilityRole="header" style={{ fontFamily: SONG, fontWeight: '700', fontSize: size, lineHeight: size * 1.45, color: c.fg }}>{item.title}</Text>
              {item.kind === 'SecretChoice' ? (
                <View testID="secret-options-list" accessibilityRole={item.allowMultiple ? undefined : 'radiogroup'} style={{ marginTop: 32, gap: 12, alignItems: 'flex-start' }}>
                  {item.options.map((option, k) => {
                    const on = chosen.includes(option);
                    return (
                      <Tap key={option} testID={`secret-opt-press-${k}`} accessibilityRole={item.allowMultiple ? 'checkbox' : 'radio'} accessibilityState={{ checked: on }} accessibilityLabel={option} disabled={locked} onPress={() => p.onToggleOption(item.id, option)}
                        style={[styles.option, { backgroundColor: on ? MARK : c.sf }]}><T song bold={on} size={26} style={[{ lineHeight: 38 }, on && { color: '#17201c' }]}>{option}</T></Tap>
                    );
                  })}
                  {item.allowMultiple && <T dim={2}>可以选几个</T>}
                </View>
              ) : (
                <View testID={item.kind === 'Passcode' ? 'secret-code' : undefined} style={[styles.box, { backgroundColor: c.sf, minHeight: item.kind === 'Passcode' ? 0 : Math.min(250, h * 0.28) }]}>
                  <Field key={item.id} testID={item.kind === 'Passcode' ? 'secret-code-input' : 'secret-text-input'} editable={!locked} value={draft} maxLength={max} accessibilityLabel={item.kind === 'Passcode' ? '输入密码' : item.title}
                    placeholder={item.kind === 'Passcode' ? '密码' : item.placeholder ?? '写在这里'} focusRingColor="transparent"
                    {...(item.kind === 'Passcode' ? { secureTextEntry: true, autoCorrect: false, autoCapitalize: 'none' as const } : { multiline: true, textAlignVertical: 'top' as const })}
                    onChangeText={text => p.onChangeDraft(item.id, (item.kind === 'Passcode' ? text.replace(/\s+/g, '') : text).slice(0, max))}
                    style={{ paddingHorizontal: 0, paddingVertical: 0, fontFamily: SONG, fontWeight: '500', fontSize: 28, lineHeight: item.kind === 'Passcode' ? undefined : 48, minHeight: 54 }} />
                </View>
              )}
              {item.kind !== 'SecretChoice' && draft.length > max * 0.8 && <T testID={item.kind === 'Passcode' ? 'secret-code-count' : 'secret-text-count'} dim={2} style={{ marginTop: 10, alignSelf: 'flex-end' }}>{`还能写 ${max - draft.length} 个字`}</T>}
              {item.revealed && <T dim={2} style={{ marginTop: 14 }}>已经揭晓，改不了了</T>}
            </>}
          </ScrollView>
        </GestureDetector>
        {!!note && !sealed && <View testID="secret-submit-error" accessibilityRole="alert" style={{ alignSelf: 'flex-start', marginBottom: 14, maxWidth: '100%' }}><Mark>{note}</Mark></View>}
        <View style={styles.foot}>
          {!sealed && items.length > 1 && <>
            <View accessible accessibilityLabel={`第 ${index + 1} 题，共 ${items.length} 题`} style={{ flexDirection: 'row' }}>
              {items.map((x, k) => (
                <Tap key={x.id} testID={`secret-dot-${k}`} accessibilityLabel={`第 ${k + 1} 题`} onPress={() => go(k)} hitSlop={{ top: 16, bottom: 16 }} style={{ paddingHorizontal: 6 }}>
                  <View style={{ width: k === index ? 30 : 10, height: 10, borderRadius: 5, backgroundColor: k === index ? c.fg : c.ln2 }} />
                </Tap>
              ))}
            </View>
            {index > 0 && <TextTap label="上一题" disabled={p.sending} onPress={() => go(index - 1)} />}
            {index < items.length - 1 && <TextTap label="下一题" disabled={p.sending} onPress={() => go(index + 1)} />}
          </>}
          <View style={{ flex: 1 }} />
          {p.editing && p.onCancelEdit && <TextTap testID="secret-cancel-edit-btn" label="不改了" disabled={p.sending} onPress={p.onCancelEdit} />}
          {sealed && p.canEdit && p.onStartEdit && <TextTap testID="secret-edit-btn" label="改答案" onPress={p.onStartEdit} />}
          {sealed ? <Button testID="secret-toggle" label="回去" onPress={() => p.onToggleExpanded(false)} /> : <>
            <TextTap testID="secret-toggle" label="先收起来" disabled={p.sending} onPress={() => p.onToggleExpanded(false)} />
            <Button testID="secret-submit-btn" label={p.sending ? '正在交' : '交上去'} disabled={!p.online || p.sending} onPress={submit} />
          </>}
        </View>
      </Animated.View>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  closed: { position: 'absolute', zIndex: 17 },
  pill: { minHeight: 48, paddingHorizontal: 20, borderRadius: 24, borderWidth: 1, justifyContent: 'center' },
  option: { minHeight: 64, paddingHorizontal: 26, paddingVertical: 12, borderRadius: 18, justifyContent: 'center' },
  box: { marginTop: 34, borderRadius: 24, paddingVertical: 24, paddingHorizontal: 32, flexDirection: 'row' },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 8 },
});
