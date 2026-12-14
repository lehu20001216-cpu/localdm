import { ActionPressable } from './ActionPressable';
import { SHAPE } from '../theme/tokens';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { GlassSurface } from './GlassSurface';
import type { TabletSubmissionItem } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT } from '../theme/tokens';
import { SPACE, COLORS, alpha as designAlpha, del, dur } from '../theme/design';
import type { MotionName } from '../theme/design';
import { bezierParams, easingSpec } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation, designTransition } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';

const SEAL_CIRC = 138.2; // 2 * pi * 22
const SHORT_CIRC = 100.5; // 2 * pi * 16

/** 采样三次贝塞尔曲线 Y 值（Newton-Raphson 近似），用于 SVG ring 平滑动画。 */
function cubicBezierY(t: number, p1x: number, p1y: number, p2x: number, p2y: number): number {
  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;
  let u = t;
  for (let i = 0; i < 6; i++) {
    const x = ((ax * u + bx) * u + cx) * u - t;
    const dx = (3 * ax * u + 2 * bx) * u + cx;
    if (Math.abs(x) < 1e-4 || Math.abs(dx) < 1e-5) break;
    u = Math.max(0, Math.min(1, u - x / dx));
  }
  return ((ay * u + by) * u + cy) * u;
}

/**
 * 进度钳位：spec 的关键帧在 50% 就到终值（过冲被关键帧裁掉），而 Reanimated 的贝塞尔
 * 会按 y>1 过冲。用同一条设计曲线、把进度钳在 [0,1]，才与 spec 的采样值一致。
 */
export interface OverlaySecretPanelProps {
  primary: TabletSubmissionItem;
  secondary: TabletSubmissionItem | null;
  extraShortItems?: TabletSubmissionItem[];
  extraDrafts?: Record<string, string>;
  selected: string[];
  draftVal: string;
  maskedCount: number;
  sent: boolean;
  online: boolean;
  sending: boolean;
  error?: string | null;
  onPickOption: (opt: string) => void;
  onChangeCode: (txt: string) => void;
  onChangeShort: (txt: string) => void;
  onChangeExtraShort?: (submissionId: string, txt: string) => void;
  onSubmit: () => void;
}

/** sM / t7s6 全屏聚焦态秘密提交悬浮卡：支持选择+PIN 掩码、短答字数环及 88px 收缩回执态。 */
export function OverlaySecretPanel({
  primary,
  secondary,
  extraShortItems,
  extraDrafts,
  selected,
  draftVal,
  maskedCount,
  sent,
  online,
  sending,
  error,
  onPickOption,
  onChangeCode,
  onChangeShort,
  onChangeExtraShort,
  onSubmit,
}: OverlaySecretPanelProps) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const isChoice = primary.kind === 'SecretChoice';
  const showPasscode = isChoice || primary.kind === 'Passcode';
  const isShortAnswer = primary.kind === 'SecretText';
  /**
   * 场景语义名：同一张悬浮卡在两张设计稿里各有一组同名同值的动效——
   * 多选题（sM）与私密简答（t7s6）。组件按 primary.kind 选本场景那一组，
   * 数值完全一致（见 spec 的 motion 段），不是演示分支。
   */
  const motion = {
    bodyFade: (isShortAnswer ? 't7s6.bodyFade' : 'common.fade') as MotionName,
    panelSnap: 'common.snap700' as MotionName,
    panelTop: 'common.snapTop' as MotionName,
    sealedIn: (isShortAnswer ? 't7s6.sealedIn' : 'sM.sealedIn') as MotionName,
    ringFill: (isShortAnswer ? 't7s6.ringFill' : 'sM.ringFill') as MotionName,
    countRing: 't7s6.countRing' as MotionName,
    focus: 't7s6.focus' as MotionName,
    ctaFade: 'sM.ctaFade' as MotionName,
    ctaTint: 'sM.ctaTint' as MotionName,
  };
  const [contentH, setContentH] = useState(410); // 设计稿 sM 面板初始高度（measure 只做微调）

  const hasExtraShorts = Boolean(extraShortItems && extraShortItems.length > 0);
  const panelStyle = {
    top: sent ? (isShortAnswer ? 310 : 300) : (hasExtraShorts ? 96 : isShortAnswer ? 174 : 132),
    height: sent ? 88 : contentH,
    maxHeight: sent ? undefined : ('84%' as const),
  };
  const panelMotion = designTransition(['top', 'height'], {
    duration: [dur(motion.panelTop), dur(motion.panelSnap)],
    timingFunction: [easingSpec(motion.panelTop), easingSpec(motion.panelSnap)],
    reducedMotion,
  });
  const bodyMotion = designTransition(['opacity'], {
    duration: [dur(motion.bodyFade)],
    timingFunction: [easingSpec(motion.bodyFade)],
    reducedMotion,
  });
  const sealedMotion = designTransition(['opacity'], {
    duration: [dur(motion.sealedIn)],
    timingFunction: [easingSpec(motion.sealedIn)],
    delay: [del(motion.sealedIn)],
    reducedMotion,
  });

  const targetRatio = primary.requiredCount > 0 ? primary.submittedCount / primary.requiredCount : 0;
  const [animRing, setAnimRing] = useState(targetRatio);
  const ringRef = useRef(targetRatio);

  useEffect(() => {
    if (reducedMotion || Math.abs(targetRatio - ringRef.current) < 0.001) {
      ringRef.current = targetRatio;
      setAnimRing(targetRatio);
      return;
    }
    const startVal = ringRef.current;
    const startMs = Date.now();
    const ringMs = dur(motion.ringFill);
    const [ringX1, ringY1, ringX2, ringY2] = bezierParams(motion.ringFill) ?? [0.5, 0, 0.2, 1];
    let raf = 0;
    const step = () => {
      const p = Math.min(1, (Date.now() - startMs) / ringMs);
      // 与 clamped() 同口径：spec 关键帧在 50% 就到终值，过冲裁掉
      const eased = Math.min(1, Math.max(0, cubicBezierY(p, ringX1, ringY1, ringX2, ringY2)));
      const next = startVal + (targetRatio - startVal) * eased;
      ringRef.current = next;
      setAnimRing(next);
      if (p < 1) {
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [motion.ringFill, reducedMotion, targetRatio]);

  const hasChoice = !isChoice || selected.length > 0;
  const codeDone = !showPasscode || draftVal.length >= 4;
  const extraShortDone = (extraShortItems ?? []).every((item) => (extraDrafts?.[item.submissionId] ?? '').trim().length > 0);
  const shortDone = !isShortAnswer || (draftVal.trim().length > 0 && extraShortDone);
  const ready = !sent && !sending && online && hasChoice && codeDone && shortDone;
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  /** 短答字数环：strokeDashoffset 从上一比例平滑到当前比例（t7s6.countRing 的 1/60 步长）。 */
  const countTarget = Math.min(1, draftVal.length / 60);
  const [countRatio, setCountRatio] = useState(countTarget);
  const countRef = useRef(countTarget);
  useEffect(() => {
    if (reducedMotion || Math.abs(countTarget - countRef.current) < 1e-4) {
      countRef.current = countTarget;
      setCountRatio(countTarget);
      return;
    }
    const from = countRef.current;
    const startMs = Date.now();
    const ms = dur(motion.countRing);
    const [x1, y1, x2, y2] = bezierParams(motion.countRing) ?? [0, 0, 1, 1];
    let raf = 0;
    const step = () => {
      const p = Math.min(1, (Date.now() - startMs) / ms);
      const eased = Math.min(1, Math.max(0, cubicBezierY(p, x1, y1, x2, y2)));
      const next = from + (countTarget - from) * eased;
      countRef.current = next;
      setCountRatio(next);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [countTarget, motion.countRing, reducedMotion]);

  /** 提交键：可用时从 0.35 淡到 1（sM.ctaFade），底色同时从静默色转黄铜（sM.ctaTint）。 */
  const ctaMotion = designTransition(['opacity', 'backgroundColor'], {
    duration: [dur(motion.ctaFade), dur(motion.ctaTint)],
    timingFunction: [easingSpec(motion.ctaFade), easingSpec(motion.ctaTint)],
    reducedMotion,
  });
  const ctaStyle = {
    opacity: ready ? 1 : 0.35,
    backgroundColor: ready ? palette.brass : palette.ink3,
  };

  /** 简答框聚焦：描边从静默转为黄铜（t7s6.focus）。 */
  const [shortFocused, setShortFocused] = useState(false);
  const restBorder =
    draftVal.length > 0
      ? `${palette.brass}A6`
      : palette.isDark
        ? designAlpha(COLORS.night.ink, 0.14)
        : designAlpha(COLORS.night.text, 0.14);
  const focusMotion = designTransition(['borderColor'], {
    duration: [dur(motion.focus)],
    timingFunction: [easingSpec(motion.focus)],
    reducedMotion,
  });

  return (
    <View style={styles.ovRoot} pointerEvents="box-none">
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: palette.isDark ? 'transparent' : designAlpha(COLORS.day.bg, 0.28) },
          Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(4px)',
                WebkitBackdropFilter: 'blur(4px)',
              } as unknown as Record<string, unknown>)
            : null,
        ]}
      />
      <MotionView testID="secret-panel" style={[styles.ovPanelWrap, isShortAnswer ? { width: 580 } : null, panelStyle, panelMotion]}>
        <GlassSurface borderRadius={SHAPE.hero} surfaceRole="modal" style={styles.ovPanelGlass}>
          {/* 未提交态表单主体 */}
          <MotionView
            testID="secret-body"
            pointerEvents={sent ? 'none' : 'auto'}
            onLayout={(e: LayoutChangeEvent) => {
              const h = e.nativeEvent.layout.height + 52;
              if (!sent && h > 160 && Math.abs(h - contentH) > 4) setContentH(h);
            }}
            style={[styles.ovBody, { opacity: sent ? 0 : 1 }, bodyMotion]}
          >
            <Text style={[styles.ovKicker, { color: palette.ink3, fontFamily: FONT.sans }]}>
              {isShortAnswer ? '私密简答' : '秘密抉择'}
            </Text>
            <Text testID="secret-question" style={[styles.ovQuestion, { color: palette.ink, fontFamily: FONT.sans }]}>
              {primary.title}
            </Text>

            {primary.kind === 'SecretChoice' ? (
              <View testID="secret-options" style={styles.ovOptsGrid}>
                {primary.options.map((opt, idx) => (
                  <OptionCard
                    key={opt}
                    index={idx}
                    label={opt}
                    picked={selected.includes(opt)}
                    dimmed={selected.length > 0 && !selected.includes(opt)}
                    reducedMotion={reducedMotion}
                    onPress={() => onPickOption(opt)}
                  />
                ))}
              </View>
            ) : null}

            {showPasscode ? (
              <>
                <Text style={[styles.ovKicker, { color: palette.ink3, fontFamily: FONT.sans }]}>
                  {secondary?.title ?? '暗号'}
                </Text>
                <ActionPressable
                  testID="secret-code"
                  accessibilityRole="button"
                  accessibilityLabel={`输入${secondary?.title ?? '暗号'}，已输入 ${draftVal.length} 位`}
                  onPress={() => inputRef.current?.focus()}
                  style={styles.ovCodeRow}
                >
                  {[0, 1, 2, 3].map((slot) => {
                    const ch = draftVal[slot] ?? '';
                    const isCur = slot === Math.min(3, draftVal.length) && !sent;
                    const showDot = ch && slot < maskedCount;
                    return (
                      <PasscodeCell
                        key={slot}
                        char={showDot ? '•' : ch}
                        active={isCur}
                        filled={Boolean(ch)}
                        reducedMotion={reducedMotion}
                      />
                    );
                  })}
                  <TextInput
                    ref={inputRef}
                    value={draftVal}
                    onChangeText={onChangeCode}
                    keyboardType="number-pad"
                    maxLength={4}
                    style={styles.ovHiddenInput}
                    accessibilityLabel="输入密码"
                  />
                </ActionPressable>
              </>
            ) : (
              <MotionView
                testID="secret-short-box"
                style={[
                  styles.ovShortBox,
                  {
                    backgroundColor: palette.inkFaint,
                    borderColor: shortFocused ? palette.brass : restBorder,
                  },
                  focusMotion,
                ]}
              >
                <TextInput
                  multiline
                  value={draftVal}
                  onChangeText={onChangeShort}
                  maxLength={60}
                  placeholder="写下你的回答…"
                  placeholderTextColor={palette.ink3}
                  style={[
                    styles.ovShortInput,
                    { color: palette.ink, fontFamily: FONT.serif },
                    Platform?.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>) : null,
                  ]}
                  accessibilityLabel="秘密回答"
                  onFocus={() => {
                    setShortFocused(true);
                  }}
                  onBlur={() => {
                    setShortFocused(false);
                  }}
                />
                <View style={styles.ovShortCountRow}>
                  <Text style={[styles.ovShortRingTextInline, { color: palette.ink3 }, FONT.tabularNums]}>
                    {draftVal.length}/60
                  </Text>
                  <Svg width={26} height={26} viewBox="0 0 26 26" style={{ transform: [{ rotate: '-90deg' }] }}>
                    <Circle cx={13} cy={13} r={10} stroke={palette.inkFaint} strokeWidth={2.2} fill="none" />
                    <Circle
                      testID="secret-count-ring"
                      cx={13}
                      cy={13}
                      r={10}
                      stroke={palette.brass}
                      strokeWidth={2.2}
                      strokeDasharray={`${62.8}`}
                      strokeDashoffset={62.8 * (1 - countRatio)}
                      strokeLinecap="round"
                      fill="none"
                    />
                  </Svg>
                </View>
              </MotionView>
            )}

            {isShortAnswer && extraShortItems && extraShortItems.length > 0 ? (
              <ScrollView style={styles.ovExtraScroll} keyboardShouldPersistTaps="handled">
                {extraShortItems.map((item) => {
                  const val = extraDrafts?.[item.submissionId] ?? '';
                  return (
                    <View key={item.submissionId} style={styles.ovExtraItem}>
                      <Text style={[styles.ovQuestion, { color: palette.ink, fontFamily: FONT.sans }]}>
                        {item.title}
                      </Text>
                      <View
                        testID={`secret-short-box-${item.submissionId}`}
                        style={[
                          styles.ovShortBox,
                          {
                            backgroundColor: palette.inkFaint,
                            borderColor: val.length > 0 ? `${palette.brass}A6` : restBorder,
                          },
                        ]}
                      >
                        <TextInput
                          multiline
                          value={val}
                          onChangeText={(txt) => onChangeExtraShort?.(item.submissionId, txt)}
                          maxLength={60}
                          placeholder="写下你的回答…"
                          placeholderTextColor={palette.ink3}
                          style={[
                            styles.ovShortInput,
                            { color: palette.ink, fontFamily: FONT.serif },
                            Platform?.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>) : null,
                          ]}
                          accessibilityLabel={item.title}
                        />
                        <View style={styles.ovShortCountRow}>
                          <Text style={[styles.ovShortRingTextInline, { color: palette.ink3 }, FONT.tabularNums]}>
                            {val.length}/60
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </ScrollView>
            ) : null}

            {error ? (
              <Text
                testID="secret-submit-error"
                accessibilityRole="alert"
                style={[styles.ovErrorText, { color: palette.warn, fontFamily: FONT.sans }]}
              >
                {error}
              </Text>
            ) : null}

            <ActionPressable
              testID="secret-submit-btn"
              accessibilityRole="button"
              accessibilityLabel="私密提交"
              accessibilityState={{ disabled: !ready, busy: sending }}
              disabled={!ready}
              onPress={onSubmit}
              style={[
                styles.ovSubBtn,
                Platform?.OS === 'web' && ready
                  ? ({
                      boxShadow: `0 6px 20px -6px ${designAlpha(palette.brass, 0.70)}`,
                    } as unknown as Record<string, unknown>)
                  : {},
              ]}
            >
              <MotionView
                testID="secret-submit-anim"
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, styles.ovSubFill, ctaStyle, ctaMotion]}
              />
              <Text style={[styles.ovSubText, { color: palette.on, fontFamily: FONT.sans }]}>
                私密提交
              </Text>
            </ActionPressable>
          </MotionView>

          {/* 已提交收缩条 (88px) */}
          <MotionView
            testID="secret-sealed"
            pointerEvents={sent ? 'auto' : 'none'}
            style={[styles.ovSealedRow, { opacity: sent ? 1 : 0 }, sealedMotion]}
          >
            <View
              style={[
                styles.ovLockCircle,
                { borderColor: designAlpha(palette.brass, 0.6) },
              ]}
            >
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Rect x={4} y={11} width={16} height={10} rx={2} stroke={palette.brass} strokeWidth={1.7} />
                <Path d="M8 11V7a4 4 0 0 1 8 0v4" stroke={palette.brass} strokeWidth={1.7} strokeLinecap="round" />
              </Svg>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.ovSealedTitle, { color: palette.ink, fontFamily: FONT.sans }]}>
                已提交
              </Text>
              <Text style={[styles.ovSealedSub, { color: palette.ink3, fontFamily: FONT.sans }]}>
                {primary.submittedCount >= primary.requiredCount || primary.allCollected
                  ? '已私密提交，只有主持人可见'
                  : '只有主持人看得到'}
              </Text>
            </View>
            <View style={styles.ovRingBox}>
              <Svg width={56} height={56} viewBox="0 0 56 56" style={{ transform: [{ rotate: '-90deg' }] }}>
                <Circle
                  cx={28}
                  cy={28}
                  r={22}
                  stroke={palette.isDark ? designAlpha(COLORS.night.ink, 0.12) : designAlpha(COLORS.night.text, 0.12)}
                  strokeWidth={2.5}
                  fill="none"
                />
                <Circle
                  testID="secret-seal-ring"
                  cx={28}
                  cy={28}
                  r={22}
                  stroke={palette.brass}
                  strokeWidth={2.5}
                  strokeDasharray={`${SEAL_CIRC}`}
                  strokeDashoffset={SEAL_CIRC * (1 - animRing)}
                  strokeLinecap="round"
                  fill="none"
                />
              </Svg>
              <Text style={[styles.ovRingNum, { color: palette.ink, fontFamily: FONT.sans }, FONT.tabularNums]}>
                {primary.submittedCount}/{primary.requiredCount}
              </Text>
            </View>
          </MotionView>
        </GlassSurface>
      </MotionView>
    </View>
  );
}

/**
 * 秘密选项卡：选中放大（sM.optionPick 1→1.03）、未选变淡（sM.optionDim 1→0.45）。
 * 探针按 testID 读 scale / opacity，两段动效都是真实事件（点击选项）驱动。
 */
function OptionCard({
  index,
  label,
  picked,
  dimmed,
  onPress,
  reducedMotion,
}: {
  index: number;
  label: string;
  picked: boolean;
  dimmed: boolean;
  onPress: () => void;
  reducedMotion: boolean;
}) {
  const palette = useTheme();
  const optionMotion = designTransition(['opacity', 'transform'], {
    duration: [dur('sM.optionDim'), dur('sM.optionPick')],
    timingFunction: [easingSpec('sM.optionDim'), easingSpec('sM.optionPick')],
    reducedMotion,
  });

  return (
    <MotionView
      testID={`secret-opt-${index}`}
      style={[
        styles.ovOptCard,
        { opacity: dimmed ? 0.45 : 1, transform: [{ scale: picked ? 1.03 : 1 }] },
        optionMotion,
      ]}
    >
      <ActionPressable
        testID={`secret-opt-press-${index}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: picked }}
        onPress={onPress}
        style={[
          StyleSheet.absoluteFill,
          styles.ovOptInner,
          {
            borderColor: picked
              ? palette.brass
              : palette.isDark
                ? designAlpha(COLORS.night.ink, 0.14)
                : designAlpha(COLORS.night.text, 0.14),
            backgroundColor: picked
              ? palette.isDark
                ? designAlpha(COLORS.night.brass, 0.12)
                : designAlpha(COLORS.night.accent, 0.10)
              : 'transparent',
          },
        ]}
      >
        <Svg width={28} height={28} viewBox="0 0 24 24" fill="none">
          {index % 2 === 0 ? (
            <Path
              d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"
              stroke={picked ? palette.brass : palette.ink2}
              strokeWidth={1.6}
              strokeLinecap="round"
            />
          ) : (
            <>
              <Path
                d="M5 21V3h14v18M3 21h18"
                stroke={picked ? palette.brass : palette.ink2}
                strokeWidth={1.6}
                strokeLinecap="round"
              />
              <Circle cx={15} cy={12} r={1.2} fill={picked ? palette.brass : palette.ink2} />
            </>
          )}
        </Svg>
        <Text style={[styles.ovOptText, { color: palette.ink, fontFamily: FONT.sans }]}>{label}</Text>
      </ActionPressable>
    </MotionView>
  );
}

function PasscodeCell({
  char,
  active,
  filled,
  reducedMotion,
}: {
  char: string;
  active: boolean;
  filled: boolean;
  reducedMotion: boolean;
}) {
  const palette = useTheme();
  const popMotion = useMemo(
    () => (filled ? designAnimation('b2tab_pop', '#sM .code span', { reducedMotion }) : null),
    [char, filled, reducedMotion],
  );

  return (
    <MotionView
      style={[
        styles.ovCodeCell,
        {
          backgroundColor: palette.inkFaint,
          borderColor: active ? palette.brass : 'transparent',
          borderWidth: active ? 1.5 : 0,
        },
        popMotion,
      ]}
    >
      <Text style={[styles.ovCodeChar, { color: palette.ink, fontFamily: FONT.serif }]}>
        {char}
      </Text>
    </MotionView>
  );
}

const styles = StyleSheet.create({
  ovRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 28,
    alignItems: 'center',
  },
  ovPanelWrap: {
    position: 'absolute',
    width: 560,
    maxWidth: '92%',
    alignSelf: 'center',
  },
  ovPanelGlass: {
    flex: 1,
    overflow: 'hidden',
  },
  ovBody: {
    paddingHorizontal: 28,
    paddingVertical: SPACE[6],
  },
  ovKicker: {
    fontSize: 12,
    letterSpacing: 4.2,
    marginBottom: 4,
  },
  ovQuestion: {
    fontSize: 20,
    marginBottom: SPACE[4],
  },
  ovOptsGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 24,
  },
  ovOptCard: {
    flex: 1,
    height: 96,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ovOptInner: {
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ovOptText: {
    fontSize: 17,
  },
  ovCodeRow: {
    flexDirection: 'row',
    gap: SPACE[2],
    marginTop: SPACE[2],
    marginBottom: 24,
    position: 'relative',
  },
  ovCodeCell: {
    width: 60,
    height: 68,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ovCodeChar: {
    fontSize: 28,
    fontWeight: '300',
  },
  ovHiddenInput: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 260,
    height: 68,
    opacity: 0.01,
  },
  ovShortBox: {
    position: 'relative',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: SPACE[4],
    paddingTop: 16,
    paddingBottom: 48,
    marginBottom: 20,
  },
  ovShortInput: {
    height: 112,
    fontSize: 22,
    lineHeight: 36,
    textAlignVertical: 'top',
  },
  ovShortCountRow: {
    position: 'absolute',
    right: 14,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ovExtraScroll: {
    maxHeight: 300,
  },
  ovExtraItem: {
    gap: 8,
    marginTop: SPACE[2],
  },
  ovShortRingTextInline: {
    fontSize: 12,
  },
  ovShortCount: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ovShortRingText: {
    position: 'absolute',
    fontSize: 11,
  },
  ovSubBtn: {
    width: '100%',
    height: 56,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  ovSubFill: {
    borderRadius: 999,
  },
  ovSubText: {
    fontSize: 16,
    fontWeight: '600',
  },
  ovErrorText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: SPACE[2],
  },
  ovSealedRow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingLeft: SPACE[6],
    paddingRight: SPACE[4],
  },
  ovLockCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ovSealedTitle: {
    fontSize: 16,
  },
  ovSealedSub: {
    fontSize: 12,
    marginTop: 2,
  },
  ovRingBox: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  ovRingNum: {
    position: 'absolute',
    fontSize: 12,
  },
});
