import { getPref, setPref } from './storage';

export function pickMeteorPage(pageCount: number, rand: () => number = Math.random): number | null {
  const count = Math.floor(pageCount);
  if (count < 2) return null;
  return 2 + Math.min(count - 2, Math.max(0, Math.floor(rand() * (count - 1))));
}

export async function getMeteorPage(sessionId: string, roleId: string, pageCount: number, rand: () => number = Math.random): Promise<number | null> {
  if (pageCount < 2) return null;
  const key = `localdm.meteor.${JSON.stringify([sessionId, roleId])}`;
  const saved = await getPref(key);
  if (saved !== null) {
    const page = Number(saved);
    if (Number.isInteger(page) && page >= 2 && page <= pageCount) return page;
  }
  const page = pickMeteorPage(pageCount, rand);
  if (page !== null) await setPref(key, String(page));
  return page;
}
