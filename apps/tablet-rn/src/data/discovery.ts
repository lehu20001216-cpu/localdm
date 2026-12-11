import { Platform } from 'react-native';

export const TABLET_PORT_START = 5188;
export const TABLET_PORT_END = 5197;

export type ProbeFetch = (url: string, init: { signal: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface IdentifyInfo {
  hostId: string | null;
}

export function isValidLanIpv4(ip: string): string[] | null {
  const octets = ip.trim().split('.');
  if (
    octets.length !== 4 ||
    octets.some(s => !/^\d{1,3}$/.test(s) || Number(s) > 255) ||
    Number(octets[0]) === 0 ||
    Number(octets[0]) === 127 ||
    Number(octets[0]) >= 224
  ) {
    return null;
  }
  return octets;
}

// Assumes the tablet and PC are on the same /24 subnet (consistent with LAN discovery).
export function decodeRoomCode(roomCode: string, tabletIp: string): string | null {
  const code = roomCode.trim();
  if (!/^\d{4}$/.test(code)) return null;
  const lastOctet = Number(code.slice(0, 3));
  if (!Number.isInteger(lastOctet) || lastOctet < 1 || lastOctet > 254) return null;
  const portOffset = Number(code.slice(3, 4));
  if (!Number.isInteger(portOffset) || portOffset < 0 || portOffset > TABLET_PORT_END - TABLET_PORT_START) {
    return null;
  }
  const octets = isValidLanIpv4(tabletIp);
  if (!octets) return null;
  return `${octets[0]}.${octets[1]}.${octets[2]}.${lastOctet}:${TABLET_PORT_START + portOffset}`;
}

export async function localIp(): Promise<string> {
  if (Platform.OS === 'web') return '';
  const network = await import('expo-network');
  return network.getIpAddressAsync();
}

export async function probeIdentify(
  address: string,
  probeFetch: ProbeFetch = (url, init) => fetch(url, { ...init, credentials: 'omit', redirect: 'error' }),
  timeoutMs = 3000,
  outerSignal?: AbortSignal,
): Promise<IdentifyInfo | null> {
  if (outerSignal?.aborted) return null;
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async (): Promise<IdentifyInfo | null> => {
        const response = await probeFetch(`http://${address}/tablet/identify`, { signal: controller.signal });
        if (response.status !== 200) return null;
        const data = JSON.parse(await response.text()) as { app?: unknown; version?: unknown; hostId?: unknown };
        if (data?.app !== 'localdm' || typeof data.version !== 'string') return null;
        const hostId = typeof data.hostId === 'string' && data.hostId.trim().length > 0 ? data.hostId.trim() : null;
        return { hostId };
      })(),
      new Promise<null>(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

// No device ID, cookie or secret is sent during discovery. Only the marker is read.
export async function findLocalDm(
  cancelled: () => boolean = () => false,
  getIp: () => Promise<string> = localIp,
  probeFetch: ProbeFetch = (url, init) => fetch(url, { ...init, credentials: 'omit', redirect: 'error' }),
  timeoutMs = 1000,
  preferredHostId?: string | null,
): Promise<string | null> {
  let ip: string;
  try { ip = await getIp(); } catch { return null; }
  const octets = isValidLanIpv4(ip);
  if (!octets) return null;
  const prefix = octets.slice(0, 3).join('.');
  const targets: string[] = [];
  for (let port = TABLET_PORT_START; port <= TABLET_PORT_END; port++) {
    for (let i = 1; i <= 254; i++) {
      const address = `${prefix}.${i}:${port}`;
      if (address !== `${ip}:${port}`) targets.push(address);
    }
  }

  let index = 0;
  let preferredMatch: string | null = null;
  let fallbackMatch: string | null = null;
  const wantHostId = typeof preferredHostId === 'string' && preferredHostId.trim().length > 0 ? preferredHostId.trim() : null;
  const controllers = new Set<AbortController>();
  const worker = async () => {
    while (!preferredMatch && !cancelled() && index < targets.length) {
      const address = targets[index++];
      if (address === undefined) continue;
      const controller = new AbortController();
      controllers.add(controller);
      try {
        const info = await probeIdentify(address, probeFetch, timeoutMs, controller.signal);
        if (info && !cancelled() && !preferredMatch) {
          if (!wantHostId || info.hostId === wantHostId) {
            preferredMatch = address;
            controllers.forEach(c => c.abort());
          } else if (!fallbackMatch) {
            fallbackMatch = address;
          }
        }
      } catch { /* Closed or unrelated host. */ }
      finally {
        controllers.delete(controller);
      }
    }
  };
  await Promise.all(Array.from({ length: 24 }, worker));
  return cancelled() ? null : (preferredMatch ?? fallbackMatch);
}
