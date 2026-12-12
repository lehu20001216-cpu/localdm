// Existing role IDs stay positive. Each manual uses a separate negative sequence.
export function readerInkPage(kind: 'role' | 'handbook' | 'truth', page: number): number {
  return kind === 'role' ? page : kind === 'truth' ? -2 * page : 1 - 2 * page;
}

export function readerDrawerWidth(width: number, fraction: number, tab: 'draft' | 'note'): number {
  const preferred = Math.abs(fraction - 1 / 3) > 0.004
    ? Math.round(width * fraction) : tab === 'draft' ? 390 : 416;
  return Math.max(width < 960 ? 280 : 330, Math.min(width < 960 ? Math.max(300, width - 48) : 580, preferred));
}
