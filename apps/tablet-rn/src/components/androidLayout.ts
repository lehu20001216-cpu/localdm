/** Android adjustResize already moves the viewport above the IME. */
export function talkInputBottom(androidKeyboardVisible: boolean, keyboardInset: number): number {
  'worklet';
  return androidKeyboardVisible ? 12 : Math.max(94, keyboardInset + 12);
}

export function androidGlassAlpha(style: 'clear' | 'regular' | 'solid', dark: boolean, top: number, bottom: number): [number, number] {
  if (style === 'solid') return [top, bottom];
  const minTop = dark ? (style === 'clear' ? 0.52 : 0.72) : (style === 'clear' ? 0.64 : 0.82);
  const minBottom = dark ? (style === 'clear' ? 0.40 : 0.58) : (style === 'clear' ? 0.52 : 0.70);
  return [Math.max(top, minTop), Math.max(bottom, minBottom)];
}
