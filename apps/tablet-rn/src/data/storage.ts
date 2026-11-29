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

export function setKeyValueStoreForTest(store: KeyValueStore | null): void {
  customStore = store;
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
  try {
    const store = getAsyncStorage();
    if (store) return await store.getItem(key);
  } catch {
    // fallback
  }
  return memoryFallback.getItem(key);
}

export async function setPref(key: string, value: string): Promise<void> {
  await memoryFallback.setItem(key, value);
  try {
    const store = getAsyncStorage();
    if (store) await store.setItem(key, value);
  } catch {
    // fallback already saved
  }
}

export async function removePref(key: string): Promise<void> {
  await memoryFallback.removeItem(key);
  try {
    const store = getAsyncStorage();
    if (store) await store.removeItem(key);
  } catch {
    // ignore
  }
}

export async function getAllPrefKeys(): Promise<readonly string[]> {
  try {
    const store = getAsyncStorage();
    if (store) return await store.getAllKeys();
  } catch {
    // ignore
  }
  return memoryFallback.getAllKeys();
}

export async function getSecurePref(key: string): Promise<string | null> {
  const secure = getSecureStore();
  if (secure) {
    try {
      const val = await secure.getItemAsync(key);
      if (val != null) return val;
    } catch {
      // fallback
    }
  }
  return getPref(key);
}

export async function setSecurePref(key: string, value: string): Promise<void> {
  const secure = getSecureStore();
  if (secure) {
    try {
      await secure.setItemAsync(key, value);
    } catch {
      // fallback
    }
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
