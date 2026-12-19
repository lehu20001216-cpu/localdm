import { SymbolView, type SFSymbol } from 'expo-symbols';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { publicHostModelLabel } from '../../../hostModelName';
import { V2Pressable } from '../v2/kit';
import { SONG, useV2 } from '../v2/theme';

type IconElem =
  | { kind: 'path'; d: string; fill?: boolean }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: boolean }
  | { kind: 'circle'; cx: number; cy: number; r: number; fill?: boolean }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number };

const EXTRA_ICONS = {
  play: {
    sf: 'play.fill',
    els: [{ kind: 'path', d: 'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z', fill: true }],
  },
  pause: {
    sf: 'pause.fill',
    els: [
      { kind: 'rect', x: 14, y: 3, w: 5, h: 18, rx: 1, fill: true },
      { kind: 'rect', x: 5, y: 3, w: 5, h: 18, rx: 1, fill: true },
    ],
  },
  stop: {
    sf: 'stop.fill',
    els: [{ kind: 'rect', x: 3, y: 3, w: 18, h: 18, rx: 2, fill: true }],
  },
  plus: {
    sf: 'plus',
    els: [{ kind: 'path', d: 'M5 12h14M12 5v14' }],
  },
  mic: {
    sf: 'mic',
    els: [
      { kind: 'path', d: 'M12 19v3M19 10v2a7 7 0 0 1-14 0v-2' },
      { kind: 'rect', x: 9, y: 2, w: 6, h: 13, rx: 3 },
    ],
  },
  send: {
    sf: 'arrow.up',
    els: [{ kind: 'path', d: 'm5 12 7-7 7 7M12 19V5' }],
  },
  hint: {
    sf: 'lightbulb',
    els: [{ kind: 'path', d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4' }],
  },
  card: {
    sf: 'rectangle.stack',
    els: [
      { kind: 'path', d: 'M7 2h10M5 6h14' },
      { kind: 'rect', x: 3, y: 10, w: 18, h: 12, rx: 2 },
    ],
  },
  undo: {
    sf: 'arrow.uturn.backward',
    els: [{ kind: 'path', d: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' }],
  },
  redo: {
    sf: 'arrow.uturn.forward',
    els: [{ kind: 'path', d: 'm15 14 5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13' }],
  },
  trash: {
    sf: 'trash',
    els: [{ kind: 'path', d: 'M10 11v6M14 11v6M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }],
  },
  hand: {
    sf: 'hand.raised',
    els: [{ kind: 'path', d: 'M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15' }],
  },
  hl: {
    sf: 'highlighter',
    els: [
      { kind: 'path', d: 'm9 11-6 6v3h9l3-3' },
      { kind: 'path', d: 'm22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4' },
    ],
  },
  rub: {
    sf: 'eraser',
    els: [{ kind: 'path', d: 'M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21m-7.752-9.91 8.828 8.828' }],
  },
  pen: {
    sf: 'pencil',
    els: [{ kind: 'path', d: 'M13 21h8M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }],
  },
  share: {
    sf: 'square.and.arrow.up',
    els: [{ kind: 'path', d: 'M12 2v13m4-9-4-4-4 4M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8' }],
  },
  eye: {
    sf: 'eye',
    els: [
      { kind: 'path', d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' },
      { kind: 'circle', cx: 12, cy: 12, r: 3 },
    ],
  },
  dev: {
    sf: 'ipad',
    els: [
      { kind: 'rect', x: 4, y: 2, w: 16, h: 20, rx: 2 },
      { kind: 'line', x1: 12, y1: 18, x2: 12.01, y2: 18 },
    ],
  },
  more: {
    sf: 'ellipsis',
    els: [
      { kind: 'circle', cx: 12, cy: 12, r: 1, fill: true },
      { kind: 'circle', cx: 19, cy: 12, r: 1, fill: true },
      { kind: 'circle', cx: 5, cy: 12, r: 1, fill: true },
    ],
  },
  cam0: {
    sf: 'video.slash',
    els: [{ kind: 'path', d: 'M14.564 14.558a3 3 0 1 1-4.122-4.121M2 2l20 20M20 20H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 .819-.175M9.695 4.024A2 2 0 0 1 10.004 4h3.993a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v7.344' }],
  },
  re: {
    sf: 'arrow.counterclockwise',
    els: [{ kind: 'path', d: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v4h4' }],
  },
  bookmark: {
    sf: 'bookmark',
    els: [{ kind: 'path', d: 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }],
  },
  bookmarkFill: {
    sf: 'bookmark.fill',
    els: [{ kind: 'path', d: 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z', fill: true }],
  },
  note: {
    sf: 'note.text',
    els: [
      { kind: 'path', d: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z' },
      { kind: 'path', d: 'M14 2v4a2 2 0 0 0 2 2h4M8 13h8M8 17h5' },
    ],
  },
  crop: {
    sf: 'crop',
    els: [{ kind: 'path', d: 'M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2' }],
  },
  board: {
    sf: 'rectangle.righthalf.inset.filled',
    els: [
      { kind: 'rect', x: 3, y: 3, w: 18, h: 18, rx: 2 },
      { kind: 'path', d: 'M14 3v18' },
    ],
  },
  list: {
    sf: 'list.bullet',
    els: [{ kind: 'path', d: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01' }],
  },
  textBox: {
    sf: 'textformat',
    els: [{ kind: 'path', d: 'M4 7V4h16v3M9 20h6M12 4v16' }],
  },
} satisfies Record<string, { sf: SFSymbol; els: IconElem[] }>;

export type ExtraIconName = keyof typeof EXTRA_ICONS;

export function ExtraIcon({ name, size = 23, color }: { name: ExtraIconName; size?: number; color: string }) {
  const def: { sf: SFSymbol; els: IconElem[] } = EXTRA_ICONS[name];
  const resolvedSize = (name === 'play' || name === 'pause' || name === 'stop') && size === 23 ? 19 : size;
  const strokeProps = {
    stroke: color,
    strokeWidth: 1.65,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  const drawn = (
    <Svg
      width={resolvedSize}
      height={resolvedSize}
      viewBox="0 0 24 24"
      fill="none"
      {...strokeProps}
    >
      {def.els.map((el, k) => {
        if (el.kind === 'path') {
          return <Path key={k} d={el.d} fill={el.fill ? color : 'none'} {...strokeProps} />;
        }
        if (el.kind === 'circle') {
          return <Circle key={k} cx={el.cx} cy={el.cy} r={el.r} fill={el.fill ? color : 'none'} {...strokeProps} />;
        }
        if (el.kind === 'line') {
          return <Line key={k} x1={el.x1} y1={el.y1} x2={el.x2} y2={el.y2} {...strokeProps} />;
        }
        return <Rect key={k} x={el.x} y={el.y} width={el.w} height={el.h} rx={el.rx ?? 0} fill={el.fill ? color : 'none'} {...strokeProps} />;
      })}
    </Svg>
  );
  if (Platform.OS !== 'ios') return drawn;
  return <SymbolView name={def.sf} size={resolvedSize} tintColor={color} weight="regular" fallback={drawn} />;
}

export type ExtraIconButtonProps = Pick<PressableProps, 'onPress' | 'disabled' | 'testID' | 'accessibilityState'> & {
  icon: ExtraIconName;
  label: string;
  on?: boolean;
  /** 对应设计稿 .go0 实心高亮圆钮 */
  accent?: boolean;
  size?: number;
  iconSize?: number;
  style?: StyleProp<ViewStyle>;
};

export function ExtraIconButton({
  icon,
  label,
  on,
  accent,
  size = 46,
  iconSize,
  style,
  ...rest
}: ExtraIconButtonProps) {
  const { c, reduced } = useV2();
  const outlineDisabled = Boolean(accent && rest.disabled === true);
  const fg = outlineDisabled ? c.ink3 : accent ? c.on : on ? c.acc : c.ink;
  const effectiveIconSize = iconSize ?? (icon === 'play' || icon === 'pause' || icon === 'stop' ? 19 : 23);
  return (
    <Pressable
      {...rest}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={2}
      style={({ pressed }) => [
        styles.iconBtn,
        { width: size, height: size, borderRadius: size / 2 },
        accent && !outlineDisabled && { backgroundColor: c.acc },
        outlineDisabled && { backgroundColor: 'transparent', borderWidth: 1, borderColor: c.ink3 },
        { transform: [{ scale: pressed && !rest.disabled && !reduced ? 0.9 : 1 }] },
        pressed && !rest.disabled && (reduced ? { opacity: 0.72, backgroundColor: accent ? c.acc : c.soft } : { backgroundColor: accent ? c.acc : c.soft }),
        rest.disabled === true && !outlineDisabled && { opacity: 0.3 },
        style,
      ]}
    >
      <ExtraIcon name={icon} size={effectiveIconSize} color={fg} />
    </Pressable>
  );
}

/** 补充 TextButton 以便传递 disabled/color 变体；普通场合优先直接用 v2/kit.tsx 的 TextButton。 */
export function V2TextAction({
  text,
  label,
  on,
  style,
  textStyle,
  ...rest
}: Pick<PressableProps, 'onPress' | 'disabled' | 'testID' | 'accessibilityState'> & {
  text: string;
  label?: string;
  on?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}) {
  const { c, tall } = useV2();
  return (
    <V2Pressable
      {...rest}
      feedback="opacity"
      dimWhenDisabled={false}
      accessibilityRole="button"
      accessibilityLabel={label ?? text}
      style={[styles.textBtn, rest.disabled === true && { opacity: 0.4 }, style]}
    >
      {({ pressed }) => (
        <Text
          style={[
            {
              fontFamily: SONG,
              fontSize: tall ? 18 : 19,
              fontWeight: on ? '700' : '500',
              color: on ? c.acc : pressed ? c.ink : c.ink2,
            },
            textStyle,
          ]}
        >
          {text}
        </Text>
      )}
    </V2Pressable>
  );
}

// ---------- 模型图标与规整名称（不变量 T5） ----------
const MODEL_LOGO_PATHS = {
  codex: {
    viewBox: '100 100 411 411',
    d: 'M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135C385.113 126.072 422.85 134.862 449.492 161.505C476.136 188.149 484.925 225.888 475.862 259.85V259.854C500.696 284.735 511.95 321.81 502.198 358.207C492.447 394.602 464.161 421.084 430.215 430.217C421.083 464.162 394.603 492.448 358.206 502.199C321.812 511.951 284.734 500.693 259.852 475.864C225.887 484.927 188.15 476.137 161.507 449.495C134.864 422.851 126.073 385.111 135.136 351.149C110.304 326.266 99.0496 289.192 108.801 252.795C118.552 216.4 146.84 189.918 180.784 180.785C189.917 146.841 216.396 118.553 252.794 108.802ZM374.292 407.145C374.292 411.271 372.092 415.086 368.517 417.148L283.723 466.102C302.487 480.585 327.555 486.459 352.217 479.852C386.997 470.532 410.068 439.312 410.555 405.006V317.717C410.555 315.08 409.125 312.621 406.843 311.303L374.292 292.509V407.145ZM251.868 415.897C248.296 417.959 243.893 417.959 240.317 415.897L155.526 366.942C152.366 390.436 159.811 415.08 177.866 433.136H177.863C203.325 458.594 241.896 462.962 271.85 446.232L347.449 402.586C349.735 401.268 351.148 398.8 351.148 396.163V358.579L251.868 415.897ZM368.602 220.628C366.319 219.309 363.474 219.318 361.191 220.637L328.641 239.431L427.921 296.749C431.496 298.811 433.697 302.627 433.697 306.752V404.661C455.622 395.654 473.244 376.881 479.851 352.218C489.169 317.442 473.668 281.85 444.201 264.274L368.602 220.628ZM177.303 206.34C155.377 215.348 137.756 234.122 131.148 258.783C121.832 293.561 137.331 329.153 166.799 346.727L242.398 390.373C244.68 391.692 247.525 391.684 249.807 390.366L282.357 371.572L183.078 314.253C179.504 312.189 177.303 308.375 177.303 304.251V206.34ZM259.849 279.145V331.858L305.5 358.213L351.15 331.858V279.145L305.5 252.789L259.849 279.145ZM327.276 144.9C308.512 130.418 283.445 124.543 258.782 131.15C224.002 140.471 200.931 171.691 200.445 205.995V293.286C200.445 295.923 201.875 298.381 204.158 299.7L236.707 318.493V203.856C236.707 199.731 238.909 195.916 242.483 193.853L327.276 144.9ZM433.137 177.867C407.675 152.407 369.103 148.038 339.149 164.769L263.55 208.415C261.265 209.734 259.852 212.202 259.852 214.838V252.423L359.132 195.105C362.703 193.041 367.108 193.041 370.682 195.105L455.473 244.06C458.635 220.567 451.189 195.922 433.135 177.867H433.137Z',
  },
  claude: {
    viewBox: '0 0 256 257',
    d: 'm50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z',
  },
} as const;

export function formatModelName(raw?: string | null): string {
  if (!raw) return '';
  return publicHostModelLabel(raw) ?? raw;
}

export function inferModelVendor(raw?: string | null): 'claude' | 'gemini' | 'deepseek' | 'codex' {
  const lower = (raw ?? '').toLowerCase();
  if (lower.includes('claude')) return 'claude';
  if (lower.includes('gemini')) return 'gemini';
  if (lower.includes('deepseek')) return 'deepseek';
  return 'codex';
}

export function ModelLogo({ vendor = 'codex', size = 23 }: { vendor?: 'codex' | 'claude' | 'gemini' | 'deepseek'; size?: number }) {
  const { c } = useV2();
  if (vendor === 'claude') {
    return (
      <Svg width={size} height={size} viewBox={MODEL_LOGO_PATHS.claude.viewBox} accessibilityRole="image" accessibilityLabel="Claude 模型图标">
        <Path fillRule="evenodd" fill={c.modelClaude} d={MODEL_LOGO_PATHS.claude.d} />
      </Svg>
    );
  }
  if (vendor === 'gemini') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityRole="image" accessibilityLabel="Gemini 模型图标">
        <Path stroke={c.ink} strokeWidth={1.7} fill="none" d="M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z" />
      </Svg>
    );
  }
  if (vendor === 'deepseek') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityRole="image" accessibilityLabel="DeepSeek 模型图标">
        <Path stroke={c.ink} strokeWidth={1.7} strokeLinecap="round" fill="none" d="M2 8q5-4 10 0t10 0M2 13q5-4 10 0t10 0M2 18q5-4 10 0t10 0" />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox={MODEL_LOGO_PATHS.codex.viewBox} accessibilityRole="image" accessibilityLabel="OpenAI 模型图标">
      <Path fillRule="evenodd" fill={c.ink} d={MODEL_LOGO_PATHS.codex.d} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  iconBtn: { alignItems: 'center', justifyContent: 'center' },
  textBtn: { height: 48, paddingHorizontal: 4, justifyContent: 'center' },
});
