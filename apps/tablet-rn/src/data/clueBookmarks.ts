import { useCallback, useEffect, useState } from 'react';
import { getPref, setPref } from './storage';

const KEY_PREFIX = 'localdm.clueBookmarks.';
const EMPTY_SET: ReadonlySet<string> = new Set();
const cache = new Map<string, Set<string>>();
const revisions = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const writeQueues = new Map<string, Promise<void>>();
let resetEpoch = 0;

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

export async function flushClueBookmarkWrites(): Promise<void> {
  const pending = Array.from(writeQueues.values());
  if (pending.length === 0) return;
  await Promise.allSettled(pending);
}

export function resetClueBookmarkCache(): void {
  resetEpoch += 1;
  cache.clear();
  revisions.clear();
  writeQueues.clear();
  // Broadcast to all mounted subscribers instead of clearing listeners so UI updates immediately
  // and subsequent bookmark toggles continue to work.
  for (const subs of Array.from(listeners.values())) {
    for (const fn of Array.from(subs)) fn();
  }
}

export async function loadClueBookmarks(scope: string): Promise<ReadonlySet<string>> {
  const pendingWrite = writeQueues.get(scope);
  if (pendingWrite) {
    await pendingWrite.catch(() => {});
  }
  const startEpoch = resetEpoch;
  const startRev = revisions.get(scope) ?? 0;
  const raw = await getPref(clueBookmarkPrefKey(scope));
  // Ignore stale async load if a reset or local toggle already updated this scope.
  if (resetEpoch !== startEpoch || (revisions.get(scope) ?? 0) !== startRev) {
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
