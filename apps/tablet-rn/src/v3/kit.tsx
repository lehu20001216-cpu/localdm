import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useId, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, runOnJS, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { LinearGradient as LinearFade } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useAndroidBack } from '../components/androidSystemUi';
import { normalizeButtonA11yProps } from '../components/webAria';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { useHoldGesture, webKeyProps } from '../v2/kit';
import { Icon as BaseIcon, type V2Icon } from '../v2/primitives';
import { ExtraIcon, type ExtraIconName } from '../v2-pages/icons';
import { HEI, INK, MARK, SONG, useV3 } from './theme';

// ---------- 图标：沿用两套旧图标，iPad 上是 SF Symbols ----------
const OWN = {
  shrink: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
  talk: 'M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2zM18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  note: 'M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8zM15 3v4a2 2 0 0 0 2 2h4',
  line: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M8 14h6M10 18h6',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  addUser: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M19 8v6M22 11h-6',
  stack: 'M7 2h10M5 6h14M5 10h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2',
  type: 'M4 7V4h16v3M9 20h6M12 4v16',
  hint: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4',
  hand: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  fit: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
  pic: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M9 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4M21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21',
  paste: 'M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1M12 10.5v6.5M9 14l3 3 3-3',
  flag: 'M5 22V3M5 4h14l-3.5 5L19 14H5',
  up: 'M12 19V5M5 12l7-7 7 7',
  del: 'M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zM18 9l-6 6M12 9l6 6',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 4h3v16H7zM14 4h3v16h-3z',
  stop: 'M6 6h12v12H6z',
  mute: 'M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6',
  game: 'M6 11h4M8 9v4M15 12h.01M18 10h.01M17.3 5H6.7a4 4 0 0 0-4 3.6C2.6 9.4 2 14.5 2 16a3 3 0 0 0 3 3c1 0 1.500-.5 2-1l1.400-1.400a2 2 0 0 1 1.400-.6h4.400a2 2 0 0 1 1.400.6L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.500-.6-6.600-.7-7.400a4 4 0 0 0-4-3.600z',
  books: 'M16 6l4 14M12 6v14M8 8v12M4 4v16',
  dig: 'M2 22v-5l5-5 5 5-5 5zM9.5 14.5 16 8M17 2l5 5-.5.5a3.5 3.5 0 0 1-5 0 3.5 3.5 0 0 1 0-5z',
} as const;
const BASE = ['grid', 'x', 'more', 'set', 'dev', 'find', 'undo', 'redo', 'star', 'starFill', 'cols', 're', 'flip', 'pc', 'seat', 'lasso'] as const satisfies readonly V2Icon[];
type Extra = Extract<ExtraIconName, 'pen' | 'share' | 'mic' | 'crop' | 'hl' | 'rub' | 'trash' | 'textBox' | 'bookmark' | 'bookmarkFill' | 'list'>;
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
  const e = Math.min(6, size * 0.24);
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
  const shape = { width: size, height: size, borderRadius: size / 2, backgroundColor: c.ln };
  return source ? <Image source={source} contentFit="cover" style={shape} />
    : <View style={[shape, styles.center]}><T song size={size * 0.4}>{name.slice(0, 1)}</T></View>;
}

/** 只有字的按钮。 */
export function TextTap({ label, dim = 2, bold, size = 17, ...rest }: Omit<TapProps, 'style' | 'children'> & { label: string; dim?: 2 | 3; bold?: boolean; size?: number }) {
  return <Tap accessibilityLabel={label} {...rest} style={styles.textTap}><T size={size} dim={bold ? undefined : dim} bold={bold}>{label}</T></Tap>;
}

/** 主要动作，一块面板里只有一个。 */
export function Button({ label, big, ...rest }: Omit<TapProps, 'style' | 'children'> & { label: string; big?: boolean }) {
  const { c } = useV3();
  return <Tap accessibilityLabel={label} {...rest} style={[styles.button, big && styles.big, { backgroundColor: c.btn }]}><T bold size={big ? 20 : 18} style={{ color: c.btnf }}>{label}</T></Tap>;
}

/** 几个里面选一个。 */
export function Seg<K extends string>({ items, value, onChange, label, fresh, round, testID }: {
  items: readonly (readonly [K, string])[]; value: K; onChange: (key: K) => void; label: string; /** 有新东西的那个 */ fresh?: K; /** 放在圆头的条里 */ round?: boolean; testID?: string;
}) {
  const { c } = useV3();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.seg, { backgroundColor: c.ln }, round && { borderRadius: 26 }]}>
      {items.map(([key, text]) => {
        const on = key === value;
        return (
          <Tap key={key} testID={testID && `${testID}-${key}`} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={key === fresh ? `${text}，有新内容` : text}
            hitSlop={{ top: 5, bottom: 5 }} onPress={() => { if (!on) onChange(key); }} style={[styles.segItem, on && { backgroundColor: c.btn }, round && { height: 44, borderRadius: 22 }]}>
            <T bold={on} dim={on ? undefined : 2} style={on && { color: c.btnf }}>{text}</T>
            {key === fresh && <View style={styles.segDot} />}
          </Tap>
        );
      })}
    </View>
  );
}

/** 开关。整行都能点，字在左边。 */
export function Switch({ label, on, onChange, disabled, compact, testID }: {
  label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; /** 放在工具条里，不撑满一行 */ compact?: boolean; testID?: string;
}) {
  const { c, reduced } = useV3();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => { at.value = withTiming(on ? 1 : 0, { duration: reduced ? 1 : 180, easing: Easing.out(Easing.cubic) }); }, [at, on, reduced]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * 21 }] }));
  return (
    <Tap testID={testID} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={label} disabled={disabled}
      onPress={() => onChange(!on)} style={[styles.switch, compact && styles.switchCompact]}>
      <T size={compact ? 16 : 17} bold={!compact} style={!compact && { flex: 1 }}>{label}</T>
      <View style={[styles.track, { backgroundColor: on ? c.btn : c.ln2 }]}>
        <Animated.View style={[styles.knob, { backgroundColor: on ? MARK : c.fg }, knob]} />
      </View>
    </Tap>
  );
}

// ---------- 弹窗和侧边面板 ----------
interface LayerProps { visible: boolean; title: string; onClose: () => void; /** 正在处理时点外面关不掉 */ locked?: boolean; testID?: string; children: React.ReactNode }

/** 从右边推出来的一块，头上是标题和关闭，内容自己能滚，往右滑也能收起。 */
interface PanelProps extends Omit<LayerProps, 'locked'> { wide?: number; /** 换掉头上的大标题，读屏仍念 title */ head?: React.ReactNode; /** 开始往右滑了，按住的都该作废 */ onSwipe?: () => void; footer?: React.ReactNode }
export function Panel(p: PanelProps) { return p.visible ? <OpenPanel {...p} /> : null; }
function OpenPanel({ title, onClose, testID, wide = 526, head, onSwipe, footer, children }: PanelProps) {
  const { c, w, top, bottom, right, reduced } = useV3();
  const id = useId(), width = Math.min(wide, w * 0.9);
  const x = useSharedValue(1);
  useEffect(() => {
    x.value = withTiming(0, { duration: reduced ? 1 : 300, easing: Easing.out(Easing.cubic) });
  }, [reduced, x]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * width }] }), [width]);
  const swipe = useMemo(() => Gesture.Pan().maxPointers(1).activeOffsetX(18).failOffsetY([-14, 14])
    .onStart(() => { if (onSwipe) runOnJS(onSwipe)(); })
    .onUpdate(e => { x.value = Math.max(0, e.translationX / width); })
    .onEnd(e => {
      if (e.translationX > 64 || e.velocityX > 500) x.value = withTiming(1, { duration: reduced ? 1 : 180 }, ok => { if (ok) runOnJS(onClose)(); });
    })
    .onFinalize((e, ok) => { if (!ok || (e.translationX <= 64 && e.velocityX <= 500)) x.value = withTiming(0, { duration: reduced ? 1 : 180 }); }),
  [onClose, onSwipe, reduced, width, x]);
  useAndroidBack(62, true, () => { onClose(); return true; });
  return (
    <WebDialogContainer visible onClose={onClose} labelledBy={head ? undefined : id} accessibilityLabel={title} testID={testID} accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 60 }]}>
      <Pressable accessibilityLabel={`关闭${title}`} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]} />
      <GestureDetector gesture={swipe}><Animated.View style={[styles.panel, { width, backgroundColor: c.sf, paddingTop: 22 + top, paddingBottom: 18 + bottom, paddingRight: 34 + right }, slide]}>
        <View style={styles.head}>
          {head ? <View style={{ flex: 1 }}>{head}</View> : <Text id={id} nativeID={id} accessibilityRole="header" style={{ flex: 1, fontFamily: SONG, fontWeight: '700', fontSize: 30, lineHeight: 40, color: c.fg }}>{title}</Text>}
          <IconButton testID={testID && `${testID}-close`} icon="x" label="关闭" onPress={onClose} />
        </View>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={[{ flex: 1 }, Platform.OS === 'web' && ({ touchAction: 'pan-y' } as object)]} contentContainerStyle={{ paddingBottom: 56 }}>{children}</ScrollView>
            {/* 下面还有内容时，底边渐隐，看得出能往下滚；滚到底时淡在留白上 */}
            <LinearFade pointerEvents="none" colors={[`${c.sf}00`, c.sf]} style={styles.more} />
          </View>
          {footer}
        </KeyboardAvoidingView>
      </Animated.View></GestureDetector>
    </WebDialogContainer>
  );
}

export function Dialog({ visible, title, onClose, locked, testID, width = 640, flush, children }: LayerProps & { width?: number; /** 里面的图要贴到边 */ flush?: boolean }) {
  const { c, w, h, reduced } = useV3();
  const p = useSharedValue(0);
  useEffect(() => { p.value = visible ? withTiming(1, { duration: reduced ? 1 : 240, easing: Easing.out(Easing.cubic) }) : 0; }, [p, reduced, visible]);
  const rise = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: (1 - p.value) * 18 }] }));
  useAndroidBack(62, visible, () => { if (!locked) onClose(); return true; });
  if (!visible) return null;
  return (
    <WebDialogContainer visible onClose={onClose} dismissible={!locked} accessibilityLabel={title} testID={testID} accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: 60 }]}>
      <Pressable accessibilityLabel={`关闭${title}`} disabled={locked} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]} />
      <Animated.View style={[styles.dialog, { width: Math.min(width, w - 48), maxHeight: h * 0.9, backgroundColor: c.sf }, flush && { padding: 0, overflow: 'hidden' }, rise]}>{children}</Animated.View>
    </WebDialogContainer>
  );
}

// ---------- 按住 ----------
export interface HoldProps {
  hint?: string;
  label: string;
  onDone: () => void;
  /** 按下去、没按满 */
  onStart?: () => void;
  onCancel?: () => void;
  holdMs?: number;
  disabled?: boolean;
  busy?: boolean;
  /** paper 印在书页上，line 是只描边的次要动作，soft 是面板里的次要动作 */
  look?: 'solid' | 'paper' | 'line' | 'soft';
  style?: StyleProp<ViewStyle>;
  /** 把按住的进度也写到这里，给封页上的大页码一起用 */
  progress?: SharedValue<number>;
  testID?: string;
}
export function Hold({ hint, label, onDone, onStart, onCancel, holdMs = 900, disabled, busy, look = 'solid', style, progress: shared, testID }: HoldProps) {
  const { c } = useV3();
  const { progress, armed, statusMessage, start, release, press, onBlur, onKeyDown } = useHoldGesture({ holdMs, disabled, busy, onStart, onCancel, onDone });
  useDerivedValue(() => { if (shared) shared.value = progress.value; });
  const [width, setWidth] = useState(0);
  const small = look === 'line', size = small ? 17 : look === 'soft' ? 19 : 22;
  const text = small ? INK : look === 'paper' ? '#f3f5ef' : look === 'soft' ? c.fg : c.btnf;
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
      style={[styles.hold, small ? styles.holdSmall : { backgroundColor: look === 'paper' ? INK : look === 'soft' ? c.ln : c.btn }, style, disabled && { opacity: 0.38 }]}>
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
  more: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 56 },
  textTap: { minHeight: 46, paddingHorizontal: 10, justifyContent: 'center' },
  button: { height: 56, paddingHorizontal: 28, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  big: { height: 72, paddingHorizontal: 42, borderRadius: 18 },
  seg: { flexDirection: 'row', padding: 4, borderRadius: 14, alignSelf: 'flex-start' },
  segDot: { position: 'absolute', top: 6, right: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: MARK },
  segItem: { height: 38, paddingHorizontal: 18, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  switch: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 16 },
  switchCompact: { minHeight: 46, gap: 10, paddingLeft: 12, paddingRight: 6 },
  track: { width: 52, height: 31, borderRadius: 16, padding: 3 },
  knob: { width: 25, height: 25, borderRadius: 13 },
  panel: { position: 'absolute', right: 0, top: 0, bottom: 0, paddingLeft: 34 },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  dialog: { borderRadius: 26, padding: 34, boxShadow: '0 30px 80px rgba(0,0,0,.45)' },
  icon: { width: 46, height: 46, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  hold: { height: 72, minWidth: 290, borderRadius: 18, overflow: 'hidden', alignSelf: 'center' },
  holdSmall: { height: 56, minWidth: 0, borderRadius: 16, borderWidth: 1.5, borderColor: 'rgba(23,32,28,.4)' },
  words: { flex: 1, justifyContent: 'center', paddingHorizontal: 26 },
  srOnly: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
