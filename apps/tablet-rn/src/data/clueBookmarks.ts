import { useCallback, useEffect, useState } from 'react';
import { getPref, setPref } from './storage';

const KEY_PREFIX = 'localdm.clueBookmarks.';
const EMPTY_SET: ReadonlySet<string> = new Set();
const cache = new Map<string, Set<string>>();
const revisions = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const writeQueues = new Map<string, Promise<void>>();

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
  writeQueues.clear();
}

export async function loadClueBookmarks(scope: string): Promise<ReadonlySet<string>> {
  const pendingWrite = writeQueues.get(scope);
  if (pendingWrite) {
    await pendingWrite.catch(() => {});
  }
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

export function saveClueBookmarks(scope: string, ids: ReadonlySet<string>): Promise<void> {
  const next = new Set(ids);
  const payload = JSON.stringify(Array.from(next).sort());
  cache.set(scope, next);
  revisions.set(scope, (revisions.get(scope) ?? 0) + 1);
  notify(scope);

  // Serialize writes per scope so rapid toggles cannot persist stale state out of order.
  const prev = writeQueues.get(scope) ?? Promise.resolve();
  const queued = prev.catch(() => {}).then(() => setPref(clueBookmarkPrefKey(scope), payload));
  writeQueues.set(scope, queued);
  void queued.finally(() => {
    if (writeQueues.get(scope) === queued) writeQueues.delete(scope);
  });
  return queued;
}

export function useClueBookmarks(scope: string) {
  const [state, setState] = useState<{ scope: string; ids: ReadonlySet<string> }>(() => ({
    scope,
    ids: cache.has(scope) ? new Set(cache.get(scope)) : EMPTY_SET,
  }));

  useEffect(() => {
    let active = true;
    const sync = () => {
      if (!active) return;
      const cached = cache.get(scope);
      setState({ scope, ids: cached ? new Set(cached) : EMPTY_SET });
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

  // Derive synchronously from cache when scope changes to avoid a 1-frame stale flash before useEffect runs.
  const bookmarkedIds = state.scope === scope
    ? state.ids
    : (cache.get(scope) ?? EMPTY_SET);

  const toggleBookmark = useCallback((cardId: string) => {
    const next = new Set(cache.get(scope) ?? []);
    if (next.has(cardId)) next.delete(cardId);
    else next.add(cardId);
    void saveClueBookmarks(scope, next);
  }, [scope]);

  return { bookmarkedIds, toggleBookmark };
}
