const HEX_64 = /^[0-9a-f]{64}$/;

/** A server-issued public projection is not a general media URL. */
export function publicCoverRoute(
  value: unknown, generation: number, packageId?: string,
): string | null {
  if (!Number.isSafeInteger(generation) || generation < 0 || typeof value !== 'string' || value.length > 1024) return null;
  const path = '/tablet/public-cover/' + generation;
  if (packageId === undefined) {
    if (value === path) return path;
    if (value.startsWith(path + '?h=')) {
      const hash = value.slice(path.length + 3);
      return HEX_64.test(hash) ? path + '?h=' + hash : null;
    }
    return null;
  }
  if (!packageId || !value.startsWith(path + '?packageId=')) return null;
  const lobby = value.slice(path.length + 1).match(/^packageId=([^&]+)&binding=([0-9a-f]{64})$/);
  if (!lobby) return null;
  try {
    if (decodeURIComponent(lobby[1]!) !== packageId) return null;
    return path + '?packageId=' + encodeURIComponent(packageId) + '&binding=' + lobby[2]!;
  } catch {
    return null;
  }
}

/** Extract the immutable content hash (waiting `?h=` or lobby `&binding=`) for cache/recycling keys. */
export function publicCoverHash(route: string): string | null {
  const qIndex = route.indexOf('?');
  if (qIndex < 0) return null;
  const query = route.slice(qIndex + 1);
  const waiting = query.match(/^h=([0-9a-f]{64})$/);
  if (waiting) return waiting[1]!;
  const lobby = query.match(/^packageId=[^&]+&binding=([0-9a-f]{64})$/);
  return lobby ? lobby[1]! : null;
}
