import { Image, type ImageSource } from 'expo-image';
import React, { useId, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { normalizeButtonA11yProps } from '../components/webAria';
import { useHoldGesture, webKeyProps } from '../v2/kit';
import { Icon as BaseIcon, type V2Icon } from '../v2/primitives';
import { ExtraIcon, type ExtraIconName } from '../v2-pages/icons';
import { HEI, INK, MARK, SONG, useV3 } from './theme';

// ---------- 图标：沿用两套旧图标，iPad 上是 SF Symbols ----------
const OWN = { shrink: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7' } as const;
const BASE = ['grid', 'x', 'more', 'set', 'dev'] as const satisfies readonly V2Icon[];
type Extra = Extract<ExtraIconName, 'pen' | 'share' | 'mic' | 'crop'>;
export type IconName = keyof typeof OWN | (typeof BASE)[number] | Extra;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  if (name in OWN) return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={OWN[name as keyof typeof OWN]} fill="none" stroke={color} strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
  return (BASE as readonly string[]).includes(name)
    ? <BaseIcon name={name as V2Icon} size={size} color={color} />
    : <ExtraIcon name={name as ExtraIconName} size={size} color={color} />;
}

// ---------- 按钮 ----------
type TapProps = Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children?: React.ReactNode };

/** 所有能点的东西都走它：按下变淡、停用变暗、网页键盘焦点描荧光笔色。 */
export function Tap({ style, disabled, accessibilityRole = 'button', ...rest }: TapProps) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable {...rest} accessibilityRole={accessibilityRole} disabled={disabled}
      {...normalizeButtonA11yProps(accessibilityRole, rest.accessibilityState, rest.accessibilityValue)}
      onFocus={e => { setFocused(Platform.OS === 'web' && !!(e.target as unknown as Element).matches?.(':focus-visible')); rest.onFocus?.(e); }}
      onBlur={e => { setFocused(false); rest.onBlur?.(e); }}
      style={({ pressed }) => [style, pressed && { opacity: 0.6 }, disabled && { opacity: 0.38 },
        focused && ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: MARK, outlineOffset: 2 } as unknown as ViewStyle)]} />
  );
}

export function IconButton({ icon, label, on, ...rest }: Omit<TapProps, 'style' | 'children'> & { icon: IconName; label: string; on?: boolean }) {
  const { c } = useV3();
  return (
    <Tap {...rest} accessibilityLabel={label} accessibilityState={on === undefined ? undefined : { selected: on }}
      style={[styles.icon, on && { backgroundColor: c.ln }]}>
      <Icon name={icon} color={on ? c.fg : c.fg2} />
    </Tap>
  );
}

export function T({ song, bold, size = 16, dim, lines, style, testID, children }: {
  song?: boolean; bold?: boolean; size?: number; dim?: 2 | 3; lines?: number; style?: StyleProp<TextStyle>; testID?: string; children: React.ReactNode;
}) {
  const { c } = useV3();
  return (
    <Text testID={testID} numberOfLines={lines} style={[{ fontFamily: song ? SONG : HEI, fontWeight: bold ? '700' : song ? '600' : '500', fontSize: size,
      color: dim === 2 ? c.fg2 : dim === 3 ? c.fg3 : c.fg }, style]}>{children}</Text>
  );
}

/** 荧光笔划过的一句话，两头略歪。 */
export function Mark({ children, size = 18, testID }: { children: string; size?: number; testID?: string }) {
  const [{ w, h }, setBox] = useState({ w: 0, h: 0 });
  const e = size * 0.24;
  return (
    <View onLayout={({ nativeEvent: { layout } }) => setBox({ w: layout.width, h: layout.height })}
      style={{ paddingHorizontal: size * 0.36, flexShrink: 1 }}>
      <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
        <Path d={`M${e + 3} 1H${w - 4}Q${w} 1 ${w - 0.5} 6L${w - e} ${h - 4}Q${w - e - 1} ${h - 1} ${w - e - 5} ${h - 1}H4Q0 ${h - 1} .5 ${h - 5}L${e} 4Q${e} 1 ${e + 3} 1Z`} fill={MARK} />
      </Svg>
      <Text testID={testID} numberOfLines={1} style={{ fontFamily: SONG, fontWeight: '700', fontSize: size, lineHeight: size * 1.6, color: INK }}>{children}</Text>
    </View>
  );
}

export function Face({ source, name, size }: { source: ImageSource | null; name: string; size: number }) {
  const { c } = useV3();
  const shape = { width: size, height: size, borderRadius: size / 2, backgroundColor: c.sf };
  return source ? <Image source={source} contentFit="cover" style={shape} />
    : <View style={[shape, styles.center]}><T song size={size * 0.4}>{name.slice(0, 1)}</T></View>;
}

// ---------- 按住 ----------
export interface HoldProps {
  hint?: string;
  label: string;
  onDone: () => void;
  holdMs?: number;
  disabled?: boolean;
  busy?: boolean;
  /** paper 印在书页上，line 是只描边的次要动作 */
  look?: 'solid' | 'paper' | 'line';
  /** 把按住的进度也写到这里，给封页上的大页码一起用 */
  progress?: SharedValue<number>;
  testID?: string;
}
export function Hold({ hint, label, onDone, holdMs = 900, disabled, busy, look = 'solid', progress: shared, testID }: HoldProps) {
  const { c } = useV3();
  const { progress, armed, statusMessage, start, release, press, onBlur, onKeyDown } = useHoldGesture({ holdMs, disabled, busy, onDone });
  useDerivedValue(() => { if (shared) shared.value = progress.value; });
  const [width, setWidth] = useState(0);
  const small = look === 'line', size = small ? 17 : 22;
  const text = small ? INK : look === 'paper' ? '#f3f5ef' : c.btnf;
  // 荧光笔从左漫过来：填充层里再叠一份深色的字，漫到哪字都看得清
  const fill = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.value - 1) * width }] }), [width]);
  const still = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.value) * width }] }), [width]);
  const words = (color: string) => (
    <>
      {!!hint && !armed && <Text style={{ fontFamily: HEI, fontSize: 14, lineHeight: 19, color, opacity: 0.74 }}>{hint}</Text>}
      <Text numberOfLines={1} style={{ fontFamily: SONG, fontWeight: '700', fontSize: size, lineHeight: size * 1.3, color }}>{armed ? '再点一次确认' : label}</Text>
    </>
  );
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={armed ? `${label}，再次确认` : `${hint ?? ''}${label}`}
      accessibilityHint="按住执行，或点两次确认" {...normalizeButtonA11yProps('button', { disabled: !!disabled, busy: !!busy }, undefined)}
      disabled={disabled || busy} onPressIn={start} onPressOut={release} onPress={press} onBlur={onBlur} {...webKeyProps(onKeyDown)}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      style={[styles.hold, small ? styles.holdSmall : { backgroundColor: look === 'paper' ? INK : c.btn }, disabled && { opacity: 0.38 }]}>
      <View style={styles.words}>{words(text)}</View>
      <Animated.View pointerEvents="none" aria-hidden style={[StyleSheet.absoluteFill, { backgroundColor: MARK, overflow: 'hidden' }, fill]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.words, still]}>{words(INK)}</Animated.View>
      </Animated.View>
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
    </Pressable>
  );
}

/** 横向的一层影子，stops 是 [位置, 浓度]。 */
export function Shade({ stops, color = '#0c110f' }: { stops: readonly (readonly [number, number])[]; color?: string }) {
  const id = 'v3' + useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          {stops.map(([at, o]) => <Stop key={at} offset={at} stopColor={color} stopOpacity={o} />)}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  icon: { width: 46, height: 46, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  hold: { height: 72, minWidth: 290, borderRadius: 18, overflow: 'hidden', alignSelf: 'center' },
  holdSmall: { height: 56, minWidth: 0, borderRadius: 16, borderWidth: 1.5, borderColor: 'rgba(23,32,28,.4)' },
  words: { flex: 1, justifyContent: 'center', paddingHorizontal: 26 },
  srOnly: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
