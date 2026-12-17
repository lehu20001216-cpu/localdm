import React, { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useWebModalA11y } from './useWebModalA11y';
import type { WebDialogContainerProps } from './WebDialogContainer';

export type { WebDialogContainerProps };

/**
 * Web modal dialog container.
 * Applies `role="dialog"`, `aria-modal="true"`, and `aria-labelledby`/`aria-label`,
 * and wires Escape stacking, Tab focus trapping, focus restoration, and background `inert`.
 */
export function WebDialogContainer({
  visible = true,
  onClose,
  dismissible = true,
  accessibilityLabel,
  labelledBy,
  style,
  testID,
  pointerEvents,
  accessibilityViewIsModal,
  onTouchStart,
  children,
}: WebDialogContainerProps) {
  const containerRef = useRef<unknown>(null);

  useWebModalA11y({
    visible,
    onClose,
    dismissible,
    containerRef,
  });

  const webAriaProps: Record<string, unknown> = {
    role: 'dialog',
    'aria-modal': true,
    tabIndex: -1,
    ...(labelledBy
      ? { 'aria-labelledby': labelledBy }
      : accessibilityLabel
        ? { 'aria-label': accessibilityLabel }
        : null),
  };

  return (
    <View
      ref={containerRef as never}
      testID={testID}
      pointerEvents={pointerEvents}
      accessibilityViewIsModal={accessibilityViewIsModal}
      onTouchStart={onTouchStart}
      style={[styles.container, style]}
      {...webAriaProps}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    outlineStyle: 'none',
  } as object,
});
