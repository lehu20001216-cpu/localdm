import { getAllPrefKeys, getPref, removePref, setPref } from '../../../data/storage';
import type { GameId, MinigameSaveEnvelope } from '../types';

export const MINIGAME_STORAGE_PREFIX = 'localdm:minigame:';
export const MINIGAME_STORAGE_SCHEMA_VERSION = 1;
export const MINIGAME_STORAGE_V1_PREFIX = `${MINIGAME_STORAGE_PREFIX}v1:`;
export const DEFAULT_SAVE_DEBOUNCE_MS = 300;

export interface StorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  getAllKeys: () => Promise<readonly string[]>;
}

const defaultAdapter: StorageAdapter = {
  getItem: getPref,
  setItem: setPref,
  removeItem: removePref,
  getAllKeys: getAllPrefKeys,
};

function sanitizeSegment(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'default';
  return trimmed.replace(/[^a-zA-Z0-9._:@-]/g, '_');
}

export function buildMinigameStorageKey(roomId: string, gameId: GameId): string {
  return `${MINIGAME_STORAGE_V1_PREFIX}${sanitizeSegment(roomId)}:${sanitizeSegment(gameId)}`;
}

export function isMinigameStorageKey(key: string): boolean {
  return key.startsWith(MINIGAME_STORAGE_PREFIX);
}

export function parseMinigameStorageKey(key: string): { roomId: string; gameId: string } | null {
  if (!key.startsWith(MINIGAME_STORAGE_V1_PREFIX)) return null;
  const rest = key.slice(MINIGAME_STORAGE_V1_PREFIX.length);
  const lastColon = rest.lastIndexOf(':');
  if (lastColon <= 0 || lastColon === rest.length - 1) return null;
  return {
    roomId: rest.slice(0, lastColon),
    gameId: rest.slice(lastColon + 1),
  };
}

interface PendingWrite {
  key: string;
  payload: string;
  timer: ReturnType<typeof setTimeout> | null;
}

export class MinigameStorageManager {
  private readonly adapter: StorageAdapter;
  private readonly debounceMs: number;
  private readonly pendingByGame = new Map<GameId, PendingWrite>();
  private readonly serialQueueByGame = new Map<GameId, Promise<void>>();
  private pendingMigration: Promise<void> = Promise.resolve();

  constructor(adapter: StorageAdapter = defaultAdapter, debounceMs = DEFAULT_SAVE_DEBOUNCE_MS) {
    this.adapter = adapter;
    this.debounceMs = debounceMs;
  }

  private enqueueSerial(gameId: GameId, task: () => Promise<void>): Promise<void> {
    const prev = this.serialQueueByGame.get(gameId) ?? Promise.resolve();
    const next = prev.then(task, task);
    const settled = next.then(() => undefined, () => undefined);
    this.serialQueueByGame.set(gameId, settled);
    return next;
  }

  scheduleSave<TState>(
    roomId: string,
    gameId: GameId,
    state: TState,
    elapsedMs: number,
    now = Date.now(),
  ): void {
    const key = buildMinigameStorageKey(roomId, gameId);
    const envelope: MinigameSaveEnvelope<TState> = {
      schemaVersion: MINIGAME_STORAGE_SCHEMA_VERSION,
      gameId,
      roomId: sanitizeSegment(roomId),
      savedAt: now,
      elapsedMs: Number.isFinite(elapsedMs) && elapsedMs >= 0 ? Math.floor(elapsedMs) : 0,
      state,
    };
    let payload: string;
    try {
      payload = JSON.stringify(envelope);
    } catch {
      return;
    }

    const existing = this.pendingByGame.get(gameId);
    if (existing?.timer) {
      clearTimeout(existing.timer);
    }

    const pending: PendingWrite = {
      key,
      payload,
      timer: null,
    };
    pending.timer = setTimeout(() => {
      void this.flushGame(gameId);
    }, this.debounceMs);
    this.pendingByGame.set(gameId, pending);
  }

  async flushGame(gameId: GameId): Promise<void> {
    const pending = this.pendingByGame.get(gameId);
    if (pending) {
      if (pending.timer) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      this.pendingByGame.delete(gameId);
      await this.enqueueSerial(gameId, async () => {
        try {
          await this.adapter.setItem(pending.key, pending.payload);
        } catch {
          // 落盘失败不得抛向 UI
        }
      });
      return;
    }
    const existingQueue = this.serialQueueByGame.get(gameId);
    if (existingQueue) {
      await existingQueue;
    }
  }

  async flush(gameId?: GameId): Promise<void> {
    if (gameId) {
      await this.flushGame(gameId);
      return;
    }
    const games = new Set<GameId>([
      ...this.pendingByGame.keys(),
      ...this.serialQueueByGame.keys(),
    ]);
    await Promise.all(Array.from(games, (g) => this.flushGame(g)));
  }

  async writeRawForTest(roomId: string, gameId: GameId, rawValue: string): Promise<void> {
    const key = buildMinigameStorageKey(roomId, gameId);
    const pending = this.pendingByGame.get(gameId);
    if (pending?.timer) {
      clearTimeout(pending.timer);
    }
    this.pendingByGame.delete(gameId);
    await this.enqueueSerial(gameId, async () => {
      await this.adapter.setItem(key, rawValue);
    });
  }

  async loadGameSave<TState>(
    roomId: string,
    gameId: GameId,
    validateState: (raw: unknown) => raw is TState,
  ): Promise<MinigameSaveEnvelope<TState> | null> {
    await this.pendingMigration;
    await this.flushGame(gameId);
    const normalizedRoom = sanitizeSegment(roomId);
    const key = buildMinigameStorageKey(normalizedRoom, gameId);
    let raw: string | null = null;
    try {
      raw = await this.adapter.getItem(key);
    } catch {
      return null;
    }
    if (!raw) return null;

    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
      ) {
        await this.safeRemoveKey(key);
        return null;
      }
      const obj = parsed as Record<string, unknown>;
      const validHeader =
        obj.schemaVersion === MINIGAME_STORAGE_SCHEMA_VERSION &&
        obj.gameId === gameId &&
        obj.roomId === normalizedRoom &&
        typeof obj.savedAt === 'number' &&
        Number.isFinite(obj.savedAt) &&
        typeof obj.elapsedMs === 'number' &&
        Number.isFinite(obj.elapsedMs) &&
        obj.elapsedMs >= 0;

      if (!validHeader || !validateState(obj.state)) {
        await this.safeRemoveKey(key);
        return null;
      }

      return {
        schemaVersion: MINIGAME_STORAGE_SCHEMA_VERSION,
        gameId,
        roomId: normalizedRoom,
        savedAt: obj.savedAt as number,
        elapsedMs: obj.elapsedMs as number,
        state: obj.state,
      };
    } catch {
      await this.safeRemoveKey(key);
      return null;
    }
  }

  async deleteGameSave(roomId: string, gameId: GameId): Promise<void> {
    const pending = this.pendingByGame.get(gameId);
    if (pending?.timer) {
      clearTimeout(pending.timer);
    }
    this.pendingByGame.delete(gameId);
    const key = buildMinigameStorageKey(roomId, gameId);
    await this.enqueueSerial(gameId, async () => {
      await this.safeRemoveKey(key);
    });
  }

  async clearRoomMinigameStorage(roomId: string): Promise<number> {
    await this.pendingMigration;
    await this.flush();
    const targetRoom = sanitizeSegment(roomId);
    const keys = await this.safeGetAllKeys();
    let removed = 0;
    for (const key of keys) {
      if (!isMinigameStorageKey(key)) continue;
      const parsed = parseMinigameStorageKey(key);
      if (parsed && parsed.roomId === targetRoom) {
        await this.safeRemoveKey(key);
        removed += 1;
      }
    }
    return removed;
  }

  async clearOtherRoomsMinigameStorage(keepRoomId: string): Promise<number> {
    await this.pendingMigration;
    await this.flush();
    const keepRoom = sanitizeSegment(keepRoomId);
    const keys = await this.safeGetAllKeys();
    let removed = 0;
    for (const key of keys) {
      if (!isMinigameStorageKey(key)) continue;
      const parsed = parseMinigameStorageKey(key);
      if (!parsed || parsed.roomId !== keepRoom) {
        await this.safeRemoveKey(key);
        removed += 1;
      }
    }
    return removed;
  }

  async clearAllMinigameStorage(): Promise<number> {
    for (const pending of this.pendingByGame.values()) {
      if (pending.timer) clearTimeout(pending.timer);
    }
    this.pendingByGame.clear();
    const keys = await this.safeGetAllKeys();
    let removed = 0;
    for (const key of keys) {
      if (!isMinigameStorageKey(key)) continue;
      await this.safeRemoveKey(key);
      removed += 1;
    }
    return removed;
  }

  migrateWaitingRoomStorage(oldRoomId: string, newRoomId: string): Promise<number> {
    const prev = this.pendingMigration;
    const run = prev.then(() => this.runMigrateWaitingRoomStorage(oldRoomId, newRoomId));
    this.pendingMigration = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async runMigrateWaitingRoomStorage(oldRoomId: string, newRoomId: string): Promise<number> {
    const fromRoom = sanitizeSegment(oldRoomId);
    const toRoom = sanitizeSegment(newRoomId);
    if (fromRoom === toRoom) return 0;
    await this.flush();
    const keys = await this.safeGetAllKeys();
    let migrated = 0;
    for (const key of keys) {
      if (!isMinigameStorageKey(key)) continue;
      const parsed = parseMinigameStorageKey(key);
      if (!parsed || parsed.roomId !== fromRoom) continue;
      const raw = await this.adapter.getItem(key);
      if (!raw) {
        await this.safeRemoveKey(key);
        continue;
      }
      const nextKey = `${MINIGAME_STORAGE_V1_PREFIX}${toRoom}:${parsed.gameId}`;
      try {
        const obj = JSON.parse(raw) as Record<string, unknown>;
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          obj.roomId = toRoom;
          await this.adapter.setItem(nextKey, JSON.stringify(obj));
          migrated += 1;
        }
      } catch {
        // 坏存档不迁移，直接清理
      }
      await this.safeRemoveKey(key);
    }
    return migrated;
  }

  private async safeGetAllKeys(): Promise<readonly string[]> {
    try {
      return await this.adapter.getAllKeys();
    } catch {
      return [];
    }
  }

  private async safeRemoveKey(key: string): Promise<void> {
    try {
      await this.adapter.removeItem(key);
    } catch {
      // ignore
    }
  }
}

export const minigameStorage = new MinigameStorageManager();

export function clearAllMinigameStorage(): Promise<number> {
  return minigameStorage.clearAllMinigameStorage();
}

export function clearRoomMinigameStorage(roomId: string): Promise<number> {
  return minigameStorage.clearRoomMinigameStorage(roomId);
}

export function clearOtherRoomsMinigameStorage(keepRoomId: string): Promise<number> {
  return minigameStorage.clearOtherRoomsMinigameStorage(keepRoomId);
}

export function migrateWaitingRoomStorage(oldRoomId: string, newRoomId: string): Promise<number> {
  return minigameStorage.migrateWaitingRoomStorage(oldRoomId, newRoomId);
}
