import { useCallback, useEffect, useState } from 'react';
import { getPref, setPref } from './storage';

const KEY_PREFIX = 'localdm.clueBookmarks.';
const cache = new Map<string, Set<string>>();
const revisions = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();

export function clueBookmarkPrefKey(scope: string): string {
  return `${KEY_PREFIX}${scope}`;
}

function parseIds(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
  } catch {
    return new Set();
  }
}

function notify(scope: string): void {
  const subs = listeners.get(scope);
  if (!subs) return;
  for (const fn of subs) fn();
}

export function resetClueBookmarkCache(): void {
  cache.clear();
  revisions.clear();
  listeners.clear();
}

export async function loadClueBookmarks(scope: string): Promise<ReadonlySet<string>> {
  const startRev = revisions.get(scope) ?? 0;
  const raw = await getPref(clueBookmarkPrefKey(scope));
  // Ignore stale async load if a local toggle already updated this scope.
  if ((revisions.get(scope) ?? 0) !== startRev) {
    return new Set(cache.get(scope) ?? []);
  }
  const ids = parseIds(raw);
  cache.set(scope, ids);
  notify(scope);
  return new Set(ids);
}

export async function saveClueBookmarks(scope: string, ids: ReadonlySet<string>): Promise<void> {
  const next = new Set(ids);
  cache.set(scope, next);
  revisions.set(scope, (revisions.get(scope) ?? 0) + 1);
  notify(scope);
  await setPref(clueBookmarkPrefKey(scope), JSON.stringify(Array.from(next).sort()));
}

export function useClueBookmarks(scope: string) {
  const [bookmarkedIds, setBookmarkedIds] = useState<ReadonlySet<string>>(
    () => new Set(cache.get(scope) ?? []),
  );

  useEffect(() => {
    let active = true;
    const sync = () => {
      if (active) setBookmarkedIds(new Set(cache.get(scope) ?? []));
    };
    let subs = listeners.get(scope);
    if (!subs) {
      subs = new Set();
      listeners.set(scope, subs);
    }
    subs.add(sync);
    sync();
    void loadClueBookmarks(scope);
    return () => {
      active = false;
      subs?.delete(sync);
      if (subs && subs.size === 0) listeners.delete(scope);
    };
  }, [scope]);

  const toggleBookmark = useCallback((cardId: string) => {
    const next = new Set(cache.get(scope) ?? []);
    if (next.has(cardId)) next.delete(cardId);
    else next.add(cardId);
    void saveClueBookmarks(scope, next);
  }, [scope]);

  return { bookmarkedIds, toggleBookmark };
}
