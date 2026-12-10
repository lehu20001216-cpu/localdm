import {
  clearHostPairing,
  devTrustChannelAllowed,
  loadHostPairing,
  parseHostFingerprint,
  saveHostPairing,
  sendPairingAfterPinnedHandshake,
  type HostFingerprint,
} from '../src/data/devTransportTrust';
import { getAllPrefKeys } from '../src/data/storage';

const fingerprint = (value: string): HostFingerprint => {
  const parsed = parseHostFingerprint(value);
  if (!parsed) throw new Error('test fingerprint is invalid');
  return parsed;
};

beforeEach(async () => {
  for (const key of await getAllPrefKeys()) {
    if (key.startsWith('localdm.pair.')) {
      const match = key.match(/^localdm\.pair\.([a-f0-9]{64})\./);
      if (match?.[1]) await clearHostPairing(fingerprint(match[1]));
    }
  }
});

test('developer trust channel requires both a development build and an explicit flag', () => {
  expect(devTrustChannelAllowed(false, '1')).toBe(false);
  expect(devTrustChannelAllowed(true, undefined)).toBe(false);
  expect(devTrustChannelAllowed(true, '1')).toBe(true);
});

test('pairing credentials are isolated by the scanned certificate fingerprint', async () => {
  const firstHost = fingerprint('a'.repeat(64));
  const secondHost = fingerprint('b'.repeat(64));
  await saveHostPairing(firstHost, { deviceId: 'device-a', secret: 'secret-a' });
  await saveHostPairing(secondHost, { deviceId: 'device-b', secret: 'secret-b' });

  expect(await loadHostPairing(firstHost)).toEqual({ deviceId: 'device-a', secret: 'secret-a' });
  expect(await loadHostPairing(secondHost)).toEqual({ deviceId: 'device-b', secret: 'secret-b' });
});

test('pinned handshake succeeds before credentials are sent', async () => {
  const host = fingerprint('c'.repeat(64));
  const connectPinned = jest.fn(async () => ({ peerFingerprint: 'c'.repeat(64) }));
  const sendCredentials = jest.fn(async () => undefined);

  await sendPairingAfterPinnedHandshake({
    enabled: true,
    url: 'https://192.0.2.10:5188/',
    fingerprint: host,
    credentials: { deviceId: 'device-c', secret: 'secret-c' },
    connectPinned,
    sendCredentials,
  });

  expect(connectPinned).toHaveBeenCalledTimes(1);
  expect(sendCredentials).toHaveBeenCalledWith('https://192.0.2.10:5188/', { deviceId: 'device-c', secret: 'secret-c' });
});

test('certificate mismatch rejects before credentials are sent', async () => {
  const host = fingerprint('c'.repeat(64));
  const sendCredentials = jest.fn(async () => undefined);

  await expect(sendPairingAfterPinnedHandshake({
    enabled: true,
    url: 'https://192.0.2.10:5188/',
    fingerprint: host,
    credentials: { deviceId: 'device-c', secret: 'secret-c' },
    connectPinned: async () => ({ peerFingerprint: 'd'.repeat(64) }),
    sendCredentials,
  })).rejects.toThrow('host-certificate-mismatch');
  expect(sendCredentials).not.toHaveBeenCalled();
});

test('production gate and manual HTTP URL reject before opening a connection', async () => {
  const host = fingerprint('e'.repeat(64));
  const connectPinned = jest.fn(async () => ({ peerFingerprint: 'e'.repeat(64) }));
  const args = {
    url: 'http://192.0.2.10:5188/',
    fingerprint: host,
    credentials: { deviceId: 'device-e', secret: 'secret-e' },
    connectPinned,
    sendCredentials: jest.fn(async () => undefined),
  };

  await expect(sendPairingAfterPinnedHandshake({ ...args, enabled: false }))
    .rejects.toThrow('development-trust-channel-disabled');
  await expect(sendPairingAfterPinnedHandshake({ ...args, enabled: true }))
    .rejects.toThrow('pinned-host-must-use-https');
  expect(connectPinned).not.toHaveBeenCalled();
  expect(args.sendCredentials).not.toHaveBeenCalled();
});
