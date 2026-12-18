export interface DevDummyState {
  version: 1;
  counter: number;
  steps: number;
  dragCount: number;
  longPressCount: number;
  lastGesture: string;
}

export type DevDummyAction =
  | { type: 'increment'; delta?: number }
  | { type: 'decrement'; delta?: number }
  | { type: 'recordDrag'; dx: number; dy: number }
  | { type: 'recordLongPress' }
  | { type: 'reset' }
  | { type: 'illegalAction' };

export const DEV_DUMMY_MIN_COUNTER = -10000;
export const DEV_DUMMY_MAX_COUNTER = 10000;

export function createInitialDevDummyState(): DevDummyState {
  return {
    version: 1,
    counter: 0,
    steps: 0,
    dragCount: 0,
    longPressCount: 0,
    lastGesture: 'none',
  };
}

function clampCounter(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(DEV_DUMMY_MIN_COUNTER, Math.min(DEV_DUMMY_MAX_COUNTER, Math.trunc(value)));
}

export function devDummyReducer(state: DevDummyState, action: DevDummyAction): DevDummyState {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    throw new Error('DevDummy: invalid action object');
  }

  switch (action.type) {
    case 'increment': {
      const delta = action.delta ?? 1;
      if (!Number.isFinite(delta) || delta <= 0) {
        throw new Error('DevDummy: increment delta must be positive finite number');
      }
      return {
        ...state,
        counter: clampCounter(state.counter + Math.trunc(delta)),
        steps: state.steps + 1,
      };
    }
    case 'decrement': {
      const delta = action.delta ?? 1;
      if (!Number.isFinite(delta) || delta <= 0) {
        throw new Error('DevDummy: decrement delta must be positive finite number');
      }
      return {
        ...state,
        counter: clampCounter(state.counter - Math.trunc(delta)),
        steps: state.steps + 1,
      };
    }
    case 'recordDrag': {
      if (!Number.isFinite(action.dx) || !Number.isFinite(action.dy)) {
        throw new Error('DevDummy: drag coordinates must be finite');
      }
      return {
        ...state,
        steps: state.steps + 1,
        dragCount: state.dragCount + 1,
        lastGesture: `drag(${Math.round(action.dx)},${Math.round(action.dy)})`,
      };
    }
    case 'recordLongPress': {
      return {
        ...state,
        steps: state.steps + 1,
        longPressCount: state.longPressCount + 1,
        lastGesture: 'longPress(350ms)',
      };
    }
    case 'reset': {
      return createInitialDevDummyState();
    }
    case 'illegalAction': {
      throw new Error('DevDummy: intentional illegal action error');
    }
    default: {
      throw new Error(`DevDummy: unsupported action ${(action as { type?: unknown }).type}`);
    }
  }
}

export function isValidDevDummyState(raw: unknown): raw is DevDummyState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.version === 1 &&
    typeof obj.counter === 'number' &&
    Number.isSafeInteger(obj.counter) &&
    obj.counter >= DEV_DUMMY_MIN_COUNTER &&
    obj.counter <= DEV_DUMMY_MAX_COUNTER &&
    typeof obj.steps === 'number' &&
    Number.isSafeInteger(obj.steps) &&
    obj.steps >= 0 &&
    typeof obj.dragCount === 'number' &&
    Number.isSafeInteger(obj.dragCount) &&
    obj.dragCount >= 0 &&
    typeof obj.longPressCount === 'number' &&
    Number.isSafeInteger(obj.longPressCount) &&
    obj.longPressCount >= 0 &&
    typeof obj.lastGesture === 'string' &&
    obj.lastGesture.length <= 64
  );
}

export function serializeDevDummyState(state: DevDummyState): string {
  return JSON.stringify(state);
}

export function deserializeDevDummyState(raw: string): DevDummyState | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidDevDummyState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
