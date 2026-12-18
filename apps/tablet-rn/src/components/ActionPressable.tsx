import React, { useState } from 'react';
import { Pressable, StyleSheet, type PressableProps, type ViewStyle } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { controlState } from '../theme/touch';
import { normalizeButtonA11yProps } from './webAria';

// Keep the native responder and every supplied event. A negative outline offset
// avoids moving content and works inside clipping glass surfaces too.
export function ActionPressable(props: PressableProps) {
  const { style, onFocus, onBlur, onHoverIn, onHoverOut, accessibilityRole, accessibilityState, accessibilityValue } = props;
  const [focus, setFocus] = useState(false);
  const [hover, setHover] = useState(false);
  const palette = useTheme();
  const busy = accessibilityState?.busy === true;
  const disabled = props.disabled === true || accessibilityState?.disabled === true;
  const a11yProps = normalizeButtonA11yProps(accessibilityRole, accessibilityState, accessibilityValue);
  return (
    <Pressable
      {...props}
      {...a11yProps}
      onFocus={(event) => { setFocus(true); onFocus?.(event); }}
      onBlur={(event) => { setFocus(false); onBlur?.(event); }}
      onHoverIn={(event) => { setHover(true); onHoverIn?.(event); }}
      onHoverOut={(event) => { setHover(false); onHoverOut?.(event); }}
      style={(interaction) => {
        const base = typeof style === 'function' ? style(interaction) : style;
        const state = controlState(disabled, busy, interaction.pressed, focus, hover);
        if (state === 'default') return base;
        const opacity = StyleSheet.flatten?.(base)?.opacity;
        if (state === 'disabled') {
          return opacity == null || (typeof opacity === 'number' && opacity > 0.55)
            ? [base, { opacity: 0.55 }] : base;
        }
        const accent: ViewStyle = {
          ...(opacity == null && (state === 'pressed' || state === 'loading') ? { opacity: 0.75 } : {}),
          outlineStyle: 'solid',
          outlineOffset: -2,
          outlineWidth: state === 'hover' ? 1 : 2,
          outlineColor: state === 'focus-visible' ? palette.ink
            : state === 'hover' ? palette.ink3 : palette.brass,
        };
        return [base, accent];
      }}
    />
  );
}
