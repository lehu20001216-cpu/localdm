import { getSecurePref, removeSecurePref, setSecurePref } from './storage';

declare const __DEV__: boolean;

export type HostFingerprint = string & { readonly __brand: 'HostFingerprint' };

export interface HostPairingCredentials {
  deviceId: string;
  secret: string;
}

export interface PinnedHandshake {
  peerFingerprint: string;
}

function isHostFingerprint(value: string): value is HostFingerprint {
  return /^[a-f0-9]{64}$/.test(value);
}

export function parseHostFingerprint(value: unknown): HostFingerprint | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/:/g, '').toLowerCase();
  return isHostFingerprint(normalized) ? normalized : null;
}

export function devTrustChannelAllowed(isDevelopmentBuild: boolean, flag: string | undefined): boolean {
  return isDevelopmentBuild && flag === '1';
}

export const DEV_TRUST_CHANNEL_ENABLED = devTrustChannelAllowed(
  typeof __DEV__ !== 'undefined' && __DEV__,
  process.env.EXPO_PUBLIC_DM_DEV_TRUST_CHANNEL,
);

function hostPairingKey(fingerprint: HostFingerprint, field: keyof HostPairingCredentials): string {
  return `localdm.pair.${fingerprint}.${field}`;
}

export async function loadHostPairing(fingerprint: HostFingerprint): Promise<HostPairingCredentials | null> {
  const deviceId = await getSecurePref(hostPairingKey(fingerprint, 'deviceId'));
  const secret = await getSecurePref(hostPairingKey(fingerprint, 'secret'));
  return deviceId && secret ? { deviceId, secret } : null;
}

export async function saveHostPairing(
  fingerprint: HostFingerprint,
  credentials: HostPairingCredentials,
): Promise<void> {
  await setSecurePref(hostPairingKey(fingerprint, 'deviceId'), credentials.deviceId);
  await setSecurePref(hostPairingKey(fingerprint, 'secret'), credentials.secret);
}

export async function clearHostPairing(fingerprint: HostFingerprint): Promise<void> {
  await removeSecurePref(hostPairingKey(fingerprint, 'deviceId'));
  await removeSecurePref(hostPairingKey(fingerprint, 'secret'));
}

export function verifyPeerFingerprint(expected: HostFingerprint, actual: unknown): void {
  const peer = parseHostFingerprint(actual);
  if (!peer || peer !== expected) throw new Error('host-certificate-mismatch');
}

export async function sendPairingAfterPinnedHandshake(args: {
  enabled: boolean;
  url: string;
  fingerprint: HostFingerprint;
  credentials: HostPairingCredentials;
  connectPinned: (url: string) => Promise<PinnedHandshake>;
  sendCredentials: (url: string, credentials: HostPairingCredentials) => Promise<void>;
}): Promise<void> {
  if (!args.enabled) throw new Error('development-trust-channel-disabled');
  if (!args.url.startsWith('https://')) throw new Error('pinned-host-must-use-https');
  const handshake = await args.connectPinned(args.url);
  verifyPeerFingerprint(args.fingerprint, handshake.peerFingerprint);
  await args.sendCredentials(args.url, args.credentials);
}
