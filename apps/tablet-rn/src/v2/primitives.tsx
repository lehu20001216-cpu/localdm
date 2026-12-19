import type { SFSymbol } from 'expo-symbols';
import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { normalizeButtonA11yProps } from '../components/webAria';
import { useV2 } from './theme';

type SvgPrimitives = {
  Svg: React.ComponentType<Record<string, unknown>>;
  Circle: React.ComponentType<Record<string, unknown>>;
  Path: React.ComponentType<Record<string, unknown>>;
  Rect: React.ComponentType<Record<string, unknown>>;
};

let svgCache: SvgPrimitives | null | undefined;
function getSvgPrimitives(): SvgPrimitives | null {
  if (svgCache !== undefined) return svgCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-svg') as Partial<{ default: SvgPrimitives['Svg'] } & SvgPrimitives>;
    svgCache = mod?.default && mod?.Circle && mod?.Path && mod?.Rect
      ? { Svg: mod.default, Circle: mod.Circle, Path: mod.Path, Rect: mod.Rect }
      : null;
  } catch {
    svgCache = null;
  }
  return svgCache;
}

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

type SymbolViewComponent = React.ComponentType<{
  name: SFSymbol;
  size?: number;
  tintColor?: string;
  weight?: 'regular';
  fallback?: React.ReactNode;
}>;

let symbolViewModule: SymbolViewComponent | null | undefined;
function getSymbolView(): SymbolViewComponent | null {
  if (symbolViewModule !== undefined) return symbolViewModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-symbols') as { SymbolView?: SymbolViewComponent };
    symbolViewModule = mod?.SymbolView ?? null;
  } catch {
    symbolViewModule = null;
  }
  return symbolViewModule;
}

export function Icon({ name, size = 23, color }: { name: V2Icon; size?: number; color: string }) {
  const icon: { sf: SFSymbol; shapes: Shape[] } = ICONS[name];
  const strokeProps = {
    fill: 'none' as const,
    stroke: color,
    strokeWidth: 1.65,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  const svg = getSvgPrimitives();
  const drawn = svg ? (
    <svg.Svg width={size} height={size} viewBox="0 0 24 24" {...strokeProps}>
      {icon.shapes.map((p, k) => p.d ? <svg.Path key={k} d={p.d} {...strokeProps} fill={p.fill ? color : 'none'} />
        : p.c ? <svg.Circle key={k} cx={p.c[0]} cy={p.c[1]} r={p.c[2]} {...strokeProps} />
          : <svg.Rect key={k} x={p.r![0]} y={p.r![1]} width={p.r![2]} height={p.r![3]} rx={p.r![4]} {...strokeProps} />)}
    </svg.Svg>
  ) : null;
  if (Platform.OS !== 'ios') return drawn;
  const SymbolView = getSymbolView();
  if (!SymbolView) return drawn;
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
        { transform: [{ scale: state.pressed && !rest.disabled && !reduced ? 0.9 : 1 }] },
        state.pressed && !rest.disabled && (reduced ? { opacity: 0.72, backgroundColor: c.soft } : { backgroundColor: c.soft }),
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

const styles = StyleSheet.create({
  icon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
});
