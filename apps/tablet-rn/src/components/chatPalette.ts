function parseHex(color: unknown): [number, number, number] | null {
  if (typeof color !== 'string') return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const raw = m[1]!;
  if (raw.length === 3) {
    return [
      parseInt(raw[0]! + raw[0]!, 16),
      parseInt(raw[1]! + raw[1]!, 16),
      parseInt(raw[2]! + raw[2]!, 16),
    ];
  }
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

export function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return typeof hex === 'string' ? hex : designAlpha(COLORS.night.ink, 0.25);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped})`;
}

export function mixHex(hexA: string, weightA: number, hexB: string): string {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  if (!a || !b) return typeof hexB === 'string' ? hexB : COLORS.night.panel;
  const w = Math.max(0, Math.min(1, weightA));
  const inv = 1 - w;
  const r = Math.round(a[0] * w + b[0] * inv);
  const g = Math.round(a[1] * w + b[1] * inv);
  const bl = Math.round(a[2] * w + b[2] * inv);
  return `rgb(${r}, ${g}, ${bl})`;
}

import { COLORS, alpha as designAlpha } from '../theme/design';