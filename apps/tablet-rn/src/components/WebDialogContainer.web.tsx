import React, { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useWebModalA11y } from './useWebModalA11y';
import type { WebDialogContainerProps } from './WebDialogContainer';

export type { WebDialogContainerProps };

type RegisterDialogFn = () => () => void;

const WebDialogActivityContext = createContext<RegisterDialogFn | null>(null);

export function WebDialogActivityProvider({
  onActiveCountChange,
  children,
}: {
  onActiveCountChange: (count: number) => void;
  children: React.ReactNode;
}) {
  const countRef = useRef(0);
  const callbackRef = useRef(onActiveCountChange);
  callbackRef.current = onActiveCountChange;

  const registerDialog = useCallback<RegisterDialogFn>(() => {
    countRef.current += 1;
    callbackRef.current(countRef.current);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      countRef.current = Math.max(0, countRef.current - 1);
      callbackRef.current(countRef.current);
    };
  }, []);

  return (
    <WebDialogActivityContext.Provider value={registerDialog}>
      {children}
    </WebDialogActivityContext.Provider>
  );
}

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
  const registerDialog = useContext(WebDialogActivityContext);

  useEffect(() => {
    if (!visible || !registerDialog) return;
    return registerDialog();
  }, [visible, registerDialog]);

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
