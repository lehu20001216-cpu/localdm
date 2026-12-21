import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { normalizeButtonA11yProps } from '../components/webAria';
import { V3Icon, type V3IconName } from './icons';
import { V3_FONTS, useV3 } from './theme';

export interface V3ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title: string;
  /** primary 实心主操作（.bt），secondary 描边次操作（.bt.q） */
  variant?: 'primary' | 'secondary';
  icon?: V3IconName;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

/** 第三版主/次按钮（对应 屏.css .bt / .bt.q）。 */
export function V3Button({
  title,
  variant = 'primary',
  icon,
  disabled,
  accessibilityLabel,
  style,
  textStyle,
  onFocus,
  onBlur,
  ...rest
}: V3ButtonProps) {
  const { c, reduced } = useV3();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled === true;
  const isPrimary = variant === 'primary';
  const fgColor = isPrimary ? c.btnf : c.fg;
  const a11yProps = normalizeButtonA11yProps('button', { ...rest.accessibilityState, disabled: isDisabled });

  return (
    <Pressable
      {...rest}
      {...a11yProps}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      onFocus={event => {
        if (Platform.OS === 'web') setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        if (Platform.OS === 'web') setFocused(false);
        onBlur?.(event);
      }}
      style={state => [
        styles.button,
        isPrimary
          ? { backgroundColor: c.btn }
          : { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: c.ln2 },
        state.pressed && !isDisabled && (reduced ? { opacity: 0.78 } : { transform: [{ scale: 0.97 }], opacity: 0.88 }),
        Platform.OS === 'web' && !isDisabled && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 3 } as unknown as ViewStyle)
          : null,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {icon ? <V3Icon name={icon} size={20} color={fgColor} /> : null}
      <Text numberOfLines={1} style={[styles.buttonText, { color: fgColor }, textStyle]}>
        {title}
      </Text>
    </Pressable>
  );
}

export interface V3TextButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title: string;
  icon?: V3IconName;
  active?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

/** 第三版纯文字操作（对应 屏.css .tx）。 */
export function V3TextButton({
  title,
  icon,
  active = false,
  disabled,
  accessibilityLabel,
  style,
  textStyle,
  onFocus,
  onBlur,
  ...rest
}: V3TextButtonProps) {
  const { c } = useV3();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled === true;
  const a11yProps = normalizeButtonA11yProps('button', { ...rest.accessibilityState, disabled: isDisabled });

  return (
    <Pressable
      {...rest}
      {...a11yProps}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      onFocus={event => {
        if (Platform.OS === 'web') setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        if (Platform.OS === 'web') setFocused(false);
        onBlur?.(event);
      }}
      style={state => [
        styles.textBtn,
        state.pressed && !isDisabled && { opacity: 0.75 },
        Platform.OS === 'web' && !isDisabled && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 3 } as unknown as ViewStyle)
          : null,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {({ pressed }) => {
        const color = active || pressed ? c.fg : c.fg2;
        return (
          <>
            {icon ? <V3Icon name={icon} size={20} color={color} /> : null}
            <Text numberOfLines={1} style={[styles.textBtnLabel, { color }, textStyle]}>
              {title}
            </Text>
          </>
        );
      }}
    </Pressable>
  );
}

export interface V3IconButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  icon: V3IconName;
  label: string;
  active?: boolean;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

/** 第三版 46x46 图标按钮（对应 屏.css .ib）。 */
export function V3IconButton({
  icon,
  label,
  active = false,
  size = 22,
  disabled,
  style,
  onFocus,
  onBlur,
  ...rest
}: V3IconButtonProps) {
  const { c, reduced } = useV3();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled === true;
  const a11yProps = normalizeButtonA11yProps('button', { ...rest.accessibilityState, disabled: isDisabled });

  return (
    <Pressable
      {...rest}
      {...a11yProps}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={2}
      onFocus={event => {
        if (Platform.OS === 'web') setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        if (Platform.OS === 'web') setFocused(false);
        onBlur?.(event);
      }}
      style={state => [
        styles.iconBtn,
        (active || (state.pressed && !isDisabled)) && { backgroundColor: c.ln },
        state.pressed && !isDisabled && !reduced && { transform: [{ scale: 0.92 }] },
        Platform.OS === 'web' && !isDisabled && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 2 } as unknown as ViewStyle)
          : null,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {({ pressed }) => (
        <V3Icon name={icon} size={size} color={active || pressed ? c.fg : c.fg2} />
      )}
    </Pressable>
  );
}

export interface V3MicButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  active?: boolean;
  label?: string;
  style?: StyleProp<ViewStyle>;
}

/** 第三版 60x60 圆形麦克风按钮（对应 屏.css .mic）。 */
export function V3MicButton({
  active = false,
  label = '按住问主持人',
  disabled,
  style,
  onFocus,
  onBlur,
  ...rest
}: V3MicButtonProps) {
  const { c, reduced } = useV3();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled === true;
  const a11yProps = normalizeButtonA11yProps('button', { ...rest.accessibilityState, disabled: isDisabled });

  return (
    <Pressable
      {...rest}
      {...a11yProps}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      onFocus={event => {
        if (Platform.OS === 'web') setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        if (Platform.OS === 'web') setFocused(false);
        onBlur?.(event);
      }}
      style={state => [
        styles.micBtn,
        { backgroundColor: active ? c.mark : c.btn },
        state.pressed && !isDisabled && (reduced ? { opacity: 0.8 } : { transform: [{ scale: 0.94 }] }),
        Platform.OS === 'web' && !isDisabled && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 3 } as unknown as ViewStyle)
          : null,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      <V3Icon name="mic" size={25} color={active ? c.ink : c.btnf} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 52,
    paddingHorizontal: 26,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  buttonText: {
    fontFamily: V3_FONTS.hei,
    fontSize: 17,
    fontWeight: '600',
  },
  textBtn: {
    minHeight: 44,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textBtnLabel: {
    fontFamily: V3_FONTS.hei,
    fontSize: 16,
    fontWeight: '500',
  },
  iconBtn: {
    width: 46,
    height: 46,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtn: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.38,
  },
});
