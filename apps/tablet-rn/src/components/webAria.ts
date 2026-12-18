import { Platform, type AccessibilityRole, type AccessibilityState, type AccessibilityValue, type Role } from 'react-native';

export interface NormalizedWebA11yProps {
  role?: Role;
  accessibilityState?: AccessibilityState;
  accessibilityValue?: AccessibilityValue;
  'aria-pressed'?: boolean;
  'aria-checked'?: boolean | 'mixed';
  'aria-valuemin'?: number;
  'aria-valuemax'?: number;
  'aria-valuenow'?: number;
  'aria-valuetext'?: string;
}

/**
 * Normalizes React Native accessibility props for web WAI-ARIA compliance (WCAG 2.2 SC 4.1.2):
 * - `button` + `accessibilityState.selected` -> `aria-pressed` (omits invalid `aria-selected` on button)
 * - `radio` / `checkbox` + `accessibilityState.checked` -> explicit `aria-checked` on web
 * - `adjustable` + `accessibilityValue` -> `role="slider"` + `aria-valuemin`/`aria-valuemax`/`aria-valuenow`/`aria-valuetext`
 * Native iOS/Android keep standard React Native props intact.
 */
export function normalizeButtonA11yProps(
  accessibilityRole?: AccessibilityRole,
  accessibilityState?: AccessibilityState,
  accessibilityValue?: AccessibilityValue,
): NormalizedWebA11yProps {
  if (Platform.OS !== 'web') {
    return {
      ...(accessibilityState !== undefined ? { accessibilityState } : null),
      ...(accessibilityValue !== undefined ? { accessibilityValue } : null),
    };
  }

  const out: NormalizedWebA11yProps = {};

  if (accessibilityRole === 'button' && accessibilityState?.selected !== undefined) {
    const { selected, ...rest } = accessibilityState;
    const hasRest = Object.keys(rest).length > 0;
    out.accessibilityState = hasRest ? rest : undefined;
    out['aria-pressed'] = selected;
  } else if (
    (accessibilityRole === 'radio' || accessibilityRole === 'checkbox') &&
    accessibilityState?.checked !== undefined
  ) {
    out.accessibilityState = accessibilityState;
    out['aria-checked'] = accessibilityState.checked;
  } else if (accessibilityState !== undefined) {
    out.accessibilityState = accessibilityState;
  }

  if (accessibilityRole === 'adjustable') {
    out.role = 'slider';
    if (accessibilityValue) {
      out.accessibilityValue = accessibilityValue;
      if (accessibilityValue.min !== undefined) out['aria-valuemin'] = accessibilityValue.min;
      if (accessibilityValue.max !== undefined) out['aria-valuemax'] = accessibilityValue.max;
      if (accessibilityValue.now !== undefined) out['aria-valuenow'] = accessibilityValue.now;
      if (accessibilityValue.text !== undefined) out['aria-valuetext'] = accessibilityValue.text;
    }
  } else if (accessibilityValue !== undefined) {
    out.accessibilityValue = accessibilityValue;
  }

  return out;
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
 * Helper for radio controls (`role="radio"`):
 * - Web: emits explicit `aria-checked={checked}` alongside `accessibilityState`.
 * - Native (iOS/Android): preserves `accessibilityRole="radio"` and `accessibilityState`.
 */
export function radioA11y(
  checked: boolean,
  extraState?: Omit<AccessibilityState, 'checked'>,
): {
  accessibilityRole: 'radio';
  accessibilityState: AccessibilityState;
  'aria-checked'?: boolean;
} {
  const state: AccessibilityState = { ...extraState, checked };
  if (Platform.OS === 'web') {
    return {
      accessibilityRole: 'radio',
      accessibilityState: state,
      'aria-checked': checked,
    };
  }
  return {
    accessibilityRole: 'radio',
    accessibilityState: state,
  };
}

/**
 * Helper for slider / adjustable controls (`accessibilityRole="adjustable"`):
 * - Web: emits `role="slider"` and `aria-valuemin`/`aria-valuemax`/`aria-valuenow`/`aria-valuetext`.
 * - Native (iOS/Android): preserves `accessibilityRole="adjustable"` and `accessibilityValue`.
 */
export function sliderA11y(
  value: { min: number; max: number; now: number; text?: string },
): {
  accessibilityRole: 'adjustable';
  accessibilityValue: AccessibilityValue;
  role?: 'slider';
  'aria-valuemin'?: number;
  'aria-valuemax'?: number;
  'aria-valuenow'?: number;
  'aria-valuetext'?: string;
} {
  if (Platform.OS === 'web') {
    return {
      accessibilityRole: 'adjustable',
      accessibilityValue: value,
      role: 'slider',
      'aria-valuemin': value.min,
      'aria-valuemax': value.max,
      'aria-valuenow': value.now,
      ...(value.text !== undefined ? { 'aria-valuetext': value.text } : null),
    };
  }
  return {
    accessibilityRole: 'adjustable',
    accessibilityValue: value,
  };
}

/**
 * Props to remove a backdrop Pressable from web keyboard Tab order
 * (Escape and the close button handle keyboard dismissal).
 */
export const WEB_NON_FOCUSABLE_PROPS: Record<string, unknown> =
  Platform.OS === 'web' ? { tabIndex: -1 } : {};
