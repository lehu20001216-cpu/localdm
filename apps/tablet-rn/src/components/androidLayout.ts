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

export interface V2NavMetrics {
  gap: number;
  fontSize: number;
  itemPaddingHorizontal: number;
  dotRight: number;
}

/**
 * Responsive bottom nav metrics accounting for actual tabCount and viewport width.
 * Guarantees 7 tabs (16 CJK chars) never wrap, clip, or overlap the unread dot at
 * landscape, 768px portrait, and 540px narrow split-screen.
 */
export function v2NavMetrics(width: number, tabCount = 6): V2NavMetrics {
  const count = Math.max(1, Math.trunc(tabCount));
  const safeMargin = width < 640 ? 12 : 20;
  const available = Math.max(240, width - safeMargin * 2);

  let fontSize = 20;
  let itemPaddingHorizontal = 6;
  let maxGap = 56;

  if (count >= 7) {
    if (width < 580) {
      fontSize = 15;
      itemPaddingHorizontal = 3;
      maxGap = 16;
    } else if (width < 720) {
      fontSize = 16;
      itemPaddingHorizontal = 4;
      maxGap = 24;
    } else if (width < 960) {
      fontSize = 18;
      itemPaddingHorizontal = 5;
      maxGap = 32;
    } else {
      fontSize = 20;
      itemPaddingHorizontal = 6;
      maxGap = 44;
    }
  } else {
    if (width < 640) {
      maxGap = 24;
    } else if (width < 760) {
      maxGap = 36;
    } else {
      maxGap = 56;
    }
  }

  // Conservative estimate: ~2.35 CJK chars per tab (17 chars for 7 tabs, vs 16 actual)
  const estimatedChars = Math.max(count * 2, Math.ceil(count * 2.35));
  const estimatedItemsWidth = estimatedChars * fontSize + count * itemPaddingHorizontal * 2;
  const fittedGap =
    count > 1 ? Math.floor((available - estimatedItemsWidth) / (count - 1)) : 0;
  const gap = Math.max(6, Math.min(maxGap, fittedGap));
  const dotRight = gap >= 24 ? -6 : -3;

  return { gap, fontSize, itemPaddingHorizontal, dotRight };
}

/** Responsive bottom nav gap across 16:10 (1280x800 / 800x1280), iPad (1194x834), and compact Android tablets. */
export function v2NavGap(width: number, tabCount?: number): number {
  if (typeof tabCount === 'number') {
    return v2NavMetrics(width, tabCount).gap;
  }
  if (width < 640) return 24;
  if (width < 760) return 36;
  return 56;
}

export function androidGlassAlpha(style: 'clear' | 'regular' | 'solid', dark: boolean, top: number, bottom: number): [number, number] {
  if (style === 'solid') return [top, bottom];
  const minTop = dark ? (style === 'clear' ? 0.52 : 0.72) : (style === 'clear' ? 0.64 : 0.82);
  const minBottom = dark ? (style === 'clear' ? 0.40 : 0.58) : (style === 'clear' ? 0.52 : 0.70);
  return [Math.max(top, minTop), Math.max(bottom, minBottom)];
}
