export function bookPair(page: number, pageCount: number): { left: number | null; right: number | null } {
  const p = Math.max(1, Math.min(pageCount, Math.floor(page)));
  const right = p % 2 ? p : p + 1;
  return { left: right > 1 ? right - 1 : null, right: right <= pageCount ? right : null };
}

export function bookLayers(page: number, pageCount: number): { left: number; right: number } {
  const pair = bookPair(page, pageCount);
  return { left: Math.min(10, Math.max(0, (pair.left ?? 1) - 1)), right: Math.min(10, Math.max(0, pageCount - (pair.right ?? pageCount))) };
}

export function pageAtPosition(x: number, width: number, pageCount: number): number {
  'worklet';
  if (pageCount <= 1 || width <= 0) return 1;
  return Math.max(1, Math.min(pageCount, 1 + Math.round(x / width * (pageCount - 1))));
}

export function limitBookPage(page: number, opened: number, isRole: boolean): number {
  return isRole ? Math.max(1, Math.min(page, opened)) : page;
}
