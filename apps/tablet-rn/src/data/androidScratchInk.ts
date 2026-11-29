import { getPref, setPref } from './storage';
import type { InkPoint } from './readerNotes';

export type ScratchStroke = InkPoint[];
const writes = new Map<string, Promise<void>>();

export function scratchInkKey(sessionKey: string, roleKey: string, pageKey: string): string {
  return 'localdm.android-scratch.v1.' + [sessionKey, roleKey, pageKey].map(encodeURIComponent).join(':');
}

export function scratchPoint(x: number, y: number, width: number, height: number): InkPoint | null {
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x: Math.max(0, Math.min(1, x / width)), y: Math.max(0, Math.min(1, y / height)) };
}

export function parseScratchInk(raw: string | null): ScratchStroke[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(Array.isArray).map((stroke: unknown[]) =>
      stroke.filter((p): p is InkPoint => p !== null && typeof p === 'object' &&
        'x' in p && 'y' in p && typeof p.x === 'number' && typeof p.y === 'number' &&
        Number.isFinite(p.x) && Number.isFinite(p.y) &&
        p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)
    ).filter(stroke => stroke.length > 0);
  } catch { return []; }
}

export async function loadScratchInk(key: string): Promise<ScratchStroke[]> {
  await writes.get(key);
  return parseScratchInk(await getPref(key));
}

export function saveScratchInk(key: string, strokes: ScratchStroke[]): Promise<void> {
  const value = JSON.stringify(strokes);
  const pending = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(() => setPref(key, value));
  writes.set(key, pending);
  void pending.finally(() => { if (writes.get(key) === pending) writes.delete(key); });
  return pending;
}
