import {
  createInitialDevDummyState,
  deserializeDevDummyState,
  DEV_DUMMY_MAX_COUNTER,
  DEV_DUMMY_MIN_COUNTER,
  devDummyReducer,
  isValidDevDummyState,
  serializeDevDummyState,
  type DevDummyAction,
} from '../../src/features/minigames/games/_devDummy/core/devDummyCore';
import { safeDispatch } from '../../src/features/minigames/host/safeDispatch';

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('devDummyCore pure state machine', () => {
  it('handles basic transitions and serialization round-trip', () => {
    let state = createInitialDevDummyState();
    expect(isValidDevDummyState(state)).toBe(true);

    state = devDummyReducer(state, { type: 'increment', delta: 3 });
    state = devDummyReducer(state, { type: 'decrement', delta: 1 });
    state = devDummyReducer(state, { type: 'recordDrag', dx: 42.4, dy: -17.6 });
    state = devDummyReducer(state, { type: 'recordLongPress' });

    expect(state.counter).toBe(2);
    expect(state.steps).toBe(4);
    expect(state.dragCount).toBe(1);
    expect(state.longPressCount).toBe(1);
    expect(state.lastGesture).toBe('longPress(350ms)');

    const serialized = serializeDevDummyState(state);
    const restored = deserializeDevDummyState(serialized);
    expect(restored).toEqual(state);

    expect(deserializeDevDummyState('{invalid')).toBeNull();
    expect(deserializeDevDummyState(JSON.stringify({ version: 2, counter: 0 }))).toBeNull();
    expect(deserializeDevDummyState(JSON.stringify({ ...state, steps: -1 }))).toBeNull();
  });

  it('survives 10,000 seeded random operations preserving all invariants', () => {
    const rng = createSeededRng(20261218);
    let state = createInitialDevDummyState();

    for (let i = 0; i < 10_000; i++) {
      const r = rng();
      let action: DevDummyAction;
      if (r < 0.35) {
        action = { type: 'increment', delta: 1 + Math.floor(rng() * 5) };
      } else if (r < 0.7) {
        action = { type: 'decrement', delta: 1 + Math.floor(rng() * 5) };
      } else if (r < 0.85) {
        action = { type: 'recordDrag', dx: (rng() - 0.5) * 400, dy: (rng() - 0.5) * 400 };
      } else if (r < 0.98) {
        action = { type: 'recordLongPress' };
      } else {
        action = { type: 'reset' };
      }

      const prevSteps = state.steps;
      state = devDummyReducer(state, action);
      expect(isValidDevDummyState(state)).toBe(true);
      expect(state.counter).toBeGreaterThanOrEqual(DEV_DUMMY_MIN_COUNTER);
      expect(state.counter).toBeLessThanOrEqual(DEV_DUMMY_MAX_COUNTER);
      if (action.type === 'reset') {
        expect(state.steps).toBe(0);
      } else {
        expect(state.steps).toBe(prevSteps + 1);
      }
    }

    const roundTrip = deserializeDevDummyState(serializeDevDummyState(state));
    expect(roundTrip).toEqual(state);
  });

  it('rejects illegal actions and routes them cleanly through safeDispatch (反证拦截)', () => {
    const state = createInitialDevDummyState();
    const errors: Error[] = [];

    const illegalCases: unknown[] = [
      { type: 'illegalAction' },
      { type: 'increment', delta: -5 },
      { type: 'decrement', delta: Number.NaN },
      { type: 'recordDrag', dx: Number.POSITIVE_INFINITY, dy: 0 },
      { type: 'nonExistentAction' },
      null,
    ];

    for (const badAction of illegalCases) {
      const res = safeDispatch(
        () => devDummyReducer(state, badAction as DevDummyAction),
        (err) => errors.push(err),
      );
      expect(res.ok).toBe(false);
    }

    expect(errors.length).toBe(illegalCases.length);
  });
});
