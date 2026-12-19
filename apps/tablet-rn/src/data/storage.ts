import { Platform } from 'react-native';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

class MemoryKeyValueStore implements KeyValueStore {
  private readonly map = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.map.delete(key);
  }

  async getAllKeys(): Promise<readonly string[]> {
    return Array.from(this.map.keys());
  }

  clear(): void {
    this.map.clear();
  }
}

const memoryFallback = new MemoryKeyValueStore();
let customStore: KeyValueStore | null = null;
let cachedAsyncStorage: KeyValueStore | null | undefined;
let cachedSecureStore: {
  getItemAsync: (k: string) => Promise<string | null>;
  setItemAsync: (k: string, v: string) => Promise<void>;
  deleteItemAsync: (k: string) => Promise<void>;
} | null | undefined;

export function resolveWebSeatId(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const raw = new URLSearchParams(window.location.search).get('seat')?.trim();
    return raw && /^[a-zA-Z0-9_-]{1,32}$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

function seatStoragePrefix(): string {
  const seat = resolveWebSeatId();
  return seat ? `localdm.seat.${seat}.` : '';
}

function scopePrefKey(key: string): string {
  const prefix = seatStoragePrefix();
  return prefix ? `${prefix}${key}` : key;
}

export function resetMemoryKeyValueStore(): void {
  memoryFallback.clear();
}

function getAsyncStorage(): KeyValueStore | null {
  if (customStore) return customStore;
  if (typeof process !== 'undefined' && process.env?.JEST_WORKER_ID != null) {
    return memoryFallback;
  }
  if (cachedAsyncStorage !== undefined) return cachedAsyncStorage;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage');
    const inst = mod?.default ?? mod;
    if (inst && typeof inst.getItem === 'function') {
      cachedAsyncStorage = inst as KeyValueStore;
      return cachedAsyncStorage;
    }
  } catch {
    // ignore
  }
  cachedAsyncStorage = null;
  return null;
}

function getSecureStore() {
  if (customStore) return null;
  if (typeof process !== 'undefined' && process.env?.JEST_WORKER_ID != null) {
    return null;
  }
  if (Platform.OS === 'web') return null;
  if (cachedSecureStore !== undefined) return cachedSecureStore;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-secure-store');
    if (mod && typeof mod.getItemAsync === 'function') {
      cachedSecureStore = mod;
      return cachedSecureStore;
    }
  } catch {
    // ignore
  }
  cachedSecureStore = null;
  return null;
}

export async function getPref(key: string): Promise<string | null> {
  const scoped = scopePrefKey(key);
  try {
    const store = getAsyncStorage();
    if (store) return await store.getItem(scoped);
  } catch {
    // fallback
  }
  return memoryFallback.getItem(scoped);
}

export async function setPref(key: string, value: string): Promise<void> {
  const scoped = scopePrefKey(key);
  await memoryFallback.setItem(scoped, value);
  try {
    const store = getAsyncStorage();
    if (store) await store.setItem(scoped, value);
  } catch {
    // fallback already saved
  }
}

export async function removePref(key: string): Promise<void> {
  const scoped = scopePrefKey(key);
  await memoryFallback.removeItem(scoped);
  try {
    const store = getAsyncStorage();
    if (store) await store.removeItem(scoped);
  } catch {
    // ignore
  }
}

export async function getAllPrefKeys(): Promise<readonly string[]> {
  const prefix = seatStoragePrefix();
  let keys: readonly string[];
  try {
    const store = getAsyncStorage();
    keys = store ? await store.getAllKeys() : await memoryFallback.getAllKeys();
  } catch {
    keys = await memoryFallback.getAllKeys();
  }
  if (!prefix) return keys;
  return keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

/** 清空当前座位（或整台设备）所有本地持久化键值（含 AsyncStorage 与内存回退）。 */
export async function clearAllPrefs(): Promise<void> {
  const prefix = seatStoragePrefix();
  const memKeys = await memoryFallback.getAllKeys();
  for (const k of memKeys) {
    if (!prefix || k.startsWith(prefix)) {
      await memoryFallback.removeItem(k);
    }
  }
  try {
    const store = getAsyncStorage();
    if (store && store !== memoryFallback) {
      const storeKeys = await store.getAllKeys();
      for (const k of storeKeys) {
        if (!prefix || k.startsWith(prefix)) {
          await store.removeItem(k);
        }
      }
    }
  } catch {
    // non-fatal cleanup
  }
}

const factoryResetHooks = new Set<() => void | Promise<void>>();

/** 注册在「恢复默认（清空所有本地记忆）」时同步触发的外部清理回调（例如壁纸钩子）。 */
export function registerFactoryResetHook(hook: () => void | Promise<void>): () => void {
  factoryResetHooks.add(hook);
  return () => {
    factoryResetHooks.delete(hook);
  };
}

/** 触发所有已注册的外部清理回调。 */
export async function runFactoryResetHooks(): Promise<void> {
  await Promise.allSettled(Array.from(factoryResetHooks).map((fn) => fn()));
}

async function scrubLegacyPlaintextPref(key: string): Promise<void> {
  try {
    await removePref(key);
  } catch {
    // non-fatal cleanup
  }
}

export async function getSecurePref(key: string): Promise<string | null> {
  const secure = getSecureStore();
  if (secure) {
    let val: string | null;
    try {
      val = await secure.getItemAsync(key);
    } catch {
      return getPref(key);
    }
    if (val != null) {
      await scrubLegacyPlaintextPref(key);
      return val;
    }
    const legacy = await getPref(key);
    if (legacy != null) {
      try {
        await secure.setItemAsync(key, legacy);
      } catch {
        return legacy;
      }
      await scrubLegacyPlaintextPref(key);
    }
    return legacy;
  }
  return getPref(key);
}

export async function setSecurePref(key: string, value: string): Promise<void> {
  const secure = getSecureStore();
  if (secure) {
    try {
      await secure.setItemAsync(key, value);
    } catch {
      await setPref(key, value);
      return;
    }
    await scrubLegacyPlaintextPref(key);
    return;
  }
  await setPref(key, value);
}

export async function removeSecurePref(key: string): Promise<void> {
  const secure = getSecureStore();
  if (secure) {
    try {
      await secure.deleteItemAsync(key);
    } catch {
      // ignore
    }
  }
  await removePref(key);
}
