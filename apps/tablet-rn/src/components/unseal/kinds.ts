export const KINDS = ['meteor'] as const;
export type UnsealKind = (typeof KINDS)[number];

export function shakeAt(tm: number, kindIdx: number): { x: number; y: number } {
  'worklet';
  if (kindIdx !== 0) return { x: 0, y: 0 };
  const u = (tm - 380) / 340;
  if (u < 0 || u > 1) return { x: 0, y: 0 };
  const d = 1 - u;
  return { x: -9 * d * Math.cos(u * Math.PI * 3), y: 6.3 * d * Math.sin(u * Math.PI * 3 + 1) };
}
