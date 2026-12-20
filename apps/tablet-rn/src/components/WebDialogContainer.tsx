import React, { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

export interface WebDialogContainerProps {
  visible?: boolean;
  onClose?: () => void;
  dismissible?: boolean;
  accessibilityLabel?: string;
  labelledBy?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  pointerEvents?: ViewProps['pointerEvents'];
  accessibilityViewIsModal?: boolean;
  onTouchStart?: ViewProps['onTouchStart'];
  children: React.ReactNode;
}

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
 * Native (iOS/Android) pass-through dialog container.
 * Preserves native `useAndroidBack`, `accessibilityViewIsModal`, and gestures unchanged.
 */
export function WebDialogContainer({
  visible = true,
  style,
  testID,
  pointerEvents,
  accessibilityViewIsModal,
  onTouchStart,
  children,
}: WebDialogContainerProps) {
  const registerDialog = useContext(WebDialogActivityContext);

  useEffect(() => {
    if (!visible || !registerDialog) return;
    return registerDialog();
  }, [visible, registerDialog]);

  if (
    style === undefined &&
    testID === undefined &&
    pointerEvents === undefined &&
    accessibilityViewIsModal === undefined &&
    onTouchStart === undefined
  ) {
    return <>{children}</>;
  }
  return (
    <View
      style={style}
      testID={testID}
      pointerEvents={pointerEvents}
      accessibilityViewIsModal={accessibilityViewIsModal}
      onTouchStart={onTouchStart}
    >
      {children}
    </View>
  );
}
