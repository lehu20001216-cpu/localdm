import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AccessibilityInfo, AppState, Platform, Pressable, StyleSheet, Text, TextInput, View,
  type PressableProps, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewProps, type ViewStyle,
} from 'react-native';
import Animated, {
  Easing, ReduceMotion, useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Ellipse, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { AndroidLiquidGlass } from '../components/AndroidLiquidGlass';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { WEB_NON_FOCUSABLE_PROPS, normalizeButtonA11yProps } from '../components/webAria';
import { type KeyDownEventLike, webKeyProps } from '../utils/webKeyboard';
import { V2_LAYERS } from './layers';
import { MOTION, SHADOW, SONG, mix, useV2 } from './theme';


// ---------- 图标：网页和安卓画 Lucide，iPad 用 SF Symbols ----------
type Shape = { d?: string; c?: [number, number, number]; r?: [number, number, number, number, number]; fill?: boolean };
const STAR_PATH = 'M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5-4.7-4.6 6.5-.9Z';
const ICONS = {
  grid: { sf: 'square.grid.2x2', shapes: [{ r: [3, 3, 7, 7, 1] }, { r: [14, 3, 7, 7, 1] }, { r: [14, 14, 7, 7, 1] }, { r: [3, 14, 7, 7, 1] }] },
  fan: { sf: 'rectangle.on.rectangle.angled', shapes: [{ d: 'M2 7v10M6 5v14' }, { r: [10, 3, 12, 18, 2] }] },
  set: { sf: 'slider.horizontal.3', shapes: [{ d: 'M14 17H5M19 7h-9' }, { c: [17, 17, 3] }, { c: [7, 7, 3] }] },
  x: { sf: 'xmark', shapes: [{ d: 'M18 6 6 18M6 6l12 12' }] },
  find: { sf: 'magnifyingglass', shapes: [{ d: 'm21 21-4.34-4.34' }, { c: [11, 11, 8] }] },
  re: { sf: 'arrow.clockwise', shapes: [{ d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5' }] },
  pc: { sf: 'desktopcomputer', shapes: [{ r: [2, 3, 20, 14, 2] }, { d: 'M8 21h8M12 17v4' }] },
  who: { sf: 'person.text.rectangle', shapes: [{ d: 'M15 13a3 3 0 1 0-6 0M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20' }, { c: [12, 8, 2] }] },
  seat: { sf: 'person.crop.circle', shapes: [{ d: 'M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3M3 16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0zM5 18v2M19 18v2' }] },
  prv: { sf: 'chevron.left', shapes: [{ d: 'm15 18-6-6 6-6' }] },
  nxt: { sf: 'chevron.right', shapes: [{ d: 'm9 18 6-6-6-6' }] },
  flip: { sf: 'arrow.left.and.right.righttriangle.left.righttriangle.right', shapes: [{ d: 'm3 7 5 5-5 5V7M21 7l-5 5 5 5V7M12 20v2M12 14v2M12 8v2M12 2v2' }] },
  cols: { sf: 'rectangle.split.2x1', shapes: [{ r: [3, 3, 18, 18, 2] }, { d: 'M12 3v18' }] },
  zoomIn: { sf: 'plus.magnifyingglass', shapes: [{ d: 'm21 21-4.34-4.34M11 8v6M8 11h6' }, { c: [11, 11, 8] }] },
  zoomOut: { sf: 'minus.magnifyingglass', shapes: [{ d: 'm21 21-4.34-4.34M8 11h6' }, { c: [11, 11, 8] }] },
  off: { sf: 'wifi.slash', shapes: [{ d: 'M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20' }] },
  star: { sf: 'star', shapes: [{ d: STAR_PATH }] },
  starFill: { sf: 'star.fill', shapes: [{ d: STAR_PATH, fill: true }] },
  dev: { sf: 'ipad', shapes: [{ r: [4, 2, 16, 20, 2] }, { d: 'M12 18h.01' }] },
  userPlus: { sf: 'person.badge.plus', shapes: [{ d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }, { c: [9, 7, 4] }, { d: 'M19 8v6M22 11h-6' }] },
  lasso: { sf: 'rectangle.dashed', shapes: [{ d: 'M5 3a2 2 0 0 0-2 2M19 3a2 2 0 0 1 2 2M21 19a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1M9 21h1M14 3h1M14 21h1M3 9v1M21 9v1M3 14v1M21 14v1' }] },
  more: { sf: 'ellipsis', shapes: [{ c: [5, 12, 1] }, { c: [12, 12, 1] }, { c: [19, 12, 1] }] },
  undo: { sf: 'arrow.uturn.backward', shapes: [{ d: 'M9 14 4 9l5-5' }, { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' }] },
  redo: { sf: 'arrow.uturn.forward', shapes: [{ d: 'm15 14 5-5-5-5' }, { d: 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13' }] },
  pen: { sf: 'pencil', shapes: [{ d: 'M21.17 6.81a2.82 2.82 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z' }] },
} satisfies Record<string, { sf: SFSymbol; shapes: Shape[] }>;
export type V2Icon = keyof typeof ICONS;

export function Icon({ name, size = 23, color }: { name: V2Icon; size?: number; color: string }) {
  const icon: { sf: SFSymbol; shapes: Shape[] } = ICONS[name];
  const strokeProps = {
    fill: 'none' as const,
    stroke: color,
    strokeWidth: 1.65,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  const drawn = (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...strokeProps}>
      {icon.shapes.map((p, k) => p.d ? <Path key={k} d={p.d} {...strokeProps} fill={p.fill ? color : 'none'} />
        : p.c ? <Circle key={k} cx={p.c[0]} cy={p.c[1]} r={p.c[2]} {...strokeProps} />
          : <Rect key={k} x={p.r![0]} y={p.r![1]} width={p.r![2]} height={p.r![3]} rx={p.r![4]} {...strokeProps} />)}
    </Svg>
  );
  if (Platform.OS !== 'ios') return drawn;
  return <SymbolView name={icon.sf} size={size} tintColor={color} weight="regular" fallback={drawn} />;
}

// ---------- 按钮 ----------
export type V2PressFeedback = 'opacity' | 'scale' | 'soft' | 'none';
export interface V2PressableProps extends PressableProps {
  /** 按下反馈预设：opacity 轻暗化，scale 轻微缩放，soft 轻底色加暗化，none 仅保留禁用态 */
  feedback?: V2PressFeedback;
  /** 禁用时自动施加统一 0.45 透明度，默认 true */
  dimWhenDisabled?: boolean;
}

/** 统一按下反馈与禁用暗化（0.45）的 v2 交互基础容器；减弱动态效果下缩放自动降级为透明反馈。 */
export function V2Pressable({
  feedback = 'opacity',
  dimWhenDisabled = true,
  disabled,
  onFocus,
  onBlur,
  style,
  ...rest
}: V2PressableProps) {
  const { c, reduced } = useV2();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled === true;
  const a11yProps = normalizeButtonA11yProps(
    rest.accessibilityRole,
    rest.accessibilityState,
    rest.accessibilityValue,
  );
  return (
    <Pressable
      {...rest}
      {...a11yProps}
      disabled={disabled}
      onFocus={event => {
        if (Platform.OS === 'web') setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        if (Platform.OS === 'web') setFocused(false);
        onBlur?.(event);
      }}
      style={state => {
        const base = typeof style === 'function' ? style(state) : style;
        const pressedStyle: ViewStyle | false =
          state.pressed && !isDisabled && feedback !== 'none'
            ? feedback === 'scale'
              ? reduced
                ? { opacity: 0.72 }
                : { transform: [{ scale: 0.96 }], opacity: 0.88 }
              : feedback === 'soft'
                ? { backgroundColor: c.soft, opacity: 0.85 }
                : { opacity: 0.72 }
            : false;
        const webFocusStyle: ViewStyle | false =
          Platform.OS === 'web' && !isDisabled && (focused || Boolean((state as { focused?: boolean }).focused))
            ? ({
                outlineStyle: 'solid',
                outlineWidth: 2,
                outlineColor: c.acc,
                outlineOffset: -2,
              } as unknown as ViewStyle)
            : false;
        const disabledStyle: ViewStyle | false = isDisabled && dimWhenDisabled ? { opacity: 0.45 } : false;
        return [base, pressedStyle, webFocusStyle, disabledStyle];
      }}
    />
  );
}

// ---------- 输入框 ----------
export interface V2TextInputProps extends TextInputProps {
  /** 聚焦态变化回调，方便外层容器同步强调边框或高亮态 */
  onFocusChange?: (focused: boolean) => void;
  /** 网页端 2px 焦点环颜色，默认取高对比度的 c.acc（日夜主题均 >= 3:1） */
  focusRingColor?: string;
  /** 网页端内缩焦点环圆角，避免在胶囊等裁切容器内出现直角溢边 */
  focusRingRadius?: number;
  /** 网页端中文输入法组合态开始事件 */
  onCompositionStart?: (event: unknown) => void;
  /** 网页端中文输入法组合态结束事件 */
  onCompositionEnd?: (event: unknown) => void;
}

/** 统一焦点指示的 v2 文本输入基元：网页端聚焦时绘制 2px 实线内缩焦点环，完整透传 ref、回调与 IME 组合事件。 */
export const V2TextInput = React.forwardRef<React.ComponentRef<typeof TextInput>, V2TextInputProps>(
  function V2TextInput(
    {
      style,
      onFocus,
      onBlur,
      onFocusChange,
      focusRingColor,
      focusRingRadius,
      onCompositionStart,
      onCompositionEnd,
      ...rest
    },
    ref,
  ) {
    const { c } = useV2();
    const [focused, setFocused] = useState(false);

    const handleFocus: NonNullable<TextInputProps['onFocus']> = (event) => {
      setFocused(true);
      onFocusChange?.(true);
      onFocus?.(event);
    };

    const handleBlur: NonNullable<TextInputProps['onBlur']> = (event) => {
      setFocused(false);
      onFocusChange?.(false);
      onBlur?.(event);
    };

    const webFocusStyle: TextStyle | null =
      Platform.OS === 'web' && focused
        ? ({
            outlineStyle: 'solid',
            outlineWidth: 2,
            outlineColor: focusRingColor ?? c.acc,
            outlineOffset: -2,
            ...(focusRingRadius != null ? { borderRadius: focusRingRadius } : null),
          } as unknown as TextStyle)
        : null;

    const webCompositionProps =
      Platform.OS === 'web'
        ? ({
            ...(onCompositionStart ? { onCompositionStart } : null),
            ...(onCompositionEnd ? { onCompositionEnd } : null),
          } as Record<string, unknown>)
        : null;

    return (
      <TextInput
        ref={ref}
        {...rest}
        {...webCompositionProps}
        onFocus={handleFocus}
        onBlur={handleBlur}
        style={[style, webFocusStyle]}
      />
    );
  },
);

export interface V2CodeInputProps {
  value: string;
  onChangeText: (value: string) => void;
  length?: number;
  /** 可选 TextInput maxLength 覆盖；传 null 时不设 maxLength，便于粘贴带空格/符号的验证码后由上层清洗 */
  maxLength?: number | null;
  /** 掩码显示（如私密密码输入） */
  secureTextEntry?: boolean;
  /** 在当前待输入位显示闪烁光标 */
  showCaret?: boolean;
  /** 可选光标动画样式 */
  caretStyle?: React.ComponentProps<typeof Animated.View>['style'];
  keyboardType?: TextInputProps['keyboardType'];
  textContentType?: TextInputProps['textContentType'];
  returnKeyType?: TextInputProps['returnKeyType'];
  onSubmitEditing?: TextInputProps['onSubmitEditing'];
  editable?: boolean;
  testID?: string;
  inputTestID?: string;
  accessibilityLabel: string;
  containerStyle?: StyleProp<ViewStyle>;
  slotStyle?: StyleProp<ViewStyle>;
  slotWidth?: number;
  slotHeight?: number;
  charFontSize?: number;
  caretHeight?: number;
  focusRingColor?: string;
  onFocus?: TextInputProps['onFocus'];
  onBlur?: TextInputProps['onBlur'];
  onFocusChange?: (focused: boolean) => void;
}

/**
 * 统一焦点指示的 v2 分格验证码/密码输入基元：
 * 外层使用纯非交互 View（不嵌套 button 角色），透明全覆盖 TextInput 直接承接键盘 Tab 与点按聚焦，
 * 聚焦时在可见容器绘制 2px 高对比度焦点环并高亮当前格。
 */
export const V2CodeInput = React.forwardRef<React.ComponentRef<typeof TextInput>, V2CodeInputProps>(
  function V2CodeInput(
    {
      value,
      onChangeText,
      length = 4,
      maxLength,
      secureTextEntry = false,
      showCaret = false,
      caretStyle,
      keyboardType = 'number-pad',
      textContentType,
      returnKeyType,
      onSubmitEditing,
      editable = true,
      testID,
      inputTestID,
      accessibilityLabel,
      containerStyle,
      slotStyle,
      slotWidth = 92,
      slotHeight = 124,
      charFontSize = 92,
      caretHeight = 70,
      focusRingColor,
      onFocus,
      onBlur,
      onFocusChange,
    },
    ref,
  ) {
    const { c } = useV2();
    const [focused, setFocused] = useState(false);
    const activeSlot = Math.min(value.length, Math.max(0, length - 1));

    const handleFocus: NonNullable<TextInputProps['onFocus']> = (event) => {
      setFocused(true);
      onFocusChange?.(true);
      onFocus?.(event);
    };

    const handleBlur: NonNullable<TextInputProps['onBlur']> = (event) => {
      setFocused(false);
      onFocusChange?.(false);
      onBlur?.(event);
    };

    const webFocusStyle: ViewStyle | null =
      Platform.OS === 'web' && focused
        ? ({
            outlineStyle: 'solid',
            outlineWidth: 2,
            outlineColor: focusRingColor ?? c.acc,
            outlineOffset: -2,
            borderRadius: 8,
          } as unknown as ViewStyle)
        : null;

    return (
      <View testID={testID} style={[styles.codeRow, containerStyle, webFocusStyle]}>
        {Array.from({ length }, (_, idx) => {
          const char = value[idx] ?? '';
          const isCurrent = idx === value.length;
          const isFocusedSlot = focused && idx === activeSlot;
          const highlightBorder = isFocusedSlot || (showCaret && isCurrent);
          return (
            <View
              key={idx}
              pointerEvents="none"
              style={[
                styles.codeCell,
                {
                  width: slotWidth,
                  height: slotHeight,
                  borderBottomColor: highlightBorder ? c.acc : c.ink3,
                  backgroundColor: isFocusedSlot ? c.soft : 'transparent',
                },
                slotStyle,
              ]}
            >
              {char ? (
                secureTextEntry ? (
                  <View style={[styles.codeDot, { backgroundColor: c.ink }]} />
                ) : (
                  <Text style={[styles.codeChar, { fontSize: charFontSize, color: c.ink }]}>
                    {char}
                  </Text>
                )
              ) : showCaret && isCurrent ? (
                <Animated.View
                  style={[
                    styles.codeCaret,
                    { height: caretHeight, backgroundColor: c.acc },
                    caretStyle,
                  ]}
                />
              ) : null}
            </View>
          );
        })}
        <TextInput
          ref={ref}
          testID={inputTestID}
          value={value}
          onChangeText={onChangeText}
          keyboardType={keyboardType}
          textContentType={textContentType}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          maxLength={maxLength === null ? undefined : (maxLength ?? length)}
          secureTextEntry={secureTextEntry}
          editable={editable}
          caretHidden={Platform.OS !== 'web'}
          accessibilityLabel={accessibilityLabel}
          onFocus={handleFocus}
          onBlur={handleBlur}
          style={styles.codeHiddenInput}
        />
      </View>
    );
  },
);

type ButtonProps = Pick<PressableProps, 'onPress' | 'disabled' | 'testID' | 'accessibilityState'> & {
  label: string;
  on?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** 46×46 裸图标按钮，放在 Capsule 里。 */
export function IconButton({ icon, label, on, style, size, ...rest }: ButtonProps & { icon: V2Icon; size?: number }) {
  const { c, reduced } = useV2();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable {...rest} accessibilityRole="button" accessibilityLabel={label} hitSlop={2}
      onFocus={() => { if (Platform.OS === 'web') setFocused(true); }}
      onBlur={() => { if (Platform.OS === 'web') setFocused(false); }}
      style={state => [
        styles.icon,
        state.pressed && !rest.disabled && (reduced ? { opacity: 0.72, backgroundColor: c.soft } : { transform: [{ scale: 0.9 }], backgroundColor: c.soft }),
        Platform.OS === 'web' && !rest.disabled && (focused || Boolean((state as { focused?: boolean }).focused))
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.acc, outlineOffset: -2 } as unknown as ViewStyle)
          : false,
        rest.disabled === true && { opacity: 0.3 },
        style,
      ]}>
      <Icon name={icon} size={size} color={on ? c.acc : c.ink} />
    </Pressable>
  );
}

/** 纯文字按钮，48 高。 */
export function TextButton({ text, label, on, style, textStyle, ...rest }: Omit<ButtonProps, 'label'> & {
  text: string; label?: string; textStyle?: StyleProp<TextStyle>;
}) {
  const { c, tall } = useV2();
  return (
    <V2Pressable {...rest} feedback="opacity" dimWhenDisabled={false} accessibilityRole="button" accessibilityLabel={label ?? text}
      style={[styles.textButton, rest.disabled === true && { opacity: 0.4 }, style]}>
      {({ pressed }) => (
        <Text style={[{ fontFamily: SONG, fontSize: tall ? 18 : 19, fontWeight: on ? '700' : '500',
          color: on ? c.acc : pressed ? c.ink : c.ink2 }, textStyle]}>{text}</Text>
      )}
    </V2Pressable>
  );
}

const WEB_BLUR = { backdropFilter: 'blur(26px) saturate(1.5)' } as object;
/** 半透明胶囊。iPadOS 26 用系统玻璃，安卓用 Skia 液态玻璃，旧系统和网页用模糊加渐变。 */
export function Capsule({ children, style, radius = 28, pressed = false }: {
  children: React.ReactNode; style?: StyleProp<ViewStyle>; radius?: number; pressed?: boolean;
}) {
  const { c, dark, glass, reduced } = useV2();
  const box: StyleProp<ViewStyle> = [styles.capsule, { borderRadius: radius }, style];
  if (glass === 'solid') return <View style={[box, { backgroundColor: c.pop, boxShadow: c.capShadow }]}>{children}</View>;
  if (Platform.OS === 'ios' && isLiquidGlassAvailable()) {
    return <GlassView glassEffectStyle={glass} colorScheme={dark ? 'dark' : 'light'} isInteractive style={box}>{children}</GlassView>;
  }
  if (Platform.OS === 'android') {
    return (
      <View style={box}>
        <AndroidLiquidGlass
          dark={dark}
          variant={glass}
          role="capsule"
          borderRadius={radius}
          baseColor={c.pop}
          solidColor={c.pop}
          pressed={pressed}
          reduced={reduced}
        />
        {children}
      </View>
    );
  }
  return (
    <View style={box}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
        {Platform.OS === 'web'
          ? <View style={[StyleSheet.absoluteFill, WEB_BLUR]} />
          : <BlurView intensity={40} tint={dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'} style={StyleSheet.absoluteFill} />}
        <LinearGradient colors={c.capFill} style={StyleSheet.absoluteFill} />
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, boxShadow: c.capShadow }]} />
      {children}
    </View>
  );
}

/** 一排文字分类，选中的加粗并有一条下划线。 */
export function Tabs<T extends string>({ items, value, onChange, testID }: {
  items: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void; testID?: string;
}) {
  const { c } = useV2();
  return (
    <View style={{ flexDirection: 'row', gap: 24 }} accessibilityRole="tablist">
      {items.map(([key, label]) => (
        <V2Pressable key={key} testID={testID && `${testID}-${key}`} accessibilityRole="tab" accessibilityLabel={label}
          accessibilityState={{ selected: key === value }} hitSlop={{ left: 8, right: 8 }} onPress={() => onChange(key)}
          style={[styles.tab, { borderColor: key === value ? c.acc : 'transparent' }]}>
          <Text style={{ fontFamily: SONG, fontSize: 19, fontWeight: key === value ? '700' : '500',
            color: key === value ? c.ink : c.ink3 }}>{label}</Text>
        </V2Pressable>
      ))}
    </View>
  );
}

// ---------- 底色 ----------
/** 近黑（或米白）底加两团很淡的光，对应设计稿 #p::before。 */
export const Glow = React.memo(function Glow() {
  const { c, w, h } = useV2();
  const a = c.glowAlpha;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <Svg width={w} height={h}>
        <Defs>
          <RadialGradient id="v2g1"><Stop offset="0" stopColor={c.glow} stopOpacity={a} /><Stop offset="1" stopColor={c.glow} stopOpacity={0} /></RadialGradient>
          <RadialGradient id="v2g2"><Stop offset="0" stopColor={c.glow} stopOpacity={a * 0.42} /><Stop offset="1" stopColor={c.glow} stopOpacity={0} /></RadialGradient>
        </Defs>
        <Ellipse cx={w * 0.02} cy={h} rx={w * 0.46} ry={h * 0.5} fill="url(#v2g2)" />
        <Ellipse cx={w * 0.62} cy={h * 0.32} rx={w * 0.6} ry={h * 0.78} fill="url(#v2g1)" />
      </Svg>
    </View>
  );
});

// ---------- 文字 ----------
/** 竖排文字：一字一格，从右往左排列。React Native 没有 writing-mode。 */
export function VerticalText({ columns, size, pitch, columnWidth, style, animateFrom }: {
  columns: readonly string[]; size: number;
  /** 相邻两字中心的距离 */
  pitch: number;
  columnWidth: number;
  style?: StyleProp<TextStyle>;
  /** 给出时逐字浮现，每字晚 70 毫秒 */
  animateFrom?: number;
}) {
  return (
    // 稿子里字距加在字的下方，这里字在格子正中，所以整体上提半个字距
    <View accessible accessibilityRole="text" accessibilityLabel={columns.join('')}
      style={{ flexDirection: 'row-reverse', transform: [{ translateY: -(pitch - size) / 2 - size * 0.04 }] }}>
      {columns.map((column, i) => (
        <View key={i} style={{ width: columnWidth }}>
          {[...column].map((char, k) => {
            if (/\s/.test(char)) {
              const gap = <View style={{ width: columnWidth, height: Math.round(pitch * 0.28) }} />;
              return animateFrom == null ? <View key={k}>{gap}</View> : <Rise key={k} delay={animateFrom + k * 70}>{gap}</Rise>;
            }
            // 竖排时句读在字格右上角
            const mark = '，。、'.includes(char);
            const text = (
              <Text allowFontScaling={false} style={[{ width: columnWidth, height: pitch, lineHeight: pitch, fontSize: size,
                textAlign: 'center' }, style, mark && { transform: [{ translateX: size * 0.6 }, { translateY: -size * 0.55 }] }]}>
                {char}
              </Text>
            );
            return animateFrom == null ? <View key={k}>{text}</View>
              : <Rise key={k} delay={animateFrom + k * 70}>{text}</Rise>;
          })}
        </View>
      ))}
    </View>
  );
}

/** 从下方浮现。 */
export function Rise({ children, delay = 0, from = 24, duration = 650, style, testID }: {
  children: React.ReactNode; delay?: number; from?: number; duration?: number; style?: StyleProp<ViewStyle>; testID?: string;
}) {
  const { reduced } = useV2();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    p.value = reduced ? 1 : withDelay(delay, withTiming(1, { duration, ...MOTION.rise }));
  }, [p, reduced, delay, duration]);
  const anim = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: (1 - p.value) * from }] }));
  return <Animated.View testID={testID} style={[style, anim]}>{children}</Animated.View>;
}

// ---------- 按住确认 ----------
const Ring = Animated.createAnimatedComponent(Circle);
const RING = 2 * Math.PI * 56;

export interface HoldProps {
  label: string;
  /** 圆钮上的两个字 */
  text?: string;
  holdMs: number;
  disabled?: boolean;
  /** 已经按满，正在等电脑确认：圆环保持满格 */
  busy?: boolean;
  testID?: string;
  onStart?: () => void;
  /** 没按满就松手、被禁用、切到后台、页面卸下都会触发 */
  onCancel?: () => void;
  onDone: () => void;
}

export { type KeyDownEventLike, webKeyProps };

export interface HoldGestureOptions {
  holdMs: number;
  armTimeoutMs?: number;
  disabled?: boolean;
  busy?: boolean;
  onStart?: () => void;
  onCancel?: () => void;
  onDone: () => void;
}

const HOLD_BUSY_HANDOFF_MS = 80;
const DEFAULT_ARM_TIMEOUT_MS = 4000;
const ARMED_STATUS_TEXT = '已就绪，再次点击或按回车确认，按 Esc 取消';
const CANCELED_STATUS_TEXT = '已取消确认';

function announceLive(message: string) {
  if (!message) return;
  AccessibilityInfo?.announceForAccessibility?.(message);
}

/** 共享长按手势状态机：统一计时器清理、AppState 退后台重置、busy 满格保持、完成/松手回退，以及键盘/单指两步确认。 */
export function useHoldGesture({
  holdMs,
  armTimeoutMs = DEFAULT_ARM_TIMEOUT_MS,
  disabled = false,
  busy = false,
  onStart,
  onCancel,
  onDone,
}: HoldGestureOptions) {
  const progress = useSharedValue(busy ? 1 : 0);
  const [armed, setArmed] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const armedRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handoffTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedHoldRef = useRef(false);
  const suppressNextPressRef = useRef(false);
  const latest = useRef({ onStart, onCancel, onDone, busy, disabled });
  latest.current = { onStart, onCancel, onDone, busy, disabled };

  const clearArmTimer = useCallback(() => {
    if (armTimer.current !== null) {
      clearTimeout(armTimer.current);
      armTimer.current = null;
    }
  }, []);

  const cancelArm = useCallback((announce = true, notifyCancel = false) => {
    clearArmTimer();
    suppressNextPressRef.current = false;
    if (!armedRef.current) return;
    armedRef.current = false;
    setArmed(false);
    if (announce) {
      setStatusMessage(CANCELED_STATUS_TEXT);
      announceLive(CANCELED_STATUS_TEXT);
    } else {
      setStatusMessage('');
    }
    if (notifyCancel) {
      latest.current.onCancel?.();
    }
  }, [clearArmTimer]);

  const clearHandoff = useCallback(() => {
    if (handoffTimer.current === null) return;
    clearTimeout(handoffTimer.current);
    handoffTimer.current = null;
  }, []);

  const stop = useCallback(() => {
    const hadHandoff = handoffTimer.current !== null;
    clearHandoff();
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
      progress.value = withTiming(0, { ...MOTION.holdBack, reduceMotion: ReduceMotion.Never });
      if (!armedRef.current) {
        latest.current.onCancel?.();
      }
      return;
    }
    if (hadHandoff && !latest.current.busy) {
      progress.value = withTiming(0, { ...MOTION.holdBack, reduceMotion: ReduceMotion.Never });
    }
  }, [clearHandoff, progress]);

  useEffect(() => {
    if (disabled || busy) {
      stop();
      cancelArm(false, true);
    }
  }, [disabled, busy, stop, cancelArm]);

  const prevBusy = useRef(busy);
  useEffect(() => {
    if (busy) {
      clearHandoff();
      progress.value = 1;
    } else if (prevBusy.current) {
      progress.value = withTiming(0, { ...MOTION.holdBack, reduceMotion: ReduceMotion.Never });
    }
    prevBusy.current = busy;
  }, [busy, clearHandoff, progress]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        stop();
        cancelArm(false);
      }
    });
    return () => {
      sub.remove();
      stop();
      cancelArm(false);
      if (suppressPressTimer.current !== null) {
        clearTimeout(suppressPressTimer.current);
        suppressPressTimer.current = null;
      }
    };
  }, [stop, cancelArm]);

  const arm = useCallback(() => {
    if (latest.current.disabled || latest.current.busy) return;
    clearArmTimer();
    const wasArmed = armedRef.current;
    armedRef.current = true;
    setArmed(true);
    setStatusMessage(ARMED_STATUS_TEXT);
    announceLive(ARMED_STATUS_TEXT);
    if (!wasArmed) {
      latest.current.onStart?.();
    }
    armTimer.current = setTimeout(() => {
      armTimer.current = null;
      cancelArm(true, true);
    }, armTimeoutMs);
  }, [armTimeoutMs, cancelArm, clearArmTimer]);

  const confirm = useCallback(() => {
    if (latest.current.disabled || latest.current.busy) return;
    clearArmTimer();
    armedRef.current = false;
    setArmed(false);
    setStatusMessage('');
    latest.current.onDone();
  }, [clearArmTimer]);

  const start = useCallback(() => {
    if (disabled || latest.current.busy || timer.current !== null) return;
    clearHandoff();
    completedHoldRef.current = false;
    // 进度是操作反馈，开了「减弱动态效果」也要走完，所以不跟随系统设置。
    progress.value = withTiming(1, { duration: holdMs, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    timer.current = setTimeout(() => {
      timer.current = null;
      completedHoldRef.current = true;
      clearArmTimer();
      if (armedRef.current) {
        armedRef.current = false;
        setArmed(false);
      }
      setStatusMessage('');
      latest.current.onDone();
      if (!latest.current.busy) {
        handoffTimer.current = setTimeout(() => {
          handoffTimer.current = null;
          if (!latest.current.busy) {
            progress.value = withTiming(0, { ...MOTION.holdBack, reduceMotion: ReduceMotion.Never });
          }
        }, HOLD_BUSY_HANDOFF_MS);
      }
    }, holdMs);
    if (!armedRef.current) {
      latest.current.onStart?.();
    }
  }, [clearArmTimer, clearHandoff, disabled, holdMs, progress]);

  const release = useCallback(() => {
    if (timer.current !== null) {
      stop();
      return;
    }
    // 按满后的交接窗口内或已进入 busy，不提前回退，避免异步状态提交前闪烁
    if (handoffTimer.current !== null || latest.current.busy) return;
    // 按满后没进入等待（比如未传 busy 或断线没发出去），进度要退回，不能停在满格
    progress.value = withTiming(0, { ...MOTION.holdBack, reduceMotion: ReduceMotion.Never });
  }, [progress, stop]);

  const press = useCallback(() => {
    if (suppressNextPressRef.current) {
      suppressNextPressRef.current = false;
      return;
    }
    if (completedHoldRef.current) {
      completedHoldRef.current = false;
      return;
    }
    if (latest.current.disabled || latest.current.busy) return;
    if (armedRef.current) confirm();
    else arm();
  }, [arm, confirm]);

  const onBlur = useCallback(() => {
    stop();
    cancelArm(true, true);
  }, [cancelArm, stop]);

  const onKeyDown = useCallback((e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (key === 'Escape') {
      if (armedRef.current) {
        e.preventDefault?.();
        e.stopPropagation?.();
        cancelArm(true, true);
      }
      return;
    }
    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      if (latest.current.disabled || latest.current.busy) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      suppressNextPressRef.current = true;
      if (suppressPressTimer.current !== null) clearTimeout(suppressPressTimer.current);
      suppressPressTimer.current = setTimeout(() => {
        suppressPressTimer.current = null;
        suppressNextPressRef.current = false;
      }, 0);
      if (armedRef.current) confirm();
      else arm();
    }
  }, [arm, cancelArm, confirm]);

  return {
    progress,
    armed,
    statusMessage,
    start,
    release,
    stop,
    arm,
    confirm,
    cancelArm,
    press,
    onBlur,
    onKeyDown,
  };
}

/** 按住圆钮：松手退回，按满触发一次；同时支持键盘与单指两步确认。 */
export function HoldDial({ label, text = '按住', holdMs, disabled = false, busy = false, testID, onStart, onCancel, onDone }: HoldProps) {
  const { c } = useV2();
  const { progress: p, armed, statusMessage, start, release, press, onBlur, onKeyDown } = useHoldGesture({
    holdMs,
    disabled,
    busy,
    onStart,
    onCancel,
    onDone,
  });
  const blocked = disabled || busy;
  const ring = useAnimatedProps(() => ({ strokeDashoffset: RING * (1 - p.value), opacity: Math.min(1, p.value * 20) }));
  const shrink = useAnimatedStyle(() => ({ transform: [{ scale: 1 - p.value * 0.1 }] }));
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${label}，再次确认` : label}
      accessibilityHint={armed ? ARMED_STATUS_TEXT : '长按执行，或点击、按回车或空格两次确认'}
      accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked}
      onPressIn={start}
      onPressOut={release}
      onPress={press}
      onBlur={onBlur}
      {...webKeyProps(onKeyDown)}
      style={styles.dial}
    >
      <Svg width={136} height={136} viewBox="0 0 148 148" style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}>
        {armed && (
          <Circle cx={74} cy={74} r={56} fill="none" stroke={c.acc} strokeWidth={4} strokeDasharray={[10, 6]} />
        )}
        <Ring cx={74} cy={74} r={56} fill="none" stroke={c.ink} strokeWidth={4} strokeDasharray={[RING, RING]} animatedProps={ring} />
      </Svg>
      <Animated.View style={shrink}>
        <RoundFace text={armed ? '确认' : text} disabled={disabled && !busy} />
      </Animated.View>
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
    </Pressable>
  );
}

function RoundFace({ text, size = 88, fontSize = 22, disabled }: { text: string; size?: number; fontSize?: number; disabled?: boolean }) {
  const { c } = useV2();
  return (
    <View style={[styles.center, { width: size, height: size, borderRadius: size / 2,
      boxShadow: disabled ? `inset 0 0 0 1px ${c.ink3}` : `0 12px 34px ${mix(c.acc, 0.28)}` }]}>
      {!disabled && <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs><RadialGradient id="v2cta" cx="36%" cy="26%" r="98%">
          <Stop offset="0" stopColor={c.ctaHi} /><Stop offset="0.56" stopColor={c.acc} /><Stop offset="1" stopColor={c.ctaLo} />
        </RadialGradient></Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill="url(#v2cta)" />
      </Svg>}
      <Text allowFontScaling={false} style={{ fontFamily: SONG, fontWeight: '700', fontSize, letterSpacing: fontSize * 0.06,
        color: disabled ? c.ink3 : c.on }}>{text}</Text>
    </View>
  );
}

/** 点一下就生效的圆钮。 */
export function RoundButton({ text, label, size = 104, fontSize = 20, onPress, disabled, testID }: {
  text: string; label?: string; size?: number; fontSize?: number; onPress: () => void; disabled?: boolean; testID?: string;
}) {
  const { c, reduced } = useV2();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label ?? text}
      accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={disabled ? undefined : onPress}
      onFocus={() => { if (Platform.OS === 'web') setFocused(true); }}
      onBlur={() => { if (Platform.OS === 'web') setFocused(false); }}
      style={state => [
        disabled && { opacity: 0.45 },
        !disabled && state.pressed && (reduced ? { opacity: 0.78 } : { transform: [{ scale: 0.94 }] }),
        Platform.OS === 'web' && !disabled && (focused || Boolean((state as { focused?: boolean }).focused))
          ? ({ borderRadius: size / 2, outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.acc, outlineOffset: 2 } as unknown as ViewStyle)
          : false,
      ]}>
      <RoundFace text={text} size={size} fontSize={fontSize} />
    </Pressable>
  );
}

// ---------- 头像、提示、对话框 ----------
// iOS 只认亮度滤镜，灰度会被忽略
const GREY = { filter: 'grayscale(1) brightness(0.5)' } as object;
export function Avatar({ source, name, size, dim, decorative = false }: {
  source: ImageSource | null; name: string; size: number; dim?: 'taken' | 'idle'; decorative?: boolean;
}) {
  const { c } = useV2();
  const [failed, setFailed] = useState<unknown>(null);
  const avatarAlt = decorative ? '' : (name ? `${name}的头像` : '头像');
  return (
    <View style={[styles.center, { width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: c.soft,
      opacity: dim === 'taken' ? 0.6 : dim === 'idle' ? 0.7 : 1 }]}>
      {source && failed !== source
        ? <Image source={source} alt={avatarAlt} accessibilityLabel={avatarAlt}
            accessible={!decorative} accessibilityElementsHidden={decorative}
            importantForAccessibility={decorative ? 'no' : 'auto'}
            contentFit="cover" transition={0} cachePolicy="memory-disk" onError={() => setFailed(source)}
            style={[StyleSheet.absoluteFill, dim === 'taken' && GREY]} />
        : <Text allowFontScaling={false} style={{ fontFamily: SONG, fontWeight: '600', fontSize: size * 0.42, color: c.ink2 }}>{[...name][0]}</Text>}
    </View>
  );
}

/** 一句话提示。给 onPress 时点一下关掉。 */
export function Toast({ text, bottom, onPress, label, testID }: { text: string; bottom: number; onPress?: () => void; label?: string; testID?: string }) {
  const { c } = useV2();
  return (
    <View testID={testID} pointerEvents="box-none" style={[styles.toastRow, { bottom }]}>
      <Rise from={22} duration={300}>
        <V2Pressable disabled={!onPress} dimWhenDisabled={false} feedback={onPress ? 'opacity' : 'none'}
          onPress={onPress} accessibilityRole={onPress ? 'button' : 'alert'} accessibilityLabel={label ?? text}
          accessibilityLiveRegion="polite" style={[styles.toast, { backgroundColor: mix(c.pop, 0.94) }]}>
          <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink }}>{text}</Text>
        </V2Pressable>
      </Rise>
    </View>
  );
}

/** 居中的确认框，对应设计稿 .dg.m。 */
export function Dialog({ title, body, children, onClose }: { title: string; body: string; children: React.ReactNode; onClose: () => void }) {
  const { c } = useV2();
  const titleId = useId();
  useAndroidBack(60, true, () => { onClose(); return true; });
  return (
    <WebDialogContainer
      accessibilityViewIsModal
      onClose={onClose}
      labelledBy={titleId}
      accessibilityLabel={title}
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.drawer }]}
    >
      <Pressable accessibilityRole="button" accessibilityLabel="取消" {...WEB_NON_FOCUSABLE_PROPS} onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(${c.veil},.62)` }]} />
      <Rise from={22} duration={300} style={[styles.dialog, { backgroundColor: c.pop, boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}` }]}>
        <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={{ fontFamily: SONG, fontWeight: '600', fontSize: 30, color: c.ink }}>{title}</Text>
        <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 18, lineHeight: 32, color: c.ink2, textAlign: 'center' }}>{body}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 40, marginTop: 12 }}>{children}</View>
      </Rise>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  icon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  textButton: { height: 48, paddingHorizontal: 4, justifyContent: 'center' },
  capsule: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3, paddingHorizontal: 8 },
  tab: { height: 46, justifyContent: 'center', borderBottomWidth: 2 },
  dial: { width: 136, height: 136, alignItems: 'center', justifyContent: 'center' },
  toastRow: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: V2_LAYERS.toast },
  toast: { paddingVertical: 11, paddingHorizontal: 24, borderRadius: 24,
    boxShadow: SHADOW.toast },
  dialog: { width: 520, maxWidth: '88%', borderRadius: 28, paddingTop: 42, paddingHorizontal: 44, paddingBottom: 30, alignItems: 'center', gap: 14 },
  srOnlyWeb: { position: 'absolute', width: 1, height: 1, margin: -1, overflow: 'hidden', opacity: 0 },
  // iOS UIKit 会将 opacity: 0 的视图移出 UIAccessibility 树，原生端改用离屏定位 + 透明文字以保留 VoiceOver 可达性
  srOnlyNative: { position: 'absolute', width: 1, height: 1, left: -9999, overflow: 'hidden', color: 'transparent' },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  codeRow: { flexDirection: 'row', position: 'relative' },
  codeCell: { borderBottomWidth: 2, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
  codeChar: { fontFamily: SONG, fontWeight: '500' },
  codeDot: { width: 16, height: 16, borderRadius: 8 },
  codeCaret: { width: 2 },
  codeHiddenInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1,
    opacity: 0.01,
    fontSize: 20,
  },
});

// ---------- 语义标题与地标原语 ----------
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface ScreenHeadingProps extends TextProps {
  level?: HeadingLevel;
  /** 仅向辅助技术暴露页面标题、不占视觉布局（用于全画幅阅读或对话页） */
  visuallyHidden?: boolean;
}

/** 共享页面标题原语：同时提供原生 accessibilityRole="header" 与 Web role="heading" + aria-level。 */
export function ScreenHeading({ level = 1, visuallyHidden = false, style, ...rest }: ScreenHeadingProps) {
  const webHeadingProps = {
    role: 'heading',
    'aria-level': level,
  } as Record<string, unknown>;
  const hiddenStyle = visuallyHidden
    ? Platform.OS === 'web'
      ? styles.srOnlyWeb
      : styles.srOnlyNative
    : null;
  return (
    <Text
      {...rest}
      accessibilityRole="header"
      style={[hiddenStyle, style]}
      {...webHeadingProps}
    />
  );
}

export interface MainRegionProps extends ViewProps {
  /** 可选地标说明 */
  accessibilityLabel?: string;
}

/** 独立非 Frame 页面（Connect/Waiting/Download/Lobby）的主内容地标容器。 */
export function MainRegion({ style, ...rest }: MainRegionProps) {
  const webMainProps = { role: 'main' } as Record<string, unknown>;
  return <View {...rest} style={style} {...webMainProps} />;
}

export {
  LiveStatusRegion,
  useLiveAnnouncement,
  type LiveStatusMode,
  type LiveStatusRegionProps,
  type UseLiveAnnouncementOptions,
} from './liveRegion';
