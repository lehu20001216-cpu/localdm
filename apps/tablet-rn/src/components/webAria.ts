import { Platform, type AccessibilityRole, type AccessibilityState } from 'react-native';

/**
 * On web, `role="button"` + `aria-selected` is invalid WAI-ARIA (WCAG 2.2 SC 4.1.2).
 * Converts `accessibilityState.selected` into `aria-pressed` on web while keeping
 * `accessibilityState.selected` intact on native iOS/Android.
 */
export function normalizeButtonA11yProps(
  accessibilityRole?: AccessibilityRole,
  accessibilityState?: AccessibilityState,
): {
  accessibilityState?: AccessibilityState;
  'aria-pressed'?: boolean;
} {
  if (
    Platform.OS === 'web' &&
    accessibilityRole === 'button' &&
    accessibilityState?.selected !== undefined
  ) {
    const { selected, ...rest } = accessibilityState;
    const hasRest = Object.keys(rest).length > 0;
    return {
      accessibilityState: hasRest ? rest : undefined,
      'aria-pressed': selected,
    };
  }
  return { accessibilityState };
}

/**
 * Helper for standalone toggle buttons (`role="button"`):
 * - Web: emits `aria-pressed={pressed}` and omits `selected` from `accessibilityState`.
 * - Native (iOS/Android): preserves `accessibilityState={{ ...extraState, selected: pressed }}`.
 */
export function toggleButtonA11y(
  pressed: boolean,
  extraState?: Omit<AccessibilityState, 'selected'>,
): {
  accessibilityRole: 'button';
  accessibilityState?: AccessibilityState;
  'aria-pressed'?: boolean;
} {
  if (Platform.OS === 'web') {
    const hasExtra = extraState !== undefined && Object.keys(extraState).length > 0;
    return {
      accessibilityRole: 'button',
      ...(hasExtra ? { accessibilityState: extraState } : null),
      'aria-pressed': pressed,
    };
  }
  return {
    accessibilityRole: 'button',
    accessibilityState: { ...extraState, selected: pressed },
  };
}

/**
 * Props to remove a backdrop Pressable from web keyboard Tab order
 * (Escape and the close button handle keyboard dismissal).
 */
export const WEB_NON_FOCUSABLE_PROPS: Record<string, unknown> =
  Platform.OS === 'web' ? { tabIndex: -1 } : {};
