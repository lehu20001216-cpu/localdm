/** Native rejection can fall back once, but only while the captured task remains current. */
export async function openImageViewerTask(
  isCurrent: () => boolean,
  openNative: (() => Promise<number>) | null,
  onNativeClose: (index: number) => void,
  fallback: () => void,
): Promise<void> {
  if (!isCurrent()) return;
  if (openNative) {
    let index: number;
    try {
      index = await openNative();
    } catch {
      if (isCurrent()) fallback();
      return;
    }
    if (isCurrent()) onNativeClose(index);
    return;
  }
  if (isCurrent()) fallback();
}
