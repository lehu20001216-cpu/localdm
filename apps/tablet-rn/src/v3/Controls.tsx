import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { normalizeButtonA11yProps } from '../components/webAria';
import { V3_FONTS, useV3 } from './theme';

export interface V3MenuRowProps {
  label: string;
  /** 右侧辅助文案（如地址、大小） */
  value?: string;
  /** 右侧自定义控件（如 V3Switch / V3SegmentedControl） */
  right?: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  last?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** 第三版菜单行 / 设置行（对应 屏.css .row）。 */
export function V3MenuRow({
  label,
  value,
  right,
  onPress,
  disabled = false,
  last = false,
  testID,
  style,
}: V3MenuRowProps) {
  const { c } = useV3();
  const [focused, setFocused] = useState(false);

  const inner = (
    <>
      <Text style={[styles.rowLabel, { color: c.fg }]}>{label}</Text>
      <View style={styles.flex} />
      {value ? <Text style={[styles.rowValue, { color: c.fg2 }]}>{value}</Text> : null}
      {right}
    </>
  );

  const rowBase: StyleProp<ViewStyle> = [
    styles.row,
    !last && { borderBottomWidth: 1, borderBottomColor: c.ln },
    disabled && styles.disabled,
    style,
  ];

  if (!onPress) {
    return (
      <View testID={testID} style={rowBase}>
        {inner}
      </View>
    );
  }

  const a11yProps = normalizeButtonA11yProps('button', { disabled });
  return (
    <Pressable
      testID={testID}
      {...a11yProps}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}，${value}` : label}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => {
        if (Platform.OS === 'web') setFocused(true);
      }}
      onBlur={() => {
        if (Platform.OS === 'web') setFocused(false);
      }}
      style={state => [
        rowBase,
        state.pressed && !disabled && { opacity: 0.72 },
        Platform.OS === 'web' && !disabled && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: -2 } as unknown as ViewStyle)
          : null,
      ]}
    >
      {inner}
    </Pressable>
  );
}

export interface V3SwitchProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  testID?: string;
}

/** 第三版开关（对应 屏.css .sw / .sw.on）。 */
export function V3Switch({
  value,
  onValueChange,
  label,
  disabled = false,
  testID,
}: V3SwitchProps) {
  const { c } = useV3();
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        if (!disabled) onValueChange(!value);
      }}
      onFocus={() => {
        if (Platform.OS === 'web') setFocused(true);
      }}
      onBlur={() => {
        if (Platform.OS === 'web') setFocused(false);
      }}
      style={[
        styles.swTrack,
        { backgroundColor: value ? c.fg : c.ln2 },
        Platform.OS === 'web' && !disabled && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 3 } as unknown as ViewStyle)
          : null,
        disabled && styles.disabled,
      ]}
    >
      <View
        style={[
          styles.swThumb,
          {
            backgroundColor: value ? c.mark : c.sf,
            left: value ? 23 : 3,
          },
        ]}
      />
    </Pressable>
  );
}

export interface V3SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface V3SegmentedControlProps<T extends string> {
  options: readonly V3SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  testID?: string;
  accessibilityLabel?: string;
  pill?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** 第三版分段控件（对应 屏.css .seg）。 */
export function V3SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  testID,
  accessibilityLabel,
  pill = false,
  style,
}: V3SegmentedControlProps<T>) {
  const { c } = useV3();

  return (
    <View
      testID={testID}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.segTrack,
        { backgroundColor: c.ln, borderRadius: pill ? 26 : 12 },
        style,
      ]}
    >
      {options.map(opt => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            testID={testID ? `${testID}-${opt.value}` : undefined}
            accessibilityRole="tab"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(opt.value)}
            style={[
              styles.segBtn,
              { borderRadius: pill ? 22 : 9 },
              selected && { backgroundColor: c.btn },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.segLabel,
                {
                  color: selected ? c.btnf : c.fg2,
                  fontWeight: selected ? '600' : '500',
                },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface V3HighlightProps {
  children: React.ReactNode;
  serif?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

/** 第三版荧光笔标注（对应 屏.css .mk，#e6d35a 底 + #17201c 字）。 */
export function V3Highlight({
  children,
  serif = true,
  testID,
  style,
  textStyle,
}: V3HighlightProps) {
  const { c } = useV3();
  return (
    <View testID={testID} style={[styles.mark, { backgroundColor: c.mark }, style]}>
      <Text
        numberOfLines={1}
        style={[
          styles.markText,
          { color: c.ink, fontFamily: serif ? V3_FONTS.song : V3_FONTS.hei },
          textStyle,
        ]}
      >
        {children}
      </Text>
    </View>
  );
}

export interface V3DotProps {
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** 第三版未读圆点（对应 屏.css .dot，亮灯模式带深墨描边防失对比）。 */
export function V3Dot({ testID, style }: V3DotProps) {
  const { c, dark } = useV3();
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        styles.dot,
        { backgroundColor: c.mark },
        !dark && { borderWidth: 1.5, borderColor: c.ink },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    gap: 16,
  },
  rowLabel: {
    fontFamily: V3_FONTS.hei,
    fontSize: 17,
    fontWeight: '500',
  },
  rowValue: {
    fontFamily: V3_FONTS.hei,
    fontSize: 16,
  },
  flex: {
    flex: 1,
  },
  swTrack: {
    width: 50,
    height: 30,
    borderRadius: 15,
    position: 'relative',
    justifyContent: 'center',
  },
  swThumb: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    top: 3,
  },
  segTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    gap: 2,
  },
  segBtn: {
    height: 40,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segLabel: {
    fontFamily: V3_FONTS.hei,
    fontSize: 15,
  },
  mark: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderTopLeftRadius: 6,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 7,
    borderBottomLeftRadius: 3,
    alignSelf: 'flex-start',
  },
  markText: {
    fontSize: 18,
    fontWeight: '700',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  disabled: {
    opacity: 0.38,
  },
});
