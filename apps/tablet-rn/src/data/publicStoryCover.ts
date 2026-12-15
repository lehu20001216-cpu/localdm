/** A server-issued public projection is not a general media URL. */
export function publicCoverRoute(
  value: unknown, generation: number, packageId?: string,
): string | null {
  if (!Number.isSafeInteger(generation) || generation < 0 || typeof value !== 'string' || value.length > 1024) return null;
  const path = '/tablet/public-cover/' + generation;
  if (packageId === undefined) return value === path ? path : null;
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
