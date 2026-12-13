/** Only the unused part of a drag past an edge can turn a page. */
export function readerDrag(
  x: number, y: number, dx: number, dy: number, scale: number,
  width: number, height: number, viewportWidth: number, viewportHeight: number,
) {
  'worklet';
  const limitX = Math.max(0, (width * scale - viewportWidth) / 2);
  const limitY = Math.max(0, (height * scale - viewportHeight) / 2);
  const startX = Math.max(-limitX, Math.min(limitX, x));
  const startY = Math.max(-limitY, Math.min(limitY, y));
  const tx = Math.max(-limitX, Math.min(limitX, startX + dx));
  const ty = Math.max(-limitY, Math.min(limitY, startY + dy));
  const overflow = startX + dx - tx;
  const direction = Math.abs(dx) > Math.abs(dy) * 1.2 && Math.abs(overflow) > 60
    ? (overflow < 0 ? 1 : -1) : 0;
  return { tx, ty, direction };
}
