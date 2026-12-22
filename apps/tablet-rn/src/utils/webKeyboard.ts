export interface KeyDownEventLike {
  key?: string;
  nativeEvent?: { key?: string; repeat?: boolean };
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

/** React Native Web Pressable/View 支持 onKeyDown，原生端忽略未知属性。 */
export function webKeyProps(onKeyDown?: (e: KeyDownEventLike) => void): Record<string, unknown> {
  return onKeyDown ? { onKeyDown } : {};
}
