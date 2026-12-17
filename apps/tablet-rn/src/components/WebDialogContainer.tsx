import React from 'react';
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

/**
 * Native (iOS/Android) pass-through dialog container.
 * Preserves native `useAndroidBack`, `accessibilityViewIsModal`, and gestures unchanged.
 */
export function WebDialogContainer({
  style,
  testID,
  pointerEvents,
  accessibilityViewIsModal,
  onTouchStart,
  children,
}: WebDialogContainerProps) {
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
