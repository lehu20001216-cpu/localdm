import { Platform } from 'react-native';

interface MockAsyncStore {
  data: Map<string, string>;
  getItem: jest.Mock<Promise<string | null>, [string]>;
  setItem: jest.Mock<Promise<void>, [string, string]>;
  removeItem: jest.Mock<Promise<void>, [string]>;
  getAllKeys: jest.Mock<Promise<readonly string[]>, []>;
}

interface MockSecureStore {
  data: Map<string, string>;
  getItemAsync: jest.Mock<Promise<string | null>, [string]>;
  setItemAsync: jest.Mock<Promise<void>, [string, string]>;
  deleteItemAsync: jest.Mock<Promise<void>, [string]>;
}

type StorageModule = typeof import('../src/data/storage');
type ApiModule = typeof import('../src/data/api');
type TrustModule = typeof import('../src/data/devTransportTrust');

function createMockAsyncStore(initial: Record<string, string> = {}): MockAsyncStore {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: jest.fn(async (key: string) => data.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      data.delete(key);
    }),
    getAllKeys: jest.fn(async () => Array.from(data.keys())),
  };
}

function createMockSecureStore(initial: Record<string, string> = {}): MockSecureStore {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItemAsync: jest.fn(async (key: string) => data.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      data.delete(key);
    }),
  };
}

function loadIsolatedStorage(options: {
  asyncStore?: MockAsyncStore;
  secureStore?: MockSecureStore | null | 'throw';
  keepJestWorkerId?: boolean;
}) {
  const asyncStore = options.asyncStore ?? createMockAsyncStore();
  const secureStore = options.secureStore === undefined ? createMockSecureStore() : options.secureStore;

  let storage!: StorageModule;
  let api!: ApiModule;
  let trust!: TrustModule;

  jest.isolateModules(() => {
    jest.doMock('@react-native-async-storage/async-storage', () => ({
      __esModule: true,
      default: {
        getItem: asyncStore.getItem,
        setItem: asyncStore.setItem,
        removeItem: asyncStore.removeItem,
        getAllKeys: asyncStore.getAllKeys,
      },
    }));

    if (secureStore === 'throw') {
      jest.doMock('expo-secure-store', () => {
        throw new Error('expo-secure-store unavailable');
      });
    } else if (secureStore === null) {
      jest.doMock('expo-secure-store', () => ({}));
    } else {
      jest.doMock('expo-secure-store', () => ({
        getItemAsync: secureStore.getItemAsync,
        setItemAsync: secureStore.setItemAsync,
        deleteItemAsync: secureStore.deleteItemAsync,
      }));
    }

    storage = require('../src/data/storage') as StorageModule;
    api = require('../src/data/api') as ApiModule;
    trust = require('../src/data/devTransportTrust') as TrustModule;
  });

  const runWithoutJestGuard = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (options.keepJestWorkerId) {
      return fn();
    }
    const prevWorkerId = process.env.JEST_WORKER_ID;
    delete process.env.JEST_WORKER_ID;
    try {
      return await fn();
    } finally {
      if (prevWorkerId !== undefined) {
        process.env.JEST_WORKER_ID = prevWorkerId;
      }
    }
  };

  return { storage, api, trust, asyncStore, secureStore, runWithoutJestGuard };
}

describe('storage secure preferences (no plaintext mirroring & legacy scrub)', () => {
  const origOs = Platform.OS;

  afterEach(() => {
    (Platform as { OS: string }).OS = origOs;
    jest.resetModules();
  });

  test('setSecurePref writes to expo-secure-store, skips AsyncStorage.setItem, and scrubs legacy plaintext key', async () => {
    const asyncStore = createMockAsyncStore({ device_secret: 'old-plaintext-secret' });
    const secureStore = createMockSecureStore();
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    await runWithoutJestGuard(async () => {
      await storage.setSecurePref('device_secret', 'new-secure-secret');
    });

    expect(secureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(secureStore.setItemAsync).toHaveBeenCalledWith('device_secret', 'new-secure-secret');
    expect(asyncStore.setItem).not.toHaveBeenCalled();
    expect(asyncStore.removeItem).toHaveBeenCalledTimes(1);
    expect(asyncStore.removeItem).toHaveBeenCalledWith('device_secret');
    expect(asyncStore.data.has('device_secret')).toBe(false);
    expect(secureStore.data.get('device_secret')).toBe('new-secure-secret');
  });

  test('setSecurePref treats plaintext scrub errors as non-fatal and does not fall back to setPref', async () => {
    const asyncStore = createMockAsyncStore({ device_secret: 'old-plaintext-secret' });
    asyncStore.removeItem.mockRejectedValueOnce(new Error('disk cleanup failed'));
    const secureStore = createMockSecureStore();
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    await expect(
      runWithoutJestGuard(async () => {
        await storage.setSecurePref('device_secret', 'new-secure-secret');
      }),
    ).resolves.toBeUndefined();

    expect(secureStore.data.get('device_secret')).toBe('new-secure-secret');
    expect(asyncStore.setItem).not.toHaveBeenCalled();
    expect(asyncStore.removeItem).toHaveBeenCalledWith('device_secret');
  });

  test('setSecurePref falls back to AsyncStorage when expo-secure-store setItemAsync throws', async () => {
    const asyncStore = createMockAsyncStore();
    const secureStore = createMockSecureStore();
    secureStore.setItemAsync.mockRejectedValueOnce(new Error('keychain locked'));
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    await runWithoutJestGuard(async () => {
      await storage.setSecurePref('device_secret', 'fallback-secret');
    });

    expect(secureStore.setItemAsync).toHaveBeenCalledWith('device_secret', 'fallback-secret');
    expect(asyncStore.setItem).toHaveBeenCalledWith('device_secret', 'fallback-secret');
    expect(asyncStore.removeItem).not.toHaveBeenCalled();
    expect(asyncStore.data.get('device_secret')).toBe('fallback-secret');
  });

  test('setSecurePref falls back to AsyncStorage when expo-secure-store is unavailable', async () => {
    const asyncStore = createMockAsyncStore();
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore: 'throw' });

    await runWithoutJestGuard(async () => {
      await storage.setSecurePref('device_secret', 'fallback-secret');
    });

    expect(asyncStore.setItem).toHaveBeenCalledWith('device_secret', 'fallback-secret');
    expect(asyncStore.data.get('device_secret')).toBe('fallback-secret');
  });

  test('getSecurePref returns secure store value and scrubs stale plaintext copy in AsyncStorage', async () => {
    const asyncStore = createMockAsyncStore({ device_secret: 'stale-plaintext-secret' });
    const secureStore = createMockSecureStore({ device_secret: 'keychain-secret' });
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    const value = await runWithoutJestGuard(() => storage.getSecurePref('device_secret'));

    expect(value).toBe('keychain-secret');
    expect(asyncStore.getItem).not.toHaveBeenCalled();
    expect(asyncStore.removeItem).toHaveBeenCalledTimes(1);
    expect(asyncStore.removeItem).toHaveBeenCalledWith('device_secret');
    expect(asyncStore.data.has('device_secret')).toBe(false);
  });

  test('getSecurePref migrates legacy AsyncStorage value into expo-secure-store and removes plaintext only after write succeeds', async () => {
    const callOrder: string[] = [];
    const asyncStore = createMockAsyncStore({ device_secret: 'legacy-secret' });
    asyncStore.removeItem.mockImplementation(async (key: string) => {
      callOrder.push(`async.remove:${key}`);
      asyncStore.data.delete(key);
    });
    const secureStore = createMockSecureStore();
    secureStore.setItemAsync.mockImplementation(async (key: string, value: string) => {
      callOrder.push(`secure.set:${key}`);
      secureStore.data.set(key, value);
    });
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    const firstRead = await runWithoutJestGuard(() => storage.getSecurePref('device_secret'));
    expect(firstRead).toBe('legacy-secret');
    expect(callOrder).toEqual(['secure.set:device_secret', 'async.remove:device_secret']);
    expect(secureStore.data.get('device_secret')).toBe('legacy-secret');
    expect(asyncStore.data.has('device_secret')).toBe(false);

    // Subsequent read comes straight from secure store without re-migrating
    secureStore.setItemAsync.mockClear();
    asyncStore.getItem.mockClear();
    const secondRead = await runWithoutJestGuard(() => storage.getSecurePref('device_secret'));
    expect(secondRead).toBe('legacy-secret');
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(asyncStore.getItem).not.toHaveBeenCalled();
  });

  test('getSecurePref preserves legacy plaintext key if migration to expo-secure-store fails', async () => {
    const asyncStore = createMockAsyncStore({ device_secret: 'legacy-secret' });
    const secureStore = createMockSecureStore();
    secureStore.setItemAsync.mockRejectedValueOnce(new Error('keychain write denied'));
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    const value = await runWithoutJestGuard(() => storage.getSecurePref('device_secret'));

    expect(value).toBe('legacy-secret');
    expect(secureStore.setItemAsync).toHaveBeenCalledWith('device_secret', 'legacy-secret');
    expect(asyncStore.removeItem).not.toHaveBeenCalled();
    expect(asyncStore.data.get('device_secret')).toBe('legacy-secret');
  });

  test('getSecurePref falls back to AsyncStorage without deleting or migrating when getItemAsync throws', async () => {
    const asyncStore = createMockAsyncStore({ device_secret: 'legacy-secret' });
    const secureStore = createMockSecureStore();
    secureStore.getItemAsync.mockRejectedValueOnce(new Error('keychain temporarily locked'));
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    const value = await runWithoutJestGuard(() => storage.getSecurePref('device_secret'));

    expect(value).toBe('legacy-secret');
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(asyncStore.removeItem).not.toHaveBeenCalled();
    expect(asyncStore.data.get('device_secret')).toBe('legacy-secret');
  });

  test('getSecurePref returns null without writing or removing when key is absent everywhere', async () => {
    const asyncStore = createMockAsyncStore();
    const secureStore = createMockSecureStore();
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    const value = await runWithoutJestGuard(() => storage.getSecurePref('missing_key'));

    expect(value).toBeNull();
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(asyncStore.removeItem).not.toHaveBeenCalled();
  });

  test('Platform.OS === web bypasses expo-secure-store and persists via fallback storage', async () => {
    (Platform as { OS: string }).OS = 'web';
    const asyncStore = createMockAsyncStore();
    const secureStore = createMockSecureStore();
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    await runWithoutJestGuard(async () => {
      await storage.setSecurePref('device_secret', 'web-secret');
      expect(await storage.getSecurePref('device_secret')).toBe('web-secret');
    });

    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(secureStore.getItemAsync).not.toHaveBeenCalled();
    expect(asyncStore.data.get('device_secret')).toBe('web-secret');
  });

  test('default Jest worker guard bypasses expo-secure-store and uses memory fallback', async () => {
    const asyncStore = createMockAsyncStore();
    const secureStore = createMockSecureStore();
    const { storage, runWithoutJestGuard } = loadIsolatedStorage({
      asyncStore,
      secureStore,
      keepJestWorkerId: true,
    });

    await runWithoutJestGuard(async () => {
      await storage.setSecurePref('device_secret', 'jest-secret');
      expect(await storage.getSecurePref('device_secret')).toBe('jest-secret');
    });

    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(secureStore.getItemAsync).not.toHaveBeenCalled();
    expect(asyncStore.setItem).not.toHaveBeenCalled();
  });

  test('TabletApi credentials and host pairing store secrets only in expo-secure-store on native', async () => {
    const asyncStore = createMockAsyncStore();
    const secureStore = createMockSecureStore();
    const { api, trust, runWithoutJestGuard } = loadIsolatedStorage({ asyncStore, secureStore });

    const fp = trust.parseHostFingerprint('a'.repeat(64));
    expect(fp).not.toBeNull();

    await runWithoutJestGuard(async () => {
      api.TabletApi.resetMemoryCredentialsForTest();
      const device = await api.TabletApi.deviceId();
      const secret = await api.TabletApi.deviceSecret();
      await trust.saveHostPairing(fp!, { deviceId: device, secret });

      expect(secureStore.data.get('device')).toBe(device);
      expect(secureStore.data.get('device_secret')).toBe(secret);
      expect(secureStore.data.get(`localdm.pair.${fp!}.deviceId`)).toBe(device);
      expect(secureStore.data.get(`localdm.pair.${fp!}.secret`)).toBe(secret);

      expect(asyncStore.data.size).toBe(0);
      expect(asyncStore.setItem).not.toHaveBeenCalled();

      expect(await trust.loadHostPairing(fp!)).toEqual({ deviceId: device, secret });
    });
  });
});
