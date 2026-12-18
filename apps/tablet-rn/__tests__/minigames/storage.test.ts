import {
  buildMinigameStorageKey,
  MinigameStorageManager,
  type StorageAdapter,
} from '../../src/features/minigames/host/storage';
import { isValidDevDummyState } from '../../src/features/minigames/games/_devDummy/core/devDummyCore';

function createMemoryAdapter(options?: { setDelayMs?: (key: string, value: string) => number }) {
  const map = new Map<string, string>();
  const writeLog: string[] = [];
  const adapter: StorageAdapter = {
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => {
      const delay = options?.setDelayMs?.(key, value) ?? 0;
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
      }
      map.set(key, value);
      writeLog.push(value);
    },
    removeItem: async (key) => {
      map.delete(key);
    },
    getAllKeys: async () => Array.from(map.keys()),
  };
  return { map, writeLog, adapter };
}

describe('minigames storage', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('debounces writes by 300ms and flushes immediately on demand', async () => {
    jest.useFakeTimers();
    const { map, writeLog, adapter } = createMemoryAdapter();
    const mgr = new MinigameStorageManager(adapter, 300);

    mgr.scheduleSave('room-1', 'devDummy', { version: 1, counter: 1, steps: 1, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 1000, 1000);
    mgr.scheduleSave('room-1', 'devDummy', { version: 1, counter: 2, steps: 2, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 2000, 2000);

    jest.advanceTimersByTime(250);
    expect(writeLog.length).toBe(0);

    jest.advanceTimersByTime(60);
    await mgr.flush('devDummy');
    expect(writeLog.length).toBe(1);
    const key = buildMinigameStorageKey('room-1', 'devDummy');
    expect(key).toBe('localdm:minigame:v1:room-1:devDummy');
    expect(JSON.parse(map.get(key)!).state.counter).toBe(2);

    // flush() 立刻落盘，不等 300ms
    mgr.scheduleSave('room-1', 'devDummy', { version: 1, counter: 9, steps: 3, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 3000, 3000);
    await mgr.flush('devDummy');
    expect(JSON.parse(map.get(key)!).state.counter).toBe(9);
  });

  it('serializes writes per gameId so slower older writes never overwrite newer writes', async () => {
    let call = 0;
    const { map, adapter } = createMemoryAdapter({
      setDelayMs: () => {
        call += 1;
        return call === 1 ? 40 : 5;
      },
    });
    const mgr = new MinigameStorageManager(adapter, 0);

    mgr.scheduleSave('room-1', 'devDummy', { version: 1, counter: 1, steps: 1, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 100, 100);
    const p1 = mgr.flush('devDummy');
    mgr.scheduleSave('room-1', 'devDummy', { version: 1, counter: 2, steps: 2, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 200, 200);
    const p2 = mgr.flush('devDummy');
    await Promise.all([p1, p2]);

    const key = buildMinigameStorageKey('room-1', 'devDummy');
    expect(JSON.parse(map.get(key)!).state.counter).toBe(2);
  });

  it('silently discards corrupted saves and schema mismatches without crashing', async () => {
    const { map, adapter } = createMemoryAdapter();
    const mgr = new MinigameStorageManager(adapter, 0);
    const key = buildMinigameStorageKey('room-1', 'devDummy');

    await mgr.writeRawForTest('room-1', 'devDummy', '{bad-json');
    const res1 = await mgr.loadGameSave('room-1', 'devDummy', isValidDevDummyState);
    expect(res1).toBeNull();
    expect(map.has(key)).toBe(false);

    // schemaVersion 不符也应清空
    await mgr.writeRawForTest(
      'room-1',
      'devDummy',
      JSON.stringify({ schemaVersion: 99, gameId: 'devDummy', roomId: 'room-1', savedAt: 1, elapsedMs: 0, state: {} }),
    );
    const res2 = await mgr.loadGameSave('room-1', 'devDummy', isValidDevDummyState);
    expect(res2).toBeNull();
    expect(map.has(key)).toBe(false);
  });

  it('migrates waiting room storage to real sessionId without losing progress', async () => {
    const { map, adapter } = createMemoryAdapter();
    const mgr = new MinigameStorageManager(adapter, 0);

    mgr.scheduleSave(
      'host:192.168.1.20:5188',
      'devDummy',
      { version: 1, counter: 42, steps: 5, dragCount: 1, longPressCount: 1, lastGesture: 'longPress(350ms)' },
      12_345,
      1000,
    );
    await mgr.flush();

    const migrated = await mgr.migrateWaitingRoomStorage('host:192.168.1.20:5188', 'sess-abc');
    expect(migrated).toBe(1);
    expect(map.has(buildMinigameStorageKey('host:192.168.1.20:5188', 'devDummy'))).toBe(false);

    const loaded = await mgr.loadGameSave('sess-abc', 'devDummy', isValidDevDummyState);
    expect(loaded).not.toBeNull();
    expect(loaded?.roomId).toBe('sess-abc');
    expect(loaded?.elapsedMs).toBe(12_345);
    expect(loaded?.state.counter).toBe(42);
  });

  it('serializes loadGameSave behind in-flight migrateWaitingRoomStorage so roomId switch never reads null', async () => {
    const { adapter } = createMemoryAdapter({
      setDelayMs: (key) => (key.includes('sess-race') ? 30 : 0),
    });
    const mgr = new MinigameStorageManager(adapter, 0);

    mgr.scheduleSave(
      'host:192.168.1.20:5188',
      'devDummy',
      { version: 1, counter: 77, steps: 9, dragCount: 0, longPressCount: 0, lastGesture: 'none' },
      5_432,
      1000,
    );
    await mgr.flush();

    // 模拟 roomId 切换瞬间：migrateWaitingRoomStorage 尚未完成，loadGameSave 立刻触发
    const migratePromise = mgr.migrateWaitingRoomStorage('host:192.168.1.20:5188', 'sess-race');
    const loadPromise = mgr.loadGameSave('sess-race', 'devDummy', isValidDevDummyState);
    const [migrated, loaded] = await Promise.all([migratePromise, loadPromise]);

    expect(migrated).toBe(1);
    expect(loaded).not.toBeNull();
    expect(loaded?.roomId).toBe('sess-race');
    expect(loaded?.elapsedMs).toBe(5_432);
    expect(loaded?.state.counter).toBe(77);
  });

  it('clears room or all minigame keys without ever touching main app keys', async () => {
    const { map, adapter } = createMemoryAdapter();
    map.set('localdm.theme', 'dark');
    map.set('localdm.address', '192.168.1.20:5188');
    map.set('recording_sequence', '123');

    const mgr = new MinigameStorageManager(adapter, 0);
    mgr.scheduleSave('room-A', 'devDummy', { version: 1, counter: 1, steps: 1, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 100, 100);
    await mgr.flush();
    mgr.scheduleSave('room-B', 'devDummy', { version: 1, counter: 2, steps: 2, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 200, 200);
    await mgr.flush();

    // 切到 room-B 时清除其他房间
    const removedOthers = await mgr.clearOtherRoomsMinigameStorage('room-B');
    expect(removedOthers).toBe(1);
    expect(map.has(buildMinigameStorageKey('room-A', 'devDummy'))).toBe(false);
    expect(map.has(buildMinigameStorageKey('room-B', 'devDummy'))).toBe(true);

    // 清理 room-B
    const removedRoom = await mgr.clearRoomMinigameStorage('room-B');
    expect(removedRoom).toBe(1);
    expect(map.has(buildMinigameStorageKey('room-B', 'devDummy'))).toBe(false);

    // 全清也不得碰主应用键
    mgr.scheduleSave('room-C', 'devDummy', { version: 1, counter: 3, steps: 3, dragCount: 0, longPressCount: 0, lastGesture: 'none' }, 300, 300);
    await mgr.flush();
    await mgr.clearAllMinigameStorage();

    expect(map.get('localdm.theme')).toBe('dark');
    expect(map.get('localdm.address')).toBe('192.168.1.20:5188');
    expect(map.get('recording_sequence')).toBe('123');
    expect(Array.from(map.keys()).filter((k) => k.startsWith('localdm:minigame:'))).toEqual([]);
  });
});
