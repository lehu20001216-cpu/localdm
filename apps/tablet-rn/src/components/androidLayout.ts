/** Android adjustResize already moves the viewport above the IME. */
export function talkInputBottom(androidKeyboardVisible: boolean, keyboardInset: number): number {
  'worklet';
  return androidKeyboardVisible ? 12 : Math.max(94, keyboardInset + 12);
}

/** v2 ChatCore input dock offset: drop bottom-nav gap when Android adjustResize IME is open. */
export function v2ChatInputBottom(androidKeyboardVisible: boolean, keyboardInset: number, db: number): number {
  'worklet';
  return androidKeyboardVisible ? 12 : Math.max(72 + db, keyboardInset + 12);
}

/** v2 ChatCore message list bottom offset: keeps latest messages above the lifted composer on iPadOS. */
export function v2ChatListBottom(androidKeyboardVisible: boolean, keyboardInset: number, db: number): number {
  'worklet';
  return v2ChatInputBottom(androidKeyboardVisible, keyboardInset, db) + 136;
}

export function androidGlassAlpha(style: 'clear' | 'regular' | 'solid', dark: boolean, top: number, bottom: number): [number, number] {
  if (style === 'solid') return [top, bottom];
  const minTop = dark ? (style === 'clear' ? 0.52 : 0.72) : (style === 'clear' ? 0.64 : 0.82);
  const minBottom = dark ? (style === 'clear' ? 0.40 : 0.58) : (style === 'clear' ? 0.52 : 0.70);
  return [Math.max(top, minTop), Math.max(bottom, minBottom)];
}
