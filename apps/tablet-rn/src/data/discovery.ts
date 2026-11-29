import { Platform } from 'react-native';

type ProbeFetch = (url: string, init: { signal: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

async function localIp(): Promise<string> {
  if (Platform.OS === 'web') return '';
  const network = await import('expo-network');
  return network.getIpAddressAsync();
}

// No device ID, cookie or secret is sent during discovery. Only the marker is read.
export async function findLocalDm(
  cancelled: () => boolean = () => false,
  getIp: () => Promise<string> = localIp,
  probeFetch: ProbeFetch = (url, init) => fetch(url, { ...init, credentials: 'omit', redirect: 'error' }),
  timeoutMs = 1000,
): Promise<string | null> {
  let ip: string;
  try { ip = await getIp(); } catch { return null; }
  const octets = ip.split('.');
  if (octets.length !== 4 || octets.some(s => !/^\d{1,3}$/.test(s) || Number(s) > 255) ||
      Number(octets[0]) === 0 || Number(octets[0]) === 127 || Number(octets[0]) >= 224) return null;
  const prefix = octets.slice(0, 3).join('.');
  const targets = Array.from({ length: 254 }, (_, i) => prefix + '.' + (i + 1) + ':5188')
    .filter(address => address !== ip + ':5188');
  let index = 0;
  let found: string | null = null;
  const controllers = new Set<AbortController>();
  const worker = async () => {
    while (!found && !cancelled() && index < targets.length) {
      const address = targets[index++];
      if (address === undefined) continue;
      const controller = new AbortController();
      controllers.add(controller);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const match = await Promise.race([
          (async () => {
            const response = await probeFetch('http://' + address + '/tablet/identify', { signal: controller.signal });
            if (response.status !== 200) return false;
            const data = JSON.parse(await response.text());
            return data?.app === 'localdm' && typeof data.version === 'string';
          })(),
          new Promise<boolean>(resolve => {
            timer = setTimeout(() => { controller.abort(); resolve(false); }, timeoutMs);
          }),
        ]);
        if (match && !cancelled() && !found) {
          found = address;
          controllers.forEach(c => c.abort());
        }
      } catch { /* Closed or unrelated host. */ }
      finally {
        if (timer !== undefined) clearTimeout(timer);
        controllers.delete(controller);
      }
    }
  };
  await Promise.all(Array.from({ length: 24 }, worker));
  return cancelled() ? null : found;
}
